import type { FastifyInstance } from 'fastify';
import { daysFrom, todayIn } from '../../shared/src/dates.ts';
import { type Bought, lastedEach } from '../../shared/src/lookingBack.ts';
import { shareOf, USUAL } from '../../shared/src/much.ts';
import { hasTiming } from '../../shared/src/past.ts';
import { acting, type Seen } from './auth.ts';
import type { Db } from './db.ts';
import { cameRoundIn, subjects } from './history.ts';
import { factsOf } from './itemsOf.ts';
import { type RanOut, ranOutOf } from './ranOut.ts';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** What has been bought or done and what it cost, and when Routines came round, for the phone to add up. It changes nothing. */
export function registerBought(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  app.get('/api/households/:householdId/bought', (request, reply) =>
    reply.send(boughtIn(db, acting(request).household, now())),
  );
  app.get('/api/households/:householdId/came-round', (request, reply) => {
    const { person, household } = acting(request);
    return reply.send(cameRoundIn(db, person.id, household, now()));
  });
}

function boughtIn(db: Db, household: Seen, now: Date): Bought[] {
  const known = subjects(db, household, now);
  const said = (value: unknown) => (value === null ? null : String(value));
  const about = (what: string) =>
    `(SELECT value FROM order_fact WHERE order_id = item_order.id AND what = '${what}')`;
  const answer = (question: string) =>
    `(SELECT value FROM item_answer WHERE item_id = item.id AND question = '${question}')`;
  const ranOut = ranOutOf(db, household.id);
  const facts = factsOf(db, household.id, ranOut);
  const { lasted, isBefore, usualAt } = lastedIn(db, household, ranOut);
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
      const { timing: went, much, product, again } = facts.get(String(row.id)) ?? {};
      const timing = hasTiming({ got: row.got === 1 }, of.kind) && went;
      return {
        id: String(row.id),
        of: { id: of.id, name: of.name, service, topic: said(row.topic) },
        day,
        price,
        supplier: said(row.supplier),
        ...(!service && {
          // If nobody said which, it is taken to be what was usual then.
          product: product ?? usualAt(of.id, String(row.arrived_at ?? row.ordered_at)),
          ...(again === 'yes' && { kept: true as const }),
        }),
        ...(!service && shareOf(much) !== USUAL && { much: String(much) }),
        ...(timing && timing !== 'unsure' && { timing }),
        ...(!service &&
          row.got !== 1 &&
          row.arrived_on !== null && { took: daysFrom(day, String(row.arrived_on)) }),
        ...(!service && lasted.has(String(row.id)) && { lasted: lasted.get(String(row.id)) }),
        ...(row.arrived_at !== null &&
          isBefore(of.id, String(row.arrived_at)) && { before: true as const }),
      };
    });
}

/** How long each order lasted, and which came before what is bought changed. */
function lastedIn(db: Db, { id }: Seen, ranOut: RanOut) {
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
        `SELECT item_order.id, item_id, arrived_on, arrived_at,
           (SELECT value FROM order_fact WHERE order_id = item_order.id AND what = 'much') AS much
         FROM item_order JOIN item ON item.id = item_id
         WHERE household_id = ? AND undone_at IS NULL AND arrived_at IS NOT NULL
         ORDER BY coalesce(arrived_on, arrived_about, substr(arrived_at, 1, 10)), arrived_at`,
      )
      .all(id)
      .map((row) => ({
        item: String(row.item_id),
        one: {
          id: String(row.id),
          day: row.arrived_on === null ? null : String(row.arrived_on),
          at: String(row.arrived_at),
          share: shareOf(row.much),
        },
      })),
  );
  const said = by(
    db
      .prepare(
        // A day it is Needed by isn't when it runs out.
        `SELECT running_low.id, item_id, noticed_on AS day, reported_at AS at, lasts_days AS days FROM running_low
           JOIN item ON item.id = item_id
           WHERE household_id = ?1 AND undone_at IS NULL AND needed_on IS NULL
         UNION ALL SELECT supply_check.id, item_id, said_on, said_at, days FROM supply_check JOIN item ON item.id = item_id
           WHERE household_id = ?1 AND undone_at IS NULL AND (halves IS NULL OR halves = 0)`,
      )
      .all(id)
      .filter((row) => !ranOut.isBeside(String(row.id)))
      .map((row) => ({
        item: String(row.item_id),
        one: { day: String(row.day), at: String(row.at), days: Number(row.days) },
      })),
  );
  const answers = by(
    db
      .prepare(
        `SELECT item_id, question, set_at, value FROM past_answer JOIN item ON item.id = item_id
         WHERE household_id = ? AND question IN ('pack', 'packs', 'holds', 'product') ORDER BY set_at`,
      )
      .all(id)
      .map(({ item_id, question, set_at, value }) => ({
        item: String(item_id),
        one: { question, setAt: String(set_at), value },
      })),
  );
  /** When what was different became the usual from then on, by what it was. */
  const kept = by(
    db
      .prepare(
        `SELECT item_id, arrived_at, order_fact.set_at, (SELECT value FROM order_fact AS it
             WHERE it.order_id = item_order.id AND what = 'product') AS product
         FROM order_fact JOIN item_order ON item_order.id = order_id JOIN item ON item.id = item_id
         WHERE household_id = ? AND what = 'again' AND order_fact.value = 'yes'
           AND undone_at IS NULL AND arrived_at IS NOT NULL ORDER BY arrived_at`,
      )
      .all(id)
      .map((row) => ({
        item: String(row.item_id),
        one: { at: String(row.arrived_at), saidAt: String(row.set_at), product: row.product },
      })),
  );
  /**
   * Which was the usual then. If it had no name yet, it is what it was called first, unless that was when
   * something else took its place.
   */
  const usualAt = (item: string, at: string): string | undefined => {
    const isKept = (value: unknown) =>
      kept.get(item)?.some(({ product }) => product === value) ?? false;
    // One put right or taken back soon after was never the usual.
    const all = (answers.get(item) ?? [])
      .filter(({ question }) => question === 'product')
      .filter(({ setAt }, n, { [n + 1]: next }) => {
        if (!next || isKept(next.value)) return true;
        return Date.parse(next.setAt) - Date.parse(setAt) > DAY_MS;
      });
    const then = all.findLast(({ setAt }) => setAt <= at);
    if (then && then.value !== null) return String(then.value);
    const first = all.find(({ setAt, value }) => setAt > at && value !== null)?.value;
    return first === undefined || isKept(first) ? undefined : String(first);
  };
  /** Whether what was bought then was different. If nobody had said, it was as they say now. */
  const isBefore = (item: string, at: string) => {
    const last = kept.get(item)?.at(-1);
    if (last && at < last.at) return true;
    // What it changed about the usual is what it was itself.
    const since =
      last?.at === at ? new Date(Date.parse(last.saidAt) + MINUTE_MS).toISOString() : at;
    const all = answers.get(item) ?? [];
    return ['pack', 'packs', 'holds'].some((question) => {
      const own = all.filter((one) => one.question === question);
      const [then, now] = [own.findLast(({ setAt }) => setAt <= since)?.value, own.at(-1)?.value];
      return then != null && now != null && then !== now;
    });
  };
  const lasted = new Map(
    [...got].flatMap(([item, those]) => [...lastedEach(those, said.get(item) ?? [])]),
  );
  return { lasted, isBefore, usualAt };
}
