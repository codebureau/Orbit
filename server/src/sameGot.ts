import { daysFrom, todayIn } from '../../shared/src/dates.ts';
import { dealsWith, isSameGot } from '../../shared/src/onItsWay.ts';
import type { Seen } from './auth.ts';
import { orJustAfter } from './changes.ts';
import type { Db } from './db.ts';

// Two People can both say Got it, and one may be sent long after it was said. Which are the same one?

export interface Came {
  id: string;
  /** When it was said to have arrived. */
  at: string;
  /** The day it came, or about when if nobody is sure. */
  day: string;
  sure: boolean;
}

/** What has been got of an Item and still stands. */
export const cameOf = (db: Db, itemId: string): Came[] =>
  db
    .prepare(
      `SELECT id, arrived_at AS at, arrived_on, coalesce(arrived_on, arrived_about) AS day
       FROM item_order WHERE item_id = ? AND undone_at IS NULL AND arrived_at IS NOT NULL`,
    )
    .all(itemId)
    .map((one) => ({
      id: String(one.id),
      at: String(one.at),
      day: String(one.day),
      sure: one.arrived_on !== null,
    }));

/** The one someone means by a Got it said `at`, if it is any of them. */
export function sameGot<T extends Came>(all: T[], at: Date, timeZone: string): T | undefined {
  const dayOf = (time: Date) => todayIn(timeZone, time);
  const today = dayOf(at);
  const [nearest] = all
    .filter(({ day, sure, at: said }) =>
      isSameGot({ day, sure, saidOn: dayOf(new Date(said)) }, today),
    )
    .map((one) => ({
      one,
      days: Math.abs(daysFrom(one.day, today)),
      ms: Math.abs(at.getTime() - Date.parse(one.at)),
    }))
    .sort((a, b) => a.days - b.days || a.ms - b.ms);
  return nearest?.one;
}

/**
 * Those this Person had corrected by then, or said did happen after all. They knew of each, though
 * their phone may not have shown it yet.
 */
export const correctedBy = (
  db: Db,
  { id: householdId, viewer }: Pick<Seen, 'id' | 'viewer'>,
  at: Date,
): Set<string> =>
  new Set(
    db
      .prepare(
        `SELECT about FROM fix WHERE household_id = ?1 AND fixed_by = ?2
           AND ((kind = 'dates' AND fixed_at <= ?3) OR (kind = 'notSo' AND undone_at <= ?3))`,
      )
      .all(householdId, viewer, orJustAfter(at))
      .map(({ about }) => String(about)),
  );

/**
 * One sent late may have come before what was thought to have dealt with a report. Then it is what did,
 * and the newer one was got as well.
 */
export function takeOver(db: Db, orderId: string): void {
  const own = db.prepare('SELECT * FROM item_order WHERE id = ?').get(orderId);
  if (!own || own.low_id !== null) return;
  const low = db
    .prepare(
      `SELECT id, noticed_on FROM running_low
       WHERE item_id = ?1 AND undone_at IS NULL AND not_got = 0 AND reported_at <= ?2 AND got_at > ?2
         AND EXISTS (SELECT 1 FROM item_order WHERE low_id = running_low.id
           AND item_order.undone_at IS NULL AND arrived_at > ?2)
       ORDER BY reported_at DESC LIMIT 1`,
    )
    .get(String(own.item_id), String(own.arrived_at));
  if (!low || !dealsWith(String(own.arrived_on), String(low.noticed_on))) return;
  link(db, String(low.id), own);
}

/** With what dealt with a report taken back, whether something got since still does. */
export function handOn(db: Db, lowId: string): boolean {
  const next = db
    .prepare(
      `SELECT item_order.*, noticed_on FROM item_order
       JOIN running_low ON running_low.id = ?1 AND running_low.item_id = item_order.item_id
       WHERE item_order.undone_at IS NULL AND low_id IS NULL AND arrived_at > reported_at
         AND NOT EXISTS (SELECT 1 FROM running_low AS newer
           WHERE newer.item_id = item_order.item_id AND newer.undone_at IS NULL
             AND newer.reported_at > running_low.reported_at AND newer.reported_at < arrived_at)
       ORDER BY arrived_at, item_order.rowid`,
    )
    .all(lowId)
    .find((one) =>
      dealsWith(one.arrived_on === null ? null : String(one.arrived_on), String(one.noticed_on)),
    );
  if (next) link(db, lowId, next);
  return next !== undefined;
}

function link(db: Db, lowId: string, order: Record<string, unknown>) {
  db.prepare('UPDATE item_order SET low_id = NULL WHERE low_id = ?').run(lowId);
  db.prepare('UPDATE item_order SET low_id = ? WHERE id = ?').run(lowId, String(order.id));
  db.prepare('UPDATE running_low SET got_at = ?, got_by = ? WHERE id = ?').run(
    String(order.arrived_at),
    String(order.arrived_by),
    lowId,
  );
}
