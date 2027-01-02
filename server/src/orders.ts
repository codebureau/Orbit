import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { ApiError, Person } from '../../shared/src/api.ts';
import type { SaidOrder } from '../../shared/src/changes.ts';
import { isDate, isNearDate, todayIn } from '../../shared/src/dates.ts';
import { arrivalDay, dealsWith } from '../../shared/src/onItsWay.ts';
import { checkFact, MOST_PAST } from '../../shared/src/past.ts';
import { arrivedAbout, isOneOff } from '../../shared/src/supply.ts';
import { acting, body, type Seen, USE } from './auth.ts';
import {
  afterLast,
  ago,
  changesTo,
  id,
  NOT_REPORTED_SINCE,
  orJustAfter,
  refuse,
} from './changes.ts';
import { type Db, transaction } from './db.ts';
import { FINISHED, wouldClash } from './finished.ts';
import { isAddedTo, isJoint } from './own.ts';
import {
  type Came,
  cameOf,
  giveTo,
  handOn,
  type Knew,
  knownTo,
  reopenLost,
  sameGot,
  takeOver,
  unawareOf,
} from './sameGot.ts';

// Every statement below names the Household, so an id from someone else's never matches.
const HOUSE_ORDER = 'id = ? AND item_id IN (SELECT id FROM item WHERE household_id = ?)';
const OWN_LOW = HOUSE_ORDER;
const OWN_ORDER = `${HOUSE_ORDER} AND undone_at IS NULL`;
/**
 * Even if that one has arrived too, bringing back an older one would be wrong. Something got because it
 * was Running low was never ordered, so an order made before it can still be On its way.
 */
const NONE_SINCE = `NOT EXISTS (SELECT 1 FROM item_order AS newer
  WHERE newer.item_id = item_order.item_id AND newer.id <> item_order.id
    AND newer.undone_at IS NULL AND newer.ordered_at > item_order.ordered_at
    AND NOT (newer.got = 1 AND coalesce(newer.low_id, newer.said_of) IS NOT NULL))`;

/** The day it was due, as the phone showed it. Only for what keeps its day. */
const DUE_ON = { type: 'string' };

/** What the phone showed had been got, and the day each came. */
const KNEW = {
  knew: { type: 'array', items: id, maxItems: 2 * MOST_PAST },
  knewOn: { type: 'array', items: { type: ['string', 'null'] }, maxItems: 2 * MOST_PAST },
};

type By = { person: Person; household: Seen };

