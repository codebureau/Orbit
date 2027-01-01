import type { Portion } from '../../shared/src/counting.ts';
import { addDays, todayIn } from '../../shared/src/dates.ts';
import type { Away, Once, Part, Routine } from '../../shared/src/routines.ts';
import type { Db } from './db.ts';
import { type Home, SEEN } from './seen.ts';
import { sightOf } from './sight.ts';

/** Anything older no longer shows on the home screen. */
const RECENT_DAYS = 14;

export function routinesOf(
  db: Db,
  { id: householdId, timeZone, viewer }: Home,
  now: Date,
): Routine[] {
  const sees = sightOf(db, householdId, viewer, now);
  const since = addDays(todayIn(timeZone, now), -RECENT_DAYS);
  const own =
    'routine_id IN (SELECT id FROM routine WHERE household_id = ? AND removed_at IS NULL)';
  const parts = db
    .prepare(
      `SELECT * FROM routine_part WHERE ${own} AND (until_on IS NULL OR (until_on > ? AND until_on > starts_on))
       ORDER BY rowid`,
    )
    .all(householdId, since);
  const portions = db
    .prepare(
      `SELECT *, (SELECT only_for FROM item WHERE id = item_id) AS only_for
       FROM routine_portion WHERE ${own}
         AND item_id IN (SELECT id FROM item WHERE ${SEEN}) AND (until_on IS NULL OR (until_on > ? AND until_on > from_on))
       ORDER BY rowid`,
    )
    .all(householdId, viewer, since)
    // Nor what only used to be used, by its id.
    .filter((row) => row.only_for !== null || sees(String(row.item_id)));
  const once = db
    .prepare(
      `SELECT * FROM routine_once WHERE ${own} AND max(on_date, to_date) >= ? ORDER BY on_date`,
    )
    .all(householdId, since);
  const away = db
    .prepare(
      `SELECT * FROM routine_away WHERE ${own} AND undone_at IS NULL AND until_on > ?
       ORDER BY from_on`,
    )
    .all(householdId, since);
  const done = db
    .prepare(
      `SELECT DISTINCT routine_id, on_date FROM routine_done
       WHERE ${own} AND undone_at IS NULL AND on_date >= ? ORDER BY on_date`,
    )
    .all(householdId, since);
  const turns = db
    .prepare(
      // One moved to later is still for whoever it was given to.
      `SELECT * FROM routine_turn WHERE ${own} AND assigned IS NOT NULL
         AND max(on_date, coalesce((SELECT to_date FROM routine_once AS moved
           WHERE moved.routine_id = routine_turn.routine_id
             AND moved.on_date = routine_turn.on_date), on_date)) >= ?
       ORDER BY on_date`,
    )
    .all(householdId, since);
  const turnsOf = (id: unknown): Pick<Routine, 'turns'> => {
    const its = turns.filter((one) => one.routine_id === id);
    return its.length > 0
      ? {
          turns: its.map(({ on_date, assigned }) => ({
            on: String(on_date),
            assigned: String(assigned),
          })),
        }
      : {};
  };
  const awayFrom = (id: unknown): Pick<Routine, 'away'> => {
    const times = away.filter((one) => one.routine_id === id).map(awayOf);
    return times.length > 0 ? { away: times } : {};
  };
  return db
    .prepare(
      `SELECT * FROM routine WHERE household_id = ? AND removed_at IS NULL AND ${SEEN}
       ORDER BY name COLLATE NOCASE, created_at, id`,
    )
    .all(householdId, viewer)
    .filter((row) => row.only_for !== null || sees(String(row.id)))
    .map((row) => ({
      id: String(row.id),
      name: String(row.name),
      parts: parts.filter((part) => part.routine_id === row.id).map(partOf),
      ...awayFrom(row.id),
      once: once.filter((one) => one.routine_id === row.id).map(onceOf),
      portions: portions.filter((portion) => portion.routine_id === row.id).map(portionOf),
      remind:
        row.remind_days_before === null
          ? null
          : {
              daysBefore: Number(row.remind_days_before),
              at: row.remind_at === null ? null : String(row.remind_at),
            },
      cutOff: row.cut_off === null ? null : String(row.cut_off),
      ...(row.note !== null && { note: String(row.note) }),
      ...(row.topic !== null && { topic: String(row.topic) }),
      ...(row.emoji !== null && { emoji: String(row.emoji) }),
      ...(row.assigned !== null && { assigned: String(row.assigned) }),
      ...turnsOf(row.id),
      ...(row.only_for !== null && { justMe: true as const }),
      ...(row.tell_at !== null && {
        tellAll: { daysBefore: Number(row.tell_days_before), at: String(row.tell_at) },
      }),
      done: done.filter((one) => one.routine_id === row.id).map((one) => String(one.on_date)),
    }));
}

type Row = Record<string, unknown>;
const text = (value: unknown) => (value === null ? null : String(value));

export const partOf = (row: Row): Part => ({
  id: String(row.part_id),
  name: text(row.name),
  every: Number(row.every),
  unit: row.unit as Part['unit'],
  startsOn: String(row.starts_on),
  until: text(row.until_on),
});

export const awayOf = (row: Row): Away => ({
  from: String(row.from_on),
  until: String(row.until_on),
});

export const onceOf = (row: Row): Once => ({
  on: String(row.on_date),
  to: String(row.to_date),
  parts: row.parts === null ? null : JSON.parse(String(row.parts)),
});

export const portionOf = (row: Row): Portion => ({
  id: String(row.portion_id),
  name: text(row.name),
  itemId: String(row.item_id),
  halves: Number(row.halves),
  from: String(row.from_on),
  until: text(row.until_on),
});
