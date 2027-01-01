import { daysFrom, isDate, todayIn } from '../../shared/src/dates.ts';
import { dealsWith, isSameGot } from '../../shared/src/onItsWay.ts';
import type { Seen } from './auth.ts';
import { orJustAfter } from './changes.ts';
import type { Db } from './db.ts';

/** Nothing newer says how much there was, so a report can still be the latest word. */
export const NOTHING_SINCE = `NOT EXISTS (SELECT 1 FROM supply_check
    WHERE item_id = running_low.item_id AND undone_at IS NULL AND said_at > ?1)
  AND NOT EXISTS (SELECT 1 FROM item_order
    WHERE item_id = running_low.item_id AND undone_at IS NULL AND arrived_at > ?1)`;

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
const correctedBy = (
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

/** What a phone showed had been got, and when each came. */
export interface Knew {
  knew?: string[];
  knewOn?: (string | null)[];
}

/**
 * Whether what came is nothing new to them: they corrected it, or their phone showed it. Unless someone
 * else has since moved it to about now, which is then what they are saying. Nobody moved it if their own
 * was only taken for one from someone else, or it is a guess.
 */
export function knownTo(
  db: Db,
  household: Pick<Seen, 'id' | 'viewer' | 'timeZone'>,
  { knew = [], knewOn = [] }: Knew,
  at: Date,
  meaning: (id: string) => string,
): (came: Came) => boolean {
  const today = todayIn(household.timeZone, at);
  const corrected = correctedBy(db, household, at);
  const shown = new Map(
    knew.map((given, n) => [meaning(given), { was: knewOn[n], joined: meaning(given) !== given }]),
  );
  const near = (day: string) => isSameGot({ day, sure: true, saidOn: day }, today);
  const fixed = db.prepare("SELECT 1 FROM fix WHERE about = ? AND kind = 'dates'");
  return ({ id, day, sure }) => {
    if (corrected.has(id)) return true;
    const one = shown.get(id);
    if (!one) return false;
    const { was, joined } = one;
    if (!was || !isDate(was) || near(was) || !near(day)) return true;
    return (joined || !sure) && !fixed.get(id);
  };
}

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

/**
 * The latest report, if what dealt with it didn't happen but more was known by then. With what was known
 * gone too, it is the latest word again.
 */
export function lostReport(db: Db, itemId: string): string | undefined {
  const last = db
    .prepare(
      `SELECT * FROM running_low WHERE item_id = ? AND undone_at IS NULL
       ORDER BY reported_at DESC, rowid DESC LIMIT 1`,
    )
    .get(itemId);
  if (last?.not_got !== 1) return undefined;
  const known = db
    .prepare(
      `SELECT 1 FROM supply_check WHERE item_id = ? AND undone_at IS NULL AND said_at > ?
       UNION ALL SELECT 1 FROM item_order WHERE item_id = ? AND undone_at IS NULL
         AND (low_id = ? OR arrived_at > ? AND (arrived_on IS NULL OR arrived_on >= ?))`,
    )
    .get(
      itemId,
      String(last.got_at),
      itemId,
      String(last.id),
      String(last.reported_at),
      String(last.noticed_on),
    );
  return known ? undefined : String(last.id);
}

/** Makes that one Running low again, if there is one. */
export function reopenLost(db: Db, itemId: string): void {
  const lost = lostReport(db, itemId);
  if (!lost) return;
  db.prepare(
    `UPDATE OR IGNORE running_low SET got_at = NULL, got_by = NULL, not_got = 0, unaware_got = NULL
     WHERE id = ?`,
  ).run(lost);
}

/** With a report put back, an older one is no longer the latest word. */
export function closeOlder(db: Db, lowId: string): void {
  db.prepare(
    `UPDATE running_low SET got_at = back.reported_at, not_got = 1
     FROM (SELECT item_id, reported_at FROM running_low WHERE id = ?) AS back
     WHERE running_low.item_id = back.item_id AND got_at IS NULL AND undone_at IS NULL
       AND running_low.reported_at < back.reported_at`,
  ).run(lowId);
}

/** Reports dealt with by something whoever got it didn't know was reported. */
export const unawareOf = (db: Db, orderId: string): Record<string, unknown>[] =>
  db
    .prepare(
      'SELECT id, got_at, got_by FROM running_low WHERE unaware_got = ? AND undone_at IS NULL',
    )
    .all(orderId);

/** With what dealt with a report taken back, what else did, or has been got since and still does. */
export const nextFor = (db: Db, lowId: string): Record<string, unknown> | undefined =>
  db
    .prepare(
      `SELECT item_order.*, noticed_on FROM item_order
       JOIN running_low ON running_low.id = ?1 AND running_low.item_id = item_order.item_id
       WHERE item_order.undone_at IS NULL AND (low_id = ?1 OR low_id IS NULL AND arrived_at > reported_at)
         AND NOT EXISTS (SELECT 1 FROM running_low AS newer
           WHERE newer.item_id = item_order.item_id AND newer.undone_at IS NULL
             AND newer.reported_at > running_low.reported_at AND newer.reported_at < arrived_at)
       ORDER BY low_id IS NULL, arrived_at, item_order.rowid`,
    )
    .all(lowId)
    .find(
      (one) =>
        one.low_id === lowId ||
        dealsWith(one.arrived_on === null ? null : String(one.arrived_on), String(one.noticed_on)),
    );

/** Gives it to that one. False if there is none. */
export function handOn(db: Db, lowId: string): boolean {
  const next = nextFor(db, lowId);
  if (next) link(db, lowId, next);
  return next !== undefined;
}

/**
 * Gives a report to something said to have come before it was made, which whoever reported it didn't know.
 * How little there was no longer counts then, unless it turned out to come on a later day.
 */
export function giveTo(
  db: Db,
  came: Came,
  low: Record<string, unknown>,
  got: { at: string; by: string },
): void {
  const lowId = String(low.id);
  db.prepare('UPDATE item_order SET low_id = NULL WHERE low_id = ?').run(lowId);
  db.prepare('UPDATE running_low SET got_at = ?, got_by = ?, unaware_got = ? WHERE id = ?').run(
    got.at,
    got.by,
    came.id,
    lowId,
  );
  if (came.day <= String(low.noticed_on)) return;
  db.prepare('UPDATE item_order SET low_id = ? WHERE id = ? AND low_id IS NULL').run(
    lowId,
    came.id,
  );
}

/**
 * After a correction is undone: something got may be back. A report it dealt with is dealt with again, and
 * any others got on another day for the same report count as well.
 */
export function settle(db: Db, itemId: string, timeZone: string): void {
  const all = cameOf(db, itemId).sort((a, b) => a.at.localeCompare(b.at));
  const dayOf = (one: Came) => todayIn(timeZone, new Date(one.at));
  const linked = db.prepare('SELECT low_id, arrived_by FROM item_order WHERE id = ?');
  const given = db.prepare('SELECT 1 FROM item_order WHERE low_id = ?');
  for (const { id, got_at, got_by, not_got, unaware_got, reported_at, noticed_on } of db
    .prepare('SELECT * FROM running_low WHERE item_id = ? AND undone_at IS NULL')
    .all(itemId)) {
    const [lowId, said, on] = [String(id), String(reported_at), String(noticed_on)];
    const [first, ...others] = all.filter((one) => linked.get(one.id)?.low_id === lowId);
    if (!first) {
      // What dealt with it was taken back while this was being corrected.
      const gone = got_at !== null && not_got === 0 && unaware_got === null && given.get(lowId);
      if (gone && !handOn(db, lowId)) {
        db.prepare('UPDATE running_low SET not_got = 1 WHERE id = ?').run(lowId);
      }
      if (got_at === null && !handOn(db, lowId)) {
        // What was got for a newer report was got since this one as well.
        const since = all.find(
          ({ at, day, sure }) => at > said && dealsWith(sure ? day : null, on),
        );
        if (since) {
          db.prepare('UPDATE running_low SET got_at = ?, not_got = 1 WHERE id = ?').run(
            since.at,
            lowId,
          );
        }
      }
      continue;
    }
    // Whoever got it since may be down as having dealt with it.
    const by = String(linked.get(first.id)?.arrived_by);
    if (got_at === null || not_got === 1 || got_by !== by) {
      db.prepare('UPDATE running_low SET got_at = ?, got_by = ?, not_got = 0 WHERE id = ?').run(
        first.at,
        by,
        lowId,
      );
    }
    for (const one of others) {
      if (isSameGot({ ...first, saidOn: dayOf(first) }, one.day)) continue;
      db.prepare('UPDATE item_order SET low_id = NULL, said_of = ? WHERE id = ?').run(
        lowId,
        one.id,
      );
    }
  }
}

function link(db: Db, lowId: string, order: Record<string, unknown>) {
  db.prepare(
    'UPDATE item_order SET low_id = NULL, said_of = ?1 WHERE low_id = ?1 AND undone_at IS NULL AND ?2 IS NOT low_id',
  ).run(lowId, order.low_id as string | null);
  db.prepare('UPDATE item_order SET low_id = ? WHERE id = ?').run(lowId, String(order.id));
  db.prepare('UPDATE running_low SET got_at = ?, got_by = ?, unaware_got = NULL WHERE id = ?').run(
    String(order.arrived_at),
    String(order.arrived_by),
    lowId,
  );
}
