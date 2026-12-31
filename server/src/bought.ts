import type { FastifyInstance } from 'fastify';
import { todayIn } from '../../shared/src/dates.ts';
import { type Bought, lastedEach } from '../../shared/src/lookingBack.ts';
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
  const { lasted, changedAt } = lastedIn(db, household);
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
        ...(!service && lasted.has(String(row.id)) && { lasted: lasted.get(String(row.id)) }),
        ...(row.arrived_at !== null &&
          String(row.arrived_at) < (changedAt.get(of.id) ?? '') && { before: true as const }),
      };
    });
}

/** How long each order lasted, and when what is bought last changed. */
function lastedIn(db: Db, { id }: Seen) {
  const by = <T>(rows: { item: string; one: T }[]) => {
    const all = new Map<string, T[]>();
    for (const { item, one } of rows) {
      const those = all.get(item);
      if (those) those.push(one);
      else all.set(item, [one]);
    }
    return all;
  };
  const got = by(
    db
      .prepare(
        `SELECT item_order.id, item_id, arrived_on FROM item_order JOIN item ON item.id = item_id
         WHERE household_id = ? AND undone_at IS NULL AND arrived_at IS NOT NULL
         ORDER BY coalesce(arrived_on, arrived_about, substr(arrived_at, 1, 10)), arrived_at`,
      )
      .all(id)
      .map((row) => ({
        item: String(row.item_id),
        one: {
          id: String(row.id),
          day: row.arrived_on === null ? null : String(row.arrived_on),
        },
      })),
  );
  const said = by(
    db
      .prepare(
        // A day it is Needed by isn't when it runs out.
        `SELECT item_id, noticed_on AS day, lasts_days AS days FROM running_low
           JOIN item ON item.id = item_id
           WHERE household_id = ?1 AND undone_at IS NULL AND needed_on IS NULL
         UNION ALL SELECT item_id, said_on, days FROM supply_check JOIN item ON item.id = item_id
           WHERE household_id = ?1 AND undone_at IS NULL AND halves IS NULL`,
      )
      .all(id)
      .map((row) => ({
        item: String(row.item_id),
        one: { day: String(row.day), days: Number(row.days) },
      })),
  );
  const changedAt = new Map(
    db
      .prepare(
        // Not when it was first said, as that is about what was bought all along.
        `SELECT item_id, max(set_at) AS at FROM (
           SELECT item_id, set_at, value,
             lag(value) OVER (PARTITION BY item_id, question ORDER BY set_at) AS was
           FROM past_answer JOIN item ON item.id = item_id
           WHERE household_id = ? AND question IN ('pack', 'packs', 'holds'))
         WHERE was IS NOT NULL AND value IS NOT was GROUP BY item_id`,
      )
      .all(id)
      .map((row) => [String(row.item_id), String(row.at)]),
  );
  const lasted = new Map(
    [...got].flatMap(([item, those]) => [...lastedEach(those, said.get(item) ?? [])]),
  );
  return { lasted, changedAt };
}
