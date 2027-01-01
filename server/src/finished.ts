import { sameThing } from '../../shared/src/emoji.ts';
import type { Db } from './db.ts';
import type { Home } from './seen.ts';
import { sameSight, sightOf } from './sight.ts';

/** Since when an answer has been what it is now, if it is that. Saying it again changes nothing. */
const since = (question: string, value: string) => `(SELECT min(set_at) FROM past_answer AS said
  WHERE item_id = item.id AND question = '${question}' AND value = ${value}
    AND NOT EXISTS (SELECT 1 FROM past_answer AS other
      WHERE other.item_id = item.id AND other.question = said.question
        AND other.value IS NOT ${value} AND other.set_at >= said.set_at))`;

/**
 * For a query on `item`: a One-off that has been done since it became one. Worked out rather than kept,
 * so whatever takes back or corrects a Done, or says it needs doing again and again, brings it back.
 */
export const FINISHED = `EXISTS (SELECT 1 FROM (
    SELECT arrived_at AS at FROM item_order
      WHERE item_id = item.id AND undone_at IS NULL AND arrived_at IS NOT NULL
    UNION ALL SELECT got_at FROM running_low
      WHERE item_id = item.id AND undone_at IS NULL AND got_at IS NOT NULL AND not_got = 0)
  WHERE at >= max(${since('oneOff', '1')}, ${since('kind', "'service'")}))`;

/**
 * Whether bringing something back would make two of one name for the same people. There may be two if someone
 * sees only one of them.
 */
export function backToTwo(
  db: Db,
  table: 'item' | 'routine',
  { id, name }: { id: string; name?: string },
  { id: householdId, viewer }: Pick<Home, 'id' | 'viewer'>,
  now: Date,
): boolean {
  const called = name ?? db.prepare(`SELECT name FROM ${table} WHERE id = ?`).get(id)?.name;
  const sees = sightOf(db, householdId, viewer, now);
  return db
    .prepare(
      `SELECT id, name, only_for FROM ${table}
       WHERE household_id = ?1 AND id <> ?2 AND removed_at IS NULL
         ${table === 'item' ? `AND NOT ${FINISHED}` : ''}
         AND only_for IS (SELECT only_for FROM ${table} WHERE id = ?2)`,
    )
    .all(householdId, id)
    .some(
      (other) =>
        sameThing(String(other.name), String(called)) &&
        (other.only_for !== null ||
          (sees(String(other.id)) && sameSight(db, householdId, [id, String(other.id)], now))),
    );
}

/** The same, for an Item that comes back because it isn't finished after all. */
export const wouldClash = (
  db: Db,
  itemId: string,
  household: Pick<Home, 'id' | 'viewer'>,
  now: Date,
): boolean =>
  db
    .prepare(`SELECT 1 FROM item WHERE id = ? AND household_id = ? AND ${FINISHED}`)
    .get(itemId, household.id) !== undefined &&
  backToTwo(db, 'item', { id: itemId }, household, now);
