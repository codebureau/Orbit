import type { FastifyInstance } from 'fastify';
import type { ApiError, Household, Person } from '../../shared/src/api.ts';
import { daysFrom, isDate, todayIn } from '../../shared/src/dates.ts';
import { sameName } from '../../shared/src/names.ts';
import { arrivalDay, dealsWith } from '../../shared/src/onItsWay.ts';
import { checkFact, MOST_PAST } from '../../shared/src/past.ts';
import { arrivedAbout, isOneOff } from '../../shared/src/supply.ts';
import { acting, body } from './auth.ts';
import { afterLast, ago, changesTo, id, NOT_REPORTED_SINCE, orJustAfter } from './changes.ts';
import { type Db, transaction } from './db.ts';
import { itemsOf } from './itemsOf.ts';

// Every statement below names the Household, so an id from someone else's never matches.
const HOUSE_ORDER = 'id = ? AND item_id IN (SELECT id FROM item WHERE household_id = ?)';
const OWN_ORDER = `${HOUSE_ORDER} AND undone_at IS NULL`;
/** Even if that one has arrived too, bringing back an older one would be wrong. */
const NONE_SINCE = `NOT EXISTS (SELECT 1 FROM item_order AS newer
  WHERE newer.item_id = item_order.item_id AND newer.id <> item_order.id
    AND newer.undone_at IS NULL AND newer.ordered_at > item_order.ordered_at)`;