/** Ordered and Arrived. An Item is On its way once at a time. */
export function registerOrders(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  const base = '/api/households/:householdId';
  const { answer, before, meaning, sameAs, withdraw } = changesTo(db, now);

  /**
   * Whether an order goes when this Person takes back `orderId`. It stays while anyone else who also
   * said so has not, and goes with the last of them.
   */
  function lastToGo(orderId: string, real: string, { person, household }: By): boolean {
    const joined = withdraw(orderId, household);
    if (!joined) {
      db.prepare(`UPDATE item_order SET given_up = 1 WHERE ${OWN_ORDER} AND ordered_by = ?`).run(
        real,
        household.id,
        person.id,
      );
    }
    const others = db
      .prepare('SELECT 1 FROM same_as WHERE real_id = ? AND household_id = ? AND withdrawn = 0')
      .get(real, household.id);
    const own = db
      .prepare(`SELECT given_up FROM item_order WHERE ${OWN_ORDER}`)
      .get(real, household.id);
    return !others && (!joined || own?.given_up === 1);
  }

  /**
   * Why someone who can't change things may not take this back, if they may not: it is someone else's,
   * or someone else has added to it. What they only joined in with is theirs to leave.
   */
  function notTheirs(orderId: string, real: string, { person, household }: By) {
    if (household.canChange || real !== orderId) return undefined;
    const order = db.prepare(`SELECT * FROM item_order WHERE ${OWN_ORDER}`).get(real, household.id);
    if (!order) return undefined;
    if (order.ordered_by !== person.id) return 'cannot_change' as const;
    const added = !isJoint(db, real) && isAddedTo(db, person.id, 'order', order);
    return added ? ('added_since' as const) : undefined;
  }

  const seen = (given: string) =>
    db
      .prepare('SELECT 1 FROM item_order WHERE id = ?1 UNION SELECT 1 FROM same_as WHERE id = ?1')
      .get(given) !== undefined;

  /** If it has been reported Running low again since, only that it was got is taken back. */
  function reopen(lowId: string, person: Pick<Person, 'id'>): void {
    if (handOn(db, lowId)) return;
    const { changes } = db
      .prepare(
        `UPDATE OR IGNORE running_low SET got_at = NULL, got_by = NULL, unaware_got = NULL
         WHERE id = ? AND got_by = ? AND ${NOT_REPORTED_SINCE}`,
      )
      .run(lowId, person.id);
    if (changes > 0) return;
    db.prepare(
      'UPDATE running_low SET not_got = 1, unaware_got = NULL WHERE id = ? AND got_by = ?',
    ).run(lowId, person.id);
  }

  /** Those reported by someone who didn't know `orderId` had been got. */
  const reopenUnaware = (orderId: string, by?: string) => {
    for (const { id: lowId, got_by } of unawareOf(db, orderId)) {
      if (!by || got_by === by) reopen(String(lowId), { id: String(got_by) });
    }
  };

  const oneOff = (itemId: string) => {
    const said = db
      .prepare(
        'SELECT json_group_object(question, value) AS all_ FROM item_answer WHERE item_id = ?',
      )
      .get(itemId);
    return isOneOff({ kind: null, ...JSON.parse(String(said?.all_)) });
  };

  /** Takes back a Got it, unless someone else says so too. Answers with why not, if they may not. */
  function undoGot(orderId: string, real: string, at: Date, { person, household }: By) {
    const refused = notTheirs(orderId, real, { person, household });
    if (refused) return refused;
    const done = db
      .prepare(`SELECT item_id FROM item_order WHERE ${HOUSE_ORDER}`)
      .get(real, household.id);
    if (done && wouldClash(db, String(done.item_id), household, now())) return undefined;
    if (!lastToGo(orderId, real, { person, household })) {
      // Someone else's stands, but that was before this Person reported it.
      if (orderId !== real) reopenUnaware(real, person.id);
      return undefined;
    }
    const undone = db
      .prepare(
        `UPDATE item_order SET undone_at = ?, undone_by = ?
         WHERE ${OWN_ORDER} AND (arrived_by = ? OR given_up = 1) AND arrived_at <= ?
         RETURNING low_id, arrived_by`,
      )
      .get(at.toISOString(), person.id, real, household.id, person.id, orJustAfter(at));
    if (undone?.low_id) {
      reopen(String(undone.low_id), { id: String(undone.arrived_by) });
    }
    if (undone) {
      reopenUnaware(real);
      reopenLost(db, String(done?.item_id));
    }
    return undefined;
  }

  /**
   * What someone means who says Got it of a report that was dealt with. `joined`: they had reported it
   * themselves, and it was taken for one from someone else.
   */
  function doneWith(
    low: Record<string, unknown>,
    {
      joined,
      at,
      by,
      knows,
      saysKnew,
    }: {
      joined: boolean;
      at: Date;
      by: By;
      knows: (came: Came) => boolean;
      saysKnew: boolean;
    },
  ): Came | undefined {
    const all = cameOf(db, String(low.item_id));
    const own = db.prepare('SELECT low_id, arrived_by FROM item_order WHERE id = ?');
    // A One-off is only done once.
    const only = all.find(({ id: one }) => own.get(one)?.low_id === low.id);
    const itemId = String(low.item_id);
    const done = db.prepare(`SELECT ${FINISHED} AS finished FROM item WHERE id = ?`).get(itemId);
    if (only && done?.finished) return only;
    // While it was still Running low on their phone, they knew of nothing got since.
    const news = all.filter((one) =>
      knows(one)
        ? false
        : joined
          ? own.get(one.id)?.arrived_by !== by.person.id
          : saysKnew ||
            (one.at > String(low.reported_at) &&
              dealsWith(one.sure ? one.day : null, String(low.noticed_on))),
    );
    return sameGot(news, at, by.household.timeZone);
  }

  /** Keeps which one was done, if it keeps its day. */
  const doneFor = (orderId: string, dueOn: string | undefined) =>
    db
      .prepare('UPDATE item_order SET due_on = ? WHERE id = ?')
      .run(isNearDate(dueOn, todayIn('UTC', now())) ? dueOn : null, orderId);

  /** Marks an order as arrived, and with it the report it deals with. */
  function arrive(orderId: string, daysAgo: number | null, at: Date, { person, household }: By) {
    const order = db
      .prepare(
        'SELECT item_order.*, lead_days FROM item_order JOIN item ON item.id = item_id WHERE item_order.id = ?',
      )
      .get(orderId);
    if (!order) return;
    const orderedOn = String(order.ordered_on);
    const said = todayIn(household.timeZone, at);
    const arrivedOn = arrivalDay(orderedOn, said, daysAgo);
    const low = db
      .prepare(
        `SELECT id, noticed_on FROM running_low
         WHERE item_id = ? AND got_at IS NULL AND undone_at IS NULL AND reported_at <= ?`,
      )
      .get(String(order.item_id), orJustAfter(at));
    const noticedOn = low && String(low.noticed_on);
    const lowId = low && noticedOn && dealsWith(arrivedOn, noticedOn) ? String(low.id) : null;
    const arrivedAt = afterLast(db, String(order.item_id), at);
    db.prepare('UPDATE running_low SET got_at = ?, got_by = ? WHERE id = ?').run(
      at.toISOString(),
      person.id,
      lowId,
    );
    const about = arrivedAbout(
      { orderedOn, expectedOn: order.expected_on === null ? null : String(order.expected_on) },
      arrivedOn,
      said,
      order.lead_days === null ? null : Number(order.lead_days),
      lowId ? noticedOn : undefined,
    );
    db.prepare(
      `UPDATE item_order SET arrived_on = ?, arrived_about = ?, arrived_at = ?, arrived_by = ?,
         low_id = ? WHERE id = ?`,
    ).run(arrivedOn, arrivedOn ? null : about, arrivedAt, person.id, lowId, orderId);
  }

  /** Unless it already is On its way, or an order made after this one has since arrived. */
  app.post<{
    Params: { itemId: string };
    Body: { id: string; said?: Record<keyof SaidOrder, unknown>; ago: number };
  }>(
    `${base}/items/:itemId/orders`,
    {
      config: { ...USE, makes: { id: 'order' } },
      schema: {
        body: { ...body({ id, ago }).body, properties: { id, said: { type: 'object' }, ago } },
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const at = before(request.body.ago);
      const given = request.body.id;
      const today = todayIn(household.timeZone, at);
      const { orderedOn = today, expectedOn, supplier, link, price } = request.body.said ?? {};
      const fits = isDate(orderedOn) && orderedOn <= today;
      const comes =
        expectedOn === undefined || (isDate(expectedOn) && expectedOn >= String(orderedOn));
      if (!fits || !comes) {
        return reply.code(400).send({ error: 'not_a_date' } satisfies ApiError);
      }
      const facts = Object.entries({ supplier, link, price }).flatMap(([what, value]) =>
        value === undefined ? [] : [{ what, value: checkFact(what, value) }],
      );
      if (facts.some(({ value }) => value === undefined) || (link && !supplier)) {
        return reply.code(400).send({ error: 'not_an_answer' } satisfies ApiError);
      }
      const itemId = meaning(request, request.params.itemId);
      const found = transaction(db, () => {
        const item = db
          .prepare(
            `SELECT ${FINISHED} AS finished FROM item
             WHERE id = ? AND household_id = ? AND removed_at IS NULL`,
          )
          .get(itemId, household.id);
        if (!item) return false;
        // Sent again because the answer was lost. Whatever has happened since still stands.
        if (seen(given)) return true;
        // Someone has done it since this phone last heard, so there is nothing left to book.
        if (item.finished) return true;
        const other = db
          .prepare(
            `SELECT id FROM item_order WHERE item_id = ? AND undone_at IS NULL
               AND (arrived_at IS NULL OR arrived_at > ?)
               -- Got somewhere else meanwhile, this one is still coming.
               AND NOT (got = 1 AND coalesce(low_id, said_of) IS NOT NULL)
             ORDER BY arrived_at IS NULL DESC, arrived_at DESC LIMIT 1`,
          )
          .get(itemId, orJustAfter(at));
        if (other) {
          sameAs(given, household, String(other.id));
          return true;
        }
        db.prepare(
          `INSERT INTO item_order (id, item_id, ordered_on, ordered_at, ordered_by)
           VALUES (?, ?, ?, ?, ?)`,
        ).run(given, itemId, orderedOn, at.toISOString(), person.id);
        if (expectedOn) {
          db.prepare(
            'UPDATE item_order SET expected_on = ?, expected_set_at = ?, expected_set_by = ? WHERE id = ?',
          ).run(expectedOn, at.toISOString(), person.id, given);
        }
        for (const { what, value } of facts) {
          db.prepare(
            'INSERT INTO order_fact (order_id, what, value, set_at, set_by) VALUES (?, ?, ?, ?, ?)',
          ).run(given, what, value ?? null, at.toISOString(), person.id);
        }
        return true;
      });
      return answer(request, reply, found);
    },
  );

  /**
   * It was not ordered after all. If it has since arrived, or been kept, that stands. Undoing only
   * your own (`everyone` false) also leaves it if someone else ordered it too, which is all that
   * someone who can't change things can do.
   */
  app.delete<{ Params: { orderId: string }; Body: { everyone: boolean; ago: number } }>(
    `${base}/orders/:orderId`,
    { config: USE, schema: body({ everyone: { type: 'boolean' }, ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const { orderId } = request.params;
      const everyone = request.body.everyone && household.canChange;
      const at = before(request.body.ago);
      const found = transaction(db, () => {
        const real = meaning(request, orderId);
        const own = [real, household.id];
        const wrong = notTheirs(orderId, real, { person, household });
        if (wrong) return wrong;
        if (lastToGo(orderId, real, { person, household }) || everyone) {
          db.prepare(
            `UPDATE item_order SET undone_at = ?, undone_by = ?
             WHERE ${OWN_ORDER} AND arrived_at IS NULL AND (kept_at IS NULL OR kept_at <= ?)`,
          ).run(at.toISOString(), person.id, ...own, orJustAfter(at));
        }
        return (
          db.prepare(`SELECT 1 FROM item_order WHERE ${HOUSE_ORDER}`).get(...own) !== undefined
        );
      });
      if (typeof found === 'string') return refuse(reply, found);
      return answer(request, reply, found);
    },
  );

  /** Takes that back, for the Person who said it, unless it has been ordered again since. */
  app.put<{ Params: { orderId: string }; Body: { ago: number } }>(
    `${base}/orders/:orderId/kept`,
    { config: USE, schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const own = [meaning(request, request.params.orderId), household.id];
      db.prepare(
        `UPDATE OR IGNORE item_order SET undone_at = NULL, undone_by = NULL, given_up = 0,
           kept_at = ?
         WHERE ${HOUSE_ORDER} AND undone_by = ? AND ${NONE_SINCE}`,
      ).run(before(request.body.ago).toISOString(), ...own, person.id);
      const known = db.prepare(`SELECT 1 FROM item_order WHERE ${HOUSE_ORDER}`).get(...own);
      return answer(request, reply, known !== undefined);
    },
  );

  app.put<{ Params: { orderId: string }; Body: { on: string | null; ago: number } }>(
    `${base}/orders/:orderId/expected`,
    { config: USE, schema: body({ on: { type: 'string', nullable: true }, ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const { on } = request.body;
      if (on !== null && !isDate(on)) {
        return reply.code(400).send({ error: 'not_a_date' } satisfies ApiError);
      }
      const at = before(request.body.ago);
      const own = [meaning(request, request.params.orderId), household.id];
      db.prepare(
        `DELETE FROM arrival_question WHERE order_id IN (SELECT id FROM item_order
           WHERE ${OWN_ORDER} AND expected_on IS NOT ?
             AND (expected_set_at IS NULL OR expected_set_at <= ?))`,
      ).run(...own, on, orJustAfter(at));
      db.prepare(
        `UPDATE item_order SET expected_on = ?, expected_set_by = ?,
           expected_set_at = max(coalesce(expected_set_at, ''), ?)
         WHERE ${OWN_ORDER} AND (expected_set_at IS NULL OR expected_set_at <= ?)`,
      ).run(on, person.id, at.toISOString(), ...own, orJustAfter(at));
      const found = db.prepare(`SELECT 1 FROM item_order WHERE ${OWN_ORDER}`).get(...own);
      return answer(request, reply, found !== undefined);
    },
  );

  /** Something about an order, On its way or long since arrived. The latest answer counts. */
  app.put<{
    Params: { orderId: string; what: string };
    Body: {
      value: unknown;
      was?: unknown;
      link?: unknown;
      wasLink?: unknown;
      code?: unknown;
      wasCode?: unknown;
      ago: number;
    };
  }>(
    `${base}/orders/:orderId/facts/:what`,
    {
      config: USE,
      schema: {
        body: {
          ...body({ value: {}, ago }).body,
          properties: { value: {}, was: {}, link: {}, wasLink: {}, code: {}, wasCode: {}, ago },
        },
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const { what } = request.params;
      const value = checkFact(what, request.body.value);
      // The address goes with who it is from, and the barcode with which product, so neither is ever left
      // with another.
      const link = checkFact('link', request.body.link ?? null);
      const code = checkFact('code', request.body.code ?? null);
      const pairs = [
        { of: 'supplier', what: 'link', value: link, was: request.body.wasLink },
        { of: 'product', what: 'code', value: code, was: request.body.wasCode },
      ];
      const loose = pairs.some(
        (one) => what === one.what || (one.value !== null && (what !== one.of || value === null)),
      );
      const beside = pairs.find(({ of }) => of === what);
      if (value === undefined || link === undefined || code === undefined || loose) {
        return reply.code(400).send({ error: 'not_an_answer' } satisfies ApiError);
      }
      const orderId = meaning(request, request.params.orderId);
      const order = db
        .prepare(`SELECT arrived_at FROM item_order WHERE ${OWN_ORDER}`)
        .get(orderId, household.id);
      if (!order) return answer(request, reply, false);
      // What is usual is part of setting it up.
      if (what === 'again' && value === 'yes' && !household.canChange) {
        return reply.code(403).send({ error: 'cannot_change' } satisfies ApiError);
      }
      const at = before(request.body.ago);
      // It was about an arrival that has since been taken back.
      if (
        what === 'timing' &&
        (order.arrived_at === null || String(order.arrived_at) > orJustAfter(at))
      ) {
        return answer(request, reply, true);
      }
      const { was } = request.body;
      const now = (of: string) =>
        db.prepare('SELECT value FROM order_fact WHERE order_id = ? AND what = ?').get(orderId, of)
          ?.value ?? null;
      const say = (of: string, to: typeof value) =>
        db
          .prepare(
            // Adding only the address leaves who said the name.
            `INSERT INTO order_fact (order_id, what, value, set_at, set_by) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT DO UPDATE SET value = excluded.value,
               set_by = CASE WHEN what IN ('supplier', 'product') AND value IS excluded.value THEN set_by
                 ELSE excluded.set_by END,
               set_at = max(set_at, excluded.set_at) WHERE set_at <= ?`,
          )
          .run(orderId, of, to, at.toISOString(), person.id, orJustAfter(at)).changes > 0;
      const stands = transaction(db, () => {
        if (was !== undefined) {
          const moved =
            now(what) !== was || (beside?.was !== undefined && now(beside.what) !== beside.was);
          const back = now(what) === value && (!beside || now(beside.what) === beside.value);
          if (moved && !back) return true;
        }
        if (say(what, value) && beside) say(beside.what, beside.value ?? null);
        return false;
      });
      if (stands) return reply.code(400).send({ error: 'newer_since' } satisfies ApiError);
      return answer(request, reply, true);
    },
  );

  /** The first Person to say so is the one remembered. It also deals with the Item Running low. */
  app.put<{
    Params: { orderId: string };
    Body: { daysAgo: number | null; dueOn?: string; ago: number };
  }>(
    `${base}/orders/:orderId/arrived`,
    {
      config: USE,
      schema: {
        body: {
          ...body({ daysAgo: {}, ago }).body,
          properties: {
            daysAgo: { type: 'integer', minimum: 0, maximum: 365, nullable: true },
            dueOn: DUE_ON,
            ago,
          },
        },
      },
    },
    (request, reply) => {
      const by = acting(request);
      const own = [meaning(request, request.params.orderId), by.household.id];
      const found = transaction(db, () => {
        const order = db.prepare(`SELECT * FROM item_order WHERE ${OWN_ORDER}`).get(...own);
        if (!order) return false;
        const { daysAgo, ago: seconds } = request.body;
        if (order.arrived_at === null) {
          arrive(String(order.id), daysAgo, before(seconds), by);
          doneFor(String(order.id), request.body.dueOn);
        }
        return true;
      });
      return answer(request, reply, found);
    },
  );

  /**
   * Got something nobody had reported, so there is no report to close. It leaves alone an order
   * someone else has On its way. `since` and `orders` are the Supply the phone knew of: if some has
   * been got after that, within a day of this, it is the same one. Never one the phone `knew`, whose
   * date may have been corrected since, unless that day is not the one it `knewOn`.
   */
  app.post<{
    Params: { itemId: string };
    Body: { id: string; since: string; orders: number; dueOn?: string; ago: number } & Knew;
  }>(
    `${base}/items/:itemId/got`,
    {
      config: { ...USE, makes: { id: 'order' } },
      schema: {
        body: {
          ...body({ id, since: {}, orders: {}, ago }).body,
          properties: {
            id,
            since: { type: 'string' },
            orders: { type: 'integer' },
            dueOn: DUE_ON,
            ...KNEW,
            ago,
          },
        },
      },
    },
    (request, reply) => {
      const by = acting(request);
      const { id: given, since, orders, ago: seconds } = request.body;
      const saysKnew = request.body.knew !== undefined;
      if (!isDate(since)) return reply.code(400).send({ error: 'not_a_date' } satisfies ApiError);
      const at = before(seconds);
      const itemId = meaning(request, request.params.itemId);
      const found = transaction(db, () => {
        const item = db
          .prepare(
            `SELECT ${FINISHED} AS finished FROM item
             WHERE id = ? AND household_id = ? AND removed_at IS NULL`,
          )
          .get(itemId, by.household.id);
        if (!item) return false;
        if (seen(given)) return true;
        // Someone else said so too. It was only done once.
        if (item.finished) {
          const done = db
            .prepare(
              `SELECT id FROM item_order WHERE item_id = ? AND undone_at IS NULL
                 AND arrived_at IS NOT NULL ORDER BY arrived_at DESC, rowid DESC LIMIT 1`,
            )
            .get(itemId);
          if (done) sameAs(given, by.household, String(done.id));
          return true;
        }
        // What was got the same day is news to the phone only if it knew of none since the last check.
        const checked =
          orders > 0
            ? '9999'
            : String(
                db
                  .prepare(
                    "SELECT coalesce(max(said_at), '9999') AS at FROM supply_check WHERE item_id = ? AND undone_at IS NULL",
                  )
                  .get(itemId)?.at,
              );
        const { timeZone } = by.household;
        const dayOf = (time: string) => todayIn(timeZone, new Date(time));
        const today = todayIn(timeZone, at);
        const knows = knownTo(db, by.household, request.body, at, (one) => meaning(request, one));
        const reports = db
          .prepare(
            `SELECT id, got_at AS at FROM running_low
             WHERE item_id = ? AND undone_at IS NULL AND got_at IS NOT NULL AND not_got = 0
               AND unaware_got IS NULL
               AND NOT EXISTS (SELECT 1 FROM item_order WHERE low_id = running_low.id)`,
          )
          .all(itemId)
          .map((one) => ({
            id: String(one.id),
            at: String(one.at),
            day: dayOf(String(one.at)),
            sure: true,
            report: true,
          }));
        const news = [
          ...cameOf(db, itemId)
            .filter((one) => !knows(one))
            .map((one) => ({ ...one, report: false })),
          ...reports,
        ].filter(
          ({ day, at: time, report }) =>
            // All that the phone showed is already left out.
            (saysKnew && !report) || day > since || (day === since && time > checked),
        );
        // Whatever else was done was before it became a One-off.
        const same = oneOff(itemId) ? undefined : sameGot(news, at, timeZone);
        if (same && !same.report) {
          sameAs(given, by.household, same.id);
          return true;
        }
        // Arrived from the start, so it never meets the rule of one On its way at a time.
        db.prepare(
          `INSERT INTO item_order (id, item_id, ordered_on, ordered_at, ordered_by, arrived_at, got)
           VALUES (?, ?, ?, ?, ?, ?, 1)`,
        ).run(given, itemId, today, at.toISOString(), by.person.id, at.toISOString());
        arrive(given, 0, at, by);
        doneFor(given, request.body.dueOn);
        takeOver(db, given);
        if (same) {
          // Both dealt with the same report, so together they count once, and either can be undone.
          db.prepare('UPDATE item_order SET low_id = ? WHERE id = ?').run(String(same.id), given);
        }
        return true;
      });
      return answer(request, reply, found);
    },
  );

  /**
   * Got something reported Running low. It is kept as an order that arrived at once, so where it was
   * from and what it cost can be said of it. Phones before v0.14 give no `id` for that.
   */
  app.put<{
    Params: { lowId: string };
    Body: { id?: string; dueOn?: string; ago: number } & Knew;
  }>(
    `${base}/running-low/:lowId/got-it`,
    {
      config: { ...USE, makes: { id: 'order' } },
      schema: { body: { ...body({ ago }).body, properties: { id, dueOn: DUE_ON, ...KNEW, ago } } },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const { id: said, ago: seconds } = request.body;
      const given = said ?? randomUUID();
      const at = before(seconds);
      const found = transaction(db, () => {
        const low = db
          .prepare(`SELECT * FROM running_low WHERE ${OWN_LOW} AND undone_at IS NULL`)
          .get(meaning(request, request.params.lowId), household.id);
        if (!low) return false;
        if (seen(given)) return true;
        // With no id it can't be told from a repeat.
        if (low.got_at !== null && !said) return true;
        const by = { person, household };
        const knows = knownTo(db, household, request.body, at, (one) => meaning(request, one));
        const saysKnew = request.body.knew !== undefined;
        const joined = low.id !== request.params.lowId;
        // Theirs may be from before it was reported again, by someone else.
        const again = said !== undefined && joined && String(low.reported_at) > orJustAfter(at);
        if (low.got_at !== null || again) {
          const same = doneWith(low, { joined, at, by, knows, saysKnew });
          if (same) {
            sameAs(given, household, same.id);
            // Their report was thought to be about what was got after it.
            if (low.unaware_got !== null && same.at < String(low.reported_at)) {
              giveTo(db, same, low, { at: at.toISOString(), by: person.id });
            }
            return true;
          }
          // Got by someone else too, but on another day.
          db.prepare(
            `INSERT INTO item_order (id, item_id, said_of, ordered_on, ordered_at, ordered_by, arrived_at, got)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
          ).run(
            given,
            String(low.item_id),
            String(low.id),
            todayIn(household.timeZone, at),
            at.toISOString(),
            person.id,
            at.toISOString(),
          );
          arrive(given, 0, at, by);
          doneFor(given, request.body.dueOn);
          takeOver(db, given);
          return true;
        }
        const [itemId, day] = [String(low.item_id), todayIn(household.timeZone, at)];
        const gotAt = afterLast(db, itemId, at);
        // Someone else had got it before they reported it, and they didn't know.
        const before =
          saysKnew && !oneOff(itemId)
            ? sameGot(
                cameOf(db, itemId).filter((one) => !knows(one)),
                at,
                household.timeZone,
              )
            : undefined;
        if (before) {
          sameAs(given, household, before.id);
          giveTo(db, before, low, { at: gotAt, by: person.id });
          return true;
        }
        db.prepare('UPDATE running_low SET got_at = ?, got_by = ? WHERE id = ?').run(
          gotAt,
          person.id,
          String(low.id),
        );
        db.prepare(
          `INSERT INTO item_order (id, item_id, ordered_on, ordered_at, ordered_by,
             arrived_on, arrived_at, arrived_by, low_id, got)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        ).run(
          given,
          itemId,
          day,
          at.toISOString(),
          person.id,
          day,
          gotAt,
          person.id,
          String(low.id),
        );
        doneFor(given, request.body.dueOn);
        return true;
      });
      return answer(request, reply, found);
    },
  );

  /**
   * Undoes the Person's own Got it, for a phone that doesn't know the order it is kept as. If someone
   * else got it, or it has been reported or got again since, that stands.
   */
  app.delete<{ Params: { lowId: string }; Body: { ago: number } }>(
    `${base}/running-low/:lowId/got-it`,
    { config: USE, schema: body({ ago }) },
    (request, reply) => {
      const by = acting(request);
      const own = [meaning(request, request.params.lowId), by.household.id];
      const at = before(request.body.ago);
      const found = transaction(db, () => {
        const low = db.prepare(`SELECT id, item_id FROM running_low WHERE ${OWN_LOW}`).get(...own);
        if (!low) return false;
        const kept = db
          .prepare(
            `SELECT id FROM item_order WHERE ?1 IN (low_id, said_of) AND got = 1 AND undone_at IS NULL
               AND arrived_by = ?2 ORDER BY arrived_at DESC`,
          )
          .get(String(low.id), by.person.id);
        if (kept) return undoGot(String(kept.id), String(kept.id), at, by) ?? true;
        if (wouldClash(db, String(low.item_id), by.household, now())) return true;
        // One from before a Got it was kept as an order, brought back since.
        db.prepare(
          `UPDATE OR IGNORE running_low SET got_at = NULL, got_by = NULL, unaware_got = NULL
           WHERE id = ? AND undone_at IS NULL AND got_by = ? AND got_at <= ?
             AND NOT EXISTS (SELECT 1 FROM item_order
               WHERE low_id = running_low.id AND item_order.undone_at IS NULL)
             AND ${NOT_REPORTED_SINCE}`,
        ).run(String(low.id), by.person.id, orJustAfter(at));
        return true;
      });
      if (typeof found === 'string') return refuse(reply, found);
      return answer(request, reply, found);
    },
  );

  /** Undoes the Person's own, unless someone else got it too. */
  app.delete<{ Params: { orderId: string }; Body: { ago: number } }>(
    `${base}/orders/:orderId/got`,
    { config: USE, schema: body({ ago }) },
    (request, reply) => {
      const { orderId } = request.params;
      const at = before(request.body.ago);
      const wrong = transaction(db, () =>
        undoGot(orderId, meaning(request, orderId), at, acting(request)),
      );
      if (wrong) return refuse(reply, wrong);
      // Nothing to undo if it turned out to have been got already.
      return answer(request, reply, true);
    },
  );

  /**
   * Undoes the Person's own Arrived. If someone else said so, or it has been ordered again since,
   * that stands.
   */
  app.delete<{ Params: { orderId: string }; Body: { ago: number } }>(
    `${base}/orders/:orderId/arrived`,
    { config: USE, schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const own = [meaning(request, request.params.orderId), household.id];
      const found = transaction(db, () => {
        const order = db.prepare(`SELECT * FROM item_order WHERE ${OWN_ORDER}`).get(...own);
        if (!order) return false;
        if (wouldClash(db, String(order.item_id), household, now())) return true;
        const undone = db
          .prepare(
            `UPDATE OR IGNORE item_order
             SET arrived_on = NULL, arrived_about = NULL, arrived_at = NULL, arrived_by = NULL,
               low_id = NULL, said_of = NULL, got = 0
             WHERE id = ? AND arrived_by = ? AND arrived_at <= ? AND ${NONE_SINCE}`,
          )
          .run(String(order.id), person.id, orJustAfter(before(request.body.ago)));
        if (undone.changes > 0) {
          if (order.low_id !== null) reopen(String(order.low_id), person);
          reopenUnaware(String(order.id));
          reopenLost(db, String(order.item_id));
          db.prepare("DELETE FROM order_fact WHERE order_id = ? AND what = 'timing'").run(
            String(order.id),
          );
        }
        return true;
      });
      return answer(request, reply, found);
    },
  );
}
