import type { FastifyInstance } from 'fastify';
import { todayIn } from '../../shared/src/dates.ts';
import type { Bought } from '../../shared/src/lookingBack.ts';
import { acting, type Seen } from './auth.ts';
import type { Db } from './db.ts';
import { subjects } from './history.ts';

/** What has been bought or done and what it cost, for the phone to add up. It changes nothing. */
export function registerBought(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  app.get('/api/households/:householdId/bought', (request, reply) =>
    reply.send(boughtIn(db, acting(request).household, now())),
  );
}

function boughtIn(db: Db, household: Seen, now: Date): Bought[] {
  const known = subjects(db, household, now);
  const said = (value: unknown) => (value === null ? null : String(value));
  const about = (what: string) =>
    `(SELECT value FROM order_fact WHERE order_id = item_order.id AND what = '${what}')`;
  const answer = (question: string) =>
    `(SELECT value FROM item_answer WHERE item_id = item.id AND question = '${question}')`;
  return db
    .prepare(
      `SELECT item_order.*, ${about('price')} AS price, ${about('supplier')} AS supplier,
         ${answer('topic')} AS topic, ${answer('oneOff')} AS one_off
       FROM item_order JOIN item ON item.id = item_id
       WHERE household_id = ? AND undone_at IS NULL`,
    )
    .all(household.id)
    .flatMap((row) => {
      const of = known.get(String(row.item_id));
      if (!of) return [];
      const service = of.kind === 'service';
      // Only booked, it may yet cost something else, or never happen.
      if (service && row.arrived_at === null) return [];
      const price = row.price === null ? null : Number(row.price);
      // Most jobs cost nothing, so one without a cost isn't something left out.
      if (service && row.one_off && price === null) return [];
      // Nobody may have been sure which day it was, but it was no later than when they said so.
      const day = service
        ? (said(row.arrived_on) ?? todayIn(household.timeZone, new Date(String(row.arrived_at))))
        : String(row.ordered_on);
      return {
        id: String(row.id),
        of: { id: of.id, name: of.name, service, topic: said(row.topic) },
        day,
        price,
        supplier: said(row.supplier),
      };
    });
}
