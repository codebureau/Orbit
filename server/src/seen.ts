import type { Household } from '../../shared/src/api.ts';
import type { Db } from './db.ts';

// What each Person can see (ADR-0010).

/** A Household as one Person sees it. */
export type Home = Pick<Household, 'id' | 'timeZone'> & { viewer: string };

/** For a query on Items or Routines: only what this Person can see. Takes their id. */
export const SEEN = '(only_for IS NULL OR only_for = ?)';

/**
 * Whether any of these ids is of something someone else marked Just me, or of anything recorded about
 * it. Asked of every request, so that no address has to remember to.
 */
export function isHidden(db: Db, personId: string, ids: string[]): boolean {
  if (ids.length === 0) return false;
  const row = db
    .prepare(
      `WITH given (id) AS (SELECT value FROM json_each(?1)),
         -- What each stands for, if someone had done the same thing, and what a correction is about.
         meant (id) AS (
           SELECT id FROM given
           UNION SELECT real_id FROM same_as WHERE id IN (SELECT id FROM given)
           UNION SELECT about FROM fix WHERE id IN (SELECT id FROM given)),
         things (id) AS (
           SELECT id FROM meant
           UNION SELECT item_id FROM running_low WHERE id IN (SELECT id FROM meant)
           UNION SELECT item_id FROM item_order WHERE id IN (SELECT id FROM meant)
           UNION SELECT item_id FROM supply_check WHERE id IN (SELECT id FROM meant)
           UNION SELECT item_id FROM held_up WHERE id IN (SELECT id FROM meant)
           UNION SELECT item_id FROM photo WHERE id IN (SELECT id FROM meant)
           UNION SELECT routine_id FROM routine_done WHERE id IN (SELECT id FROM meant)
           UNION SELECT routine_id FROM routine_away WHERE id IN (SELECT id FROM meant)
           UNION SELECT routine_id FROM routine_part WHERE version IN (SELECT id FROM meant)
           UNION SELECT routine_id FROM routine_portion WHERE version IN (SELECT id FROM meant))
       SELECT 1 FROM (
         SELECT id, only_for FROM item UNION ALL SELECT id, only_for FROM routine)
       WHERE only_for <> ?2 AND id IN (SELECT id FROM things)`,
    )
    .get(JSON.stringify(ids), personId);
  return row !== undefined;
}

/** No id is longer, so there is no need to look through a photo. */
const LONGEST_ID = 80;

/** Every id in what was sent, wherever it is. */
export function idsIn(value: unknown): string[] {
  if (typeof value === 'string') return value.length <= LONGEST_ID ? [value] : [];
  if (typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(idsIn);
}

/** What someone else here has recorded something about, which can't be kept from them now. */
export function usedByOthers(db: Db, householdId: string, personId: string): Set<string> {
  const others =
    '(SELECT person_id FROM household_person WHERE household_id = ?1 AND person_id <> ?2)';
  const by = (...columns: string[]) =>
    `(${columns.map((one) => `${one} IN ${others}`).join(' OR ')})`;
  const rows = db
    .prepare(
      `SELECT id FROM (
         SELECT id FROM item WHERE ${by('created_by', 'lead_set_by', 'photo_set_by')}
         UNION SELECT item_id FROM item_answer WHERE value IS NOT NULL AND ${by('set_by')}
         UNION SELECT item_id FROM running_low
           WHERE undone_at IS NULL AND ${by('reported_by', 'got_by', 'lasts_set_by')}
         UNION SELECT item_id FROM item_order
           WHERE undone_at IS NULL AND ${by('ordered_by', 'arrived_by', 'expected_set_by')}
         UNION SELECT item_id FROM order_fact JOIN item_order ON item_order.id = order_id
           WHERE undone_at IS NULL AND value IS NOT NULL AND ${by('set_by')}
         UNION SELECT item_id FROM supply_check WHERE undone_at IS NULL AND ${by('said_by')}
         UNION SELECT item_id FROM held_up WHERE undone_at IS NULL AND ${by('said_by')}
         UNION SELECT id FROM routine WHERE ${by(
           'created_by',
           'remind_set_by',
           'cut_off_set_by',
           'note_set_by',
           'topic_set_by',
           'assigned_set_by',
           'tell_set_by',
         )}
         UNION SELECT routine_id FROM routine_part WHERE ${by('set_by')}
         UNION SELECT routine_id FROM routine_portion WHERE ${by('set_by')}
         UNION SELECT routine_id FROM routine_once WHERE ${by('set_by')}
         UNION SELECT routine_id FROM routine_turn WHERE assigned IS NOT NULL AND ${by('set_by')}
         UNION SELECT routine_id FROM routine_done WHERE undone_at IS NULL AND ${by('done_by')}
         UNION SELECT about FROM fix WHERE undone_at IS NULL AND ${by('fixed_by')})`,
    )
    .all(householdId, personId);
  return new Set(rows.map(({ id }) => String(id)));
}
