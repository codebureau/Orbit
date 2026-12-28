import type { Everything, Household } from '../../shared/src/api.ts';
import { addDays, todayIn } from '../../shared/src/dates.ts';
import type { Part, Routine } from '../../shared/src/routines.ts';
import type { Db } from './db.ts';
import { itemsOf } from './itemsOf.ts';

/** Anything older no longer shows on the home screen. */
const RECENT_DAYS = 14;

export const everythingOf = (db: Db, household: Household, now: Date): Everything => ({
  items: itemsOf(db, household.id),
  routines: routinesOf(db, household, now),
});

export function routinesOf(
  db: Db,
  { id: householdId, timeZone }: Pick<Household, 'id' | 'timeZone'>,
  now: Date,
): Routine[] {
  const since = addDays(todayIn(timeZone, now), -RECENT_DAYS);
  const own =
    'routine_id IN (SELECT id FROM routine WHERE household_id = ? AND removed_at IS NULL)';
  const parts = db
    .prepare(
      `SELECT * FROM routine_part WHERE ${own} AND (until_on IS NULL OR (until_on > ? AND until_on > starts_on))
       ORDER BY rowid`,
    )
    .all(householdId, since);
  const done = db
    .prepare(
      `SELECT DISTINCT routine_id, on_date FROM routine_done
       WHERE ${own} AND undone_at IS NULL AND on_date >= ? ORDER BY on_date`,
    )
    .all(householdId, since);
  return db
    .prepare(
      `SELECT * FROM routine WHERE household_id = ? AND removed_at IS NULL
       ORDER BY name COLLATE NOCASE, id`,
    )
    .all(householdId)
    .map((row) => ({
      id: String(row.id),
      name: String(row.name),
      parts: parts
        .filter((part) => part.routine_id === row.id)
        .map((part) => ({
          id: String(part.part_id),
          name: part.name === null ? null : String(part.name),
          every: Number(part.every),
          unit: part.unit as Part['unit'],
          startsOn: String(part.starts_on),
          until: part.until_on === null ? null : String(part.until_on),
        })),
      remind:
        row.remind_days_before === null
          ? null
          : {
              daysBefore: Number(row.remind_days_before),
              at: row.remind_at === null ? null : String(row.remind_at),
            },
      cutOff: row.cut_off === null ? null : String(row.cut_off),
      done: done.filter((one) => one.routine_id === row.id).map((one) => String(one.on_date)),
    }));
}
