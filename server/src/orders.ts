import type { FastifyInstance } from 'fastify';
import type { ApiError } from '../../shared/src/api.ts';
import { isDate, todayIn } from '../../shared/src/dates.ts';
import { arrivalDay, dealsWith } from '../../shared/src/onItsWay.ts';
import { acting, body } from './auth.ts';
import { ago, changesTo, id, NOT_REPORTED_SINCE, orJustAfter } from './changes.ts';
import { type Db, transaction } from './db.ts';

// Every statement below names the Household, so an id from someone else's never matches.
const HOUSE_ORDER = 'id = ? AND item_id IN (SELECT id FROM item WHERE household_id = ?)';
const OWN_ORDER = `${HOUSE_ORDER} AND undone_at IS NULL`;
/** Even if that one has arrived too, bringing back an older one would be wrong. */
const NONE_SINCE = `NOT EXISTS (SELECT 1 FROM item_order AS newer
  WHERE newer.item_id = item_order.item_id AND newer.id <> item_order.id
    AND newer.undone_at IS NULL AND newer.ordered_at > item_order.ordered_at)`;

/** Ordered and Arrived. An Item is On its way once at a time. */
export function registerOrders(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  const base = '/api/households/:householdId';
  const { answer, before, meaning, sameAs, withdraw } = changesTo(db, now);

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
        const seen = db
          .prepare(
            'SELECT 1 FROM item_order WHERE id = ?1 UNION SELECT 1 FROM same_as WHERE id = ?1',
          )
          .get(given);
        // Sent again because the answer was lost. Whatever has happened since still stands.
        if (seen) return true;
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
        if (withdraw(orderId, household) && !everyone) return true;
        const own = [meaning(request, orderId), household.id];
        const shared = db
          .prepare('SELECT 1 FROM same_as WHERE real_id = ? AND household_id = ? AND withdrawn = 0')
          .get(...own);
        if (!shared || everyone) {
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
        `UPDATE OR IGNORE item_order SET undone_at = NULL, undone_by = NULL, kept_at = ?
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
        `UPDATE item_order SET expected_on = ?, expected_set_by = ?,
           expected_set_at = max(coalesce(expected_set_at, ''), ?)
         WHERE ${OWN_ORDER} AND (expected_set_at IS NULL OR expected_set_at <= ?)`,
      ).run(on, person.id, at.toISOString(), ...own, orJustAfter(at));
      const found = db.prepare(`SELECT 1 FROM item_order WHERE ${OWN_ORDER}`).get(...own);
      return answer(request, reply, found !== undefined);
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
      const { person, household } = acting(request);
      const at = before(request.body.ago);
      const own = [meaning(request, request.params.orderId), household.id];
      const found = transaction(db, () => {
        const order = db.prepare(`SELECT * FROM item_order WHERE ${OWN_ORDER}`).get(...own);
        if (!order || order.arrived_at !== null) return order !== undefined;
        const said = todayIn(household.timeZone, at);
        const arrivedOn = arrivalDay(String(order.ordered_on), said, request.body.daysAgo);
        const low = db
          .prepare(
            `SELECT id, noticed_on FROM running_low
             WHERE item_id = ? AND got_at IS NULL AND undone_at IS NULL AND reported_at <= ?`,
          )
          .get(String(order.item_id), orJustAfter(at));
        const lowId = low && dealsWith(arrivedOn, String(low.noticed_on)) ? String(low.id) : null;
        db.prepare('UPDATE running_low SET got_at = ?, got_by = ? WHERE id = ?').run(
          at.toISOString(),
          person.id,
          lowId,
        );
        db.prepare(
          `UPDATE item_order SET arrived_on = ?, arrived_at = ?, arrived_by = ?, low_id = ?
           WHERE id = ?`,
        ).run(arrivedOn, at.toISOString(), person.id, lowId, String(order.id));
        return true;
      });
      return answer(request, reply, found);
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
             SET arrived_on = NULL, arrived_at = NULL, arrived_by = NULL, low_id = NULL
             WHERE id = ? AND arrived_by = ? AND arrived_at <= ? AND ${NONE_SINCE}`,
          )
          .run(String(order.id), person.id, orJustAfter(before(request.body.ago)));
        if (undone.changes > 0 && order.low_id !== null) {
          // Ignored if it has been reported Running low again since.
          db.prepare(
            `UPDATE OR IGNORE running_low SET got_at = NULL, got_by = NULL WHERE id = ? AND ${NOT_REPORTED_SINCE}`,
          ).run(String(order.low_id));
        }
        return true;
      });
      return answer(request, reply, found);
    },
  );
}
