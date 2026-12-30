import type { Household } from '../../shared/src/api.ts';
import type { Db } from './db.ts';

// What each Person can see (ADR-0010).

/** A Household as one Person sees it. */
export type Home = Pick<Household, 'id' | 'timeZone'> & { viewer: string };

/** For a query on Items or Routines: only what this Person can see. Takes their id. */
export const SEEN = '(only_for IS NULL OR only_for = ?)';

/**
 * Each thing that any of these ids is of, or is of anything recorded about, and who sees it: one Person, or
 * null for everyone. Asked of every request, so that no address has to remember to.
 */
export function whoSees(db: Db, ids: string[]): { id: string; onlyFor: string | null }[] {
  if (ids.length === 0) return [];
  return db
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
           UNION SELECT routine_id FROM routine_part
             WHERE version IN (SELECT id FROM meant) OR part_id IN (SELECT id FROM meant)
           UNION SELECT routine_id FROM routine_portion
             WHERE version IN (SELECT id FROM meant) OR portion_id IN (SELECT id FROM meant))
       SELECT id, only_for FROM item WHERE id IN (SELECT id FROM things)
       UNION SELECT id, only_for FROM routine WHERE id IN (SELECT id FROM things)`,
    )
    .all(JSON.stringify(ids))
    .map(({ id, only_for }) => ({
      id: String(id),
      onlyFor: only_for === null ? null : String(only_for),
    }));
}

/** Whether a Routine has ever used something everyone sees, even if it no longer does. */
export const usedShared = (db: Db, ids: string[]): boolean =>
  db
    .prepare(
      `WITH given (id) AS (SELECT value FROM json_each(?))
       SELECT 1 FROM routine_portion JOIN item ON item.id = item_id
       WHERE only_for IS NULL AND routine_id IN (
         SELECT id FROM given UNION SELECT real_id FROM same_as WHERE id IN (SELECT id FROM given))`,
    )
    .get(JSON.stringify(ids)) !== undefined;

/**
 * For something just brought back. Who sees what it went with may have changed meanwhile, and nobody was
 * told that it would go for this too, so they are no longer linked, rather than either being shown or hidden.
 */
export function partIfSeenApart(
  db: Db,
  thingId: string,
  /** When it was removed. */
  since: string,
  today: string,
  at: Date,
): void {
  db.prepare(
    `UPDATE routine_portion SET until_on = ?1, ended_at = ?2
     WHERE until_on IS NULL AND (routine_id = ?3 OR item_id = ?3) AND EXISTS (
       SELECT 1 FROM routine, item WHERE routine.id = routine_id AND item.id = item_id
         AND routine.removed_at IS NULL AND item.removed_at IS NULL
         AND (routine.only_for IS NOT item.only_for OR EXISTS (
           -- Shared, or no longer, while they were apart.
           SELECT 1 FROM (SELECT person_id, max(set_at) AS said,
               sum(value AND shared_with.routine_id IS NOT NULL) AS one,
               sum(value AND shared_with.item_id IS NOT NULL) AS other
             FROM shared_with
             WHERE shared_with.routine_id = routine.id OR shared_with.item_id = item.id
             GROUP BY person_id)
           WHERE said >= ?4 AND one <> other)))`,
  ).run(today, at.toISOString(), thingId, since);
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
         UNION SELECT id FROM routine WHERE ${by('created_by')}
           OR (remind_days_before IS NOT NULL AND ${by('remind_set_by')})
           OR (cut_off IS NOT NULL AND ${by('cut_off_set_by')})
           OR (note IS NOT NULL AND ${by('note_set_by')})
           OR (topic IS NOT NULL AND ${by('topic_set_by')})
           OR (assigned IS NOT NULL AND ${by('assigned_set_by')})
           OR (tell_at IS NOT NULL AND ${by('tell_set_by')})
         UNION SELECT routine_id FROM routine_part WHERE ${by('set_by', 'ended_by')}
         UNION SELECT routine_id FROM routine_portion WHERE ${by('set_by', 'ended_by')}
         -- They did the same as was already done: added it, said it was low, ordered it, or said it was done.
         UNION SELECT coalesce(low.item_id, item_order.item_id, done.routine_id, real_id) FROM same_as
           LEFT JOIN running_low AS low ON low.id = real_id
           LEFT JOIN item_order ON item_order.id = real_id
           LEFT JOIN routine_done AS done ON done.id = real_id
           WHERE withdrawn = 0 AND ${by('said_by')}
         UNION SELECT routine_id FROM routine_once WHERE ${by('set_by')}
         UNION SELECT routine_id FROM routine_turn WHERE assigned IS NOT NULL AND ${by('set_by')}
         UNION SELECT routine_id FROM routine_done WHERE undone_at IS NULL AND ${by('done_by')}
         UNION SELECT about FROM fix WHERE undone_at IS NULL AND ${by('fixed_by')})`,
    )
    .all(householdId, personId);
  return new Set(rows.map(({ id }) => String(id)));
}