type By = { person: Person; household: Household };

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

  const seen = (given: string) =>
    db
      .prepare('SELECT 1 FROM item_order WHERE id = ?1 UNION SELECT 1 FROM same_as WHERE id = ?1')
      .get(given) !== undefined;

  /** Ignored if it has been reported Running low again since. */
  const reopen = (lowId: string, person: Person) =>
    db
      .prepare(
        `UPDATE OR IGNORE running_low SET got_at = NULL, got_by = NULL
         WHERE id = ? AND got_by = ? AND ${NOT_REPORTED_SINCE}`,
      )
      .run(lowId, person.id);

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

  /** Arrived from the start, so it never meets the rule of one On its way at a time. */
  function getNow(orderId: string, itemId: string, at: Date, by: By) {
    const time = at.toISOString();
    db.prepare(
      `INSERT INTO item_order (id, item_id, ordered_on, ordered_at, ordered_by, arrived_at, got)
       VALUES (?, ?, ?, ?, ?, ?, 1)`,
    ).run(orderId, itemId, todayIn(by.household.timeZone, at), time, by.person.id, time);
    arrive(orderId, 0, at, by);
  }

  /** Unless it already is On its way, or an order made after this one has since arrived. */
  app.post<{ Params: { itemId: string }; Body: { id: string; ago: number } }>(
    `${base}/items/:itemId/orders`,
    { schema: body({ id, ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const at = before(request.body.ago);
      const given = request.body.id;
      const itemId = meaning(request, request.params.itemId);
      const found = transaction(db, () => {
        const item = db
          .prepare('SELECT 1 FROM item WHERE id = ? AND household_id = ? AND removed_at IS NULL')
          .get(itemId, household.id);
        if (!item) return false;
        // Sent again because the answer was lost. Whatever has happened since still stands.
        if (seen(given)) return true;
        const other = db
          .prepare(
            `SELECT id FROM item_order WHERE item_id = ? AND undone_at IS NULL
               AND (arrived_at IS NULL OR arrived_at > ?)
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
        ).run(given, itemId, todayIn(household.timeZone, at), at.toISOString(), person.id);
        return true;
      });
      return answer(request, reply, found);
    },
  );

  /**
   * It was not ordered after all. If it has since arrived, or been kept, that stands. Undoing only
   * your own (`everyone` false) also leaves it if someone else ordered it too.
   */
  app.delete<{ Params: { orderId: string }; Body: { everyone: boolean; ago: number } }>(
    `${base}/orders/:orderId`,
    { schema: body({ everyone: { type: 'boolean' }, ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const { orderId } = request.params;
      const { everyone } = request.body;
      const at = before(request.body.ago);
      const found = transaction(db, () => {
        const real = meaning(request, orderId);
        const own = [real, household.id];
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
      return answer(request, reply, found);
    },
  );

  /** Takes that back, for the Person who said it, unless it has been ordered again since. */
  app.put<{ Params: { orderId: string }; Body: { ago: number } }>(
    `${base}/orders/:orderId/kept`,
    { schema: body({ ago }) },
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
    { schema: body({ on: { type: 'string', nullable: true }, ago }) },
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
    Body: { value: unknown; was?: unknown; ago: number };
  }>(
    `${base}/orders/:orderId/facts/:what`,
    {
      schema: {
        body: { ...body({ value: {}, ago }).body, properties: { value: {}, was: {}, ago } },
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const { what } = request.params;
      const value = checkFact(what, request.body.value);
      if (value === undefined) {
        return reply.code(400).send({ error: 'not_an_answer' } satisfies ApiError);
      }
      const orderId = meaning(request, request.params.orderId);
      const order = db
        .prepare(`SELECT arrived_at FROM item_order WHERE ${OWN_ORDER}`)
        .get(orderId, household.id);
      if (!order) return answer(request, reply, false);
      const at = before(request.body.ago);
      // It was about an arrival that has since been taken back.
      if (
        what === 'timing' &&
        (order.arrived_at === null || String(order.arrived_at) > orJustAfter(at))
      ) {
        return answer(request, reply, true);
      }
      const { was } = request.body;
      if (was !== undefined) {
        const kept = db
          .prepare('SELECT value FROM order_fact WHERE order_id = ? AND what = ?')
          .get(orderId, what);
        const now = kept?.value ?? null;
        if (now !== was && now !== value) {
          return reply.code(400).send({ error: 'newer_since' } satisfies ApiError);
        }
      }
      db.prepare(
        `INSERT INTO order_fact (order_id, what, value, set_at, set_by) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET value = excluded.value, set_by = excluded.set_by,
           set_at = max(set_at, excluded.set_at) WHERE set_at <= ?`,
      ).run(orderId, what, value, at.toISOString(), person.id, orJustAfter(at));
      return answer(request, reply, true);
    },
  );

  /** The first Person to say so is the one remembered. It also deals with the Item Running low. */
  app.put<{ Params: { orderId: string }; Body: { daysAgo: number | null; ago: number } }>(
    `${base}/orders/:orderId/arrived`,
    {
      schema: body({
        daysAgo: { type: 'integer', minimum: 0, maximum: 365, nullable: true },
        ago,
      }),
    },
    (request, reply) => {
      const by = acting(request);
      const own = [meaning(request, request.params.orderId), by.household.id];
      const found = transaction(db, () => {
        const order = db.prepare(`SELECT * FROM item_order WHERE ${OWN_ORDER}`).get(...own);
        if (!order) return false;
        const { daysAgo, ago: seconds } = request.body;
        if (order.arrived_at === null) arrive(String(order.id), daysAgo, before(seconds), by);
        return true;
      });
      return answer(request, reply, found);
    },
  );

  /**
   * Got something nobody had reported, so there is no report to close. It leaves alone an order
   * someone else has On its way. `since` and `orders` are the Supply the phone knew of: if some has
   * been got after that, this is the same one. Never one the phone `knew`, whose date may have been
   * corrected since.
   */
  app.post<{
    Params: { itemId: string };
    Body: { id: string; since: string; orders: number; knew?: string[]; ago: number };
  }>(
    `${base}/items/:itemId/got`,
    {
      schema: {
        body: {
          ...body({ id, since: {}, orders: {}, ago }).body,
          properties: {
            id,
            since: { type: 'string' },
            orders: { type: 'integer' },
            knew: { type: 'array', items: id, maxItems: MOST_PAST },
            ago,
          },
        },
      },
    },
    (request, reply) => {
      const by = acting(request);
      const { id: given, since, orders, knew = [], ago: seconds } = request.body;
      if (!isDate(since)) return reply.code(400).send({ error: 'not_a_date' } satisfies ApiError);
      const at = before(seconds);
      const itemId = meaning(request, request.params.itemId);
      const found = transaction(db, () => {
        const item = db
          .prepare('SELECT 1 FROM item WHERE id = ? AND household_id = ? AND removed_at IS NULL')
          .get(itemId, by.household.id);
        if (!item) return false;
        if (seen(given)) return true;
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
        const dayOf = (time: unknown) => todayIn(by.household.timeZone, new Date(String(time)));
        const today = dayOf(at);
        const known = JSON.stringify(knew.map((one) => meaning(request, one)));
        const arrivals = db
          .prepare(
            `SELECT id, coalesce(arrived_on, arrived_about) AS day, arrived_at AS at FROM item_order
             WHERE item_id = ? AND undone_at IS NULL AND arrived_at IS NOT NULL
               AND id NOT IN (SELECT value FROM json_each(?))`,
          )
          .all(itemId, known);
        const reports = db
          .prepare(
            `SELECT id, got_at AS at FROM running_low
             WHERE item_id = ? AND undone_at IS NULL AND got_at IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM item_order
                 WHERE low_id = running_low.id AND item_order.undone_at IS NULL)`,
          )
          .all(itemId);
        // The nearest to when this was got. There may have been others since.
        const [same] = [
          ...arrivals.map((one) => ({
            id: String(one.id),
            at: String(one.at),
            day: String(one.day),
            report: false,
          })),
          ...reports.map((one) => ({
            id: String(one.id),
            at: String(one.at),
            day: dayOf(one.at),
            report: true,
          })),
        ]
          .filter(({ day, at: time }) => day > since || (day === since && time > checked))
          .map((one) => ({
            ...one,
            days: Math.abs(daysFrom(one.day, today)),
            ms: Math.abs(at.getTime() - new Date(one.at).getTime()),
          }))
          .sort((a, b) => a.days - b.days || a.ms - b.ms);
        if (same && !same.report) {
          sameAs(given, by.household, same.id);
          return true;
        }
        getNow(given, itemId, at, by);
        if (same) {
          // Both dealt with the same report, so together they count once, and either can be undone.
          db.prepare('UPDATE item_order SET low_id = ? WHERE id = ?').run(String(same.id), given);
        }
        return true;
      });
      return answer(request, reply, found);
    },
  );

  /** Undoes the Person's own, unless someone else got it too. */
  app.delete<{ Params: { orderId: string }; Body: { ago: number } }>(
    `${base}/orders/:orderId/got`,
    { schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const { orderId } = request.params;
      const at = before(request.body.ago);
      transaction(db, () => {
        const real = meaning(request, orderId);
        if (!lastToGo(orderId, real, { person, household })) return;
        const undone = db
          .prepare(
            `UPDATE item_order SET undone_at = ?, undone_by = ?
             WHERE ${OWN_ORDER} AND (arrived_by = ? OR given_up = 1) AND arrived_at <= ?
             RETURNING low_id, arrived_by`,
          )
          .get(at.toISOString(), person.id, real, household.id, person.id, orJustAfter(at));
        if (undone?.low_id) {
          reopen(String(undone.low_id), { ...person, id: String(undone.arrived_by) });
        }
      });
      // Nothing to undo if it turned out to have been got already.
      return answer(request, reply, true);
    },
  );

  /**
   * A one-off was done, so it is no longer kept track of. The first Person to say so is the one
   * remembered. It counts even if someone had removed it by then, because it still happened.
   */
  app.post<{
    Params: { itemId: string };
    Body: { id: string; daysAgo: number | null; ago: number };
  }>(
    `${base}/items/:itemId/finished`,
    {
      schema: body({
        id,
        daysAgo: { type: 'integer', minimum: 0, maximum: 365, nullable: true },
        ago,
      }),
    },
    (request, reply) => {
      const by = acting(request);
      const { id: given, daysAgo, ago: seconds } = request.body;
      const at = before(seconds);
      const itemId = meaning(request, request.params.itemId);
      const found = transaction(db, () => {
        const item = db
          .prepare(
            `SELECT finished, (SELECT json_group_object(question, value) FROM item_answer
               WHERE item_id = item.id) AS answers
             FROM item WHERE id = ? AND household_id = ?`,
          )
          .get(itemId, by.household.id);
        if (!item) return false;
        if (item.finished !== null) {
          if (!seen(given)) sameAs(given, by.household, String(item.finished));
          return true;
        }
        const booked = db
          .prepare(
            'SELECT id FROM item_order WHERE item_id = ? AND arrived_at IS NULL AND undone_at IS NULL',
          )
          .get(itemId);
        // Sent again after it was undone.
        if (seen(given) && booked?.id !== meaning(request, given)) return true;
        const orderId = booked ? String(booked.id) : given;
        if (booked) {
          sameAs(given, by.household, orderId);
          arrive(orderId, daysAgo, at, by);
        } else getNow(given, itemId, at, by);
        // Someone has since said it needs doing again and again, so this was only the first time.
        if (!isOneOff({ kind: null, ...JSON.parse(String(item.answers)) })) return true;
        db.prepare(
          `UPDATE item SET finished = ?1, removed_by = coalesce(removed_by, ?2),
             removed_at = coalesce(removed_at, (SELECT arrived_at FROM item_order WHERE id = ?1))
           WHERE id = ?3`,
        ).run(orderId, by.person.id, itemId);
        return true;
      });
      return answer(request, reply, found);
    },
  );

  /**
   * Undoes the Person's own, unless something of that name has been added since. A booking goes back
   * to being booked.
   */
  app.delete<{ Params: { orderId: string }; Body: { ago: number } }>(
    `${base}/orders/:orderId/finished`,
    { schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const at = before(request.body.ago);
      transaction(db, () => {
        const order = db
          .prepare(
            `SELECT * FROM item_order WHERE ${OWN_ORDER} AND arrived_by = ? AND arrived_at <= ?`,
          )
          .get(meaning(request, request.params.orderId), household.id, person.id, orJustAfter(at));
        if (!order) return;
        const item = db.prepare('SELECT * FROM item WHERE finished = ?').get(String(order.id));
        if (!item) return;
        const others = itemsOf(db, household, now());
        if (others.some(({ name }) => sameName(name, String(item.name)))) return;
        db.prepare(
          order.got === 1
            ? 'UPDATE item_order SET undone_at = ?, undone_by = ? WHERE id = ?'
            : `UPDATE item_order SET arrived_on = NULL, arrived_about = NULL, arrived_at = NULL,
                 arrived_by = NULL, low_id = NULL WHERE id = ?`,
        ).run(...(order.got === 1 ? [at.toISOString(), person.id] : []), String(order.id));
        if (order.low_id !== null) reopen(String(order.low_id), person);
        // Someone may have removed it before that.
        const back =
          item.removed_at === order.arrived_at ? ', removed_at = NULL, removed_by = NULL' : '';
        db.prepare(`UPDATE item SET finished = NULL${back} WHERE id = ?`).run(String(item.id));
      });
      return answer(request, reply, true);
    },
  );

  /**
   * Undoes the Person's own Arrived. If someone else said so, or it has been ordered again since,
   * that stands.
   */
  app.delete<{ Params: { orderId: string }; Body: { ago: number } }>(
    `${base}/orders/:orderId/arrived`,
    { schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const own = [meaning(request, request.params.orderId), household.id];
      const found = transaction(db, () => {
        const order = db.prepare(`SELECT * FROM item_order WHERE ${OWN_ORDER}`).get(...own);
        if (!order) return false;
        const undone = db
          .prepare(
            `UPDATE OR IGNORE item_order
             SET arrived_on = NULL, arrived_about = NULL, arrived_at = NULL, arrived_by = NULL, low_id = NULL, got = 0
             WHERE id = ? AND arrived_by = ? AND arrived_at <= ? AND ${NONE_SINCE}`,
          )
          .run(String(order.id), person.id, orJustAfter(before(request.body.ago)));
        if (undone.changes > 0) {
          if (order.low_id !== null) reopen(String(order.low_id), person);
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
