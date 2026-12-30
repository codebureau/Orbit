import type { Db } from './db.ts';

// Ids for new things come from the phone, so that sending one twice records it once. One that already belongs
// to something else would be taken for that, and could keep it from everyone.

/** Where each kind of thing a phone can add keeps its id. */
const KEPT = {
  item: ['item', 'id'],
  low: ['running_low', 'id'],
  order: ['item_order', 'id'],
  check: ['supply_check', 'id'],
  heldUp: ['held_up', 'id'],
  photo: ['photo', 'id'],
  fix: ['fix', 'id'],
  routine: ['routine', 'id'],
  done: ['routine_done', 'id'],
  part: ['routine_part', 'part_id'],
  partVersion: ['routine_part', 'version'],
  portion: ['routine_portion', 'portion_id'],
  portionVersion: ['routine_portion', 'version'],
} as const;
export type Made = keyof typeof KEPT;

/** What only the server makes, and is looked for in what a phone sends. */
const OWN = ['household', 'person', 'invitation', 'routine_away'];

/** Whether an id belongs to anything, leaving out one kind, or to what that id turned out to mean. */
export function isTaken(db: Db, id: string, except?: Made): boolean {
  const others = Object.entries(KEPT).filter(([made]) => made !== except);
  const places = [...others.map(([, place]) => place), ...OWN.map((table) => [table, 'id'])];
  return (
    db
      .prepare(
        `WITH meant (id) AS (SELECT ?1 UNION SELECT real_id FROM same_as WHERE id = ?1)
         ${places
           .map(
             ([table, column]) =>
               `SELECT 1 FROM ${table} WHERE ${column} IN (SELECT id FROM meant)`,
           )
           .join(' UNION ALL ')}
         LIMIT 1`,
      )
      .get(id) !== undefined
  );
}

/**
 * Whether a part or Portion is of another Routine. Each version of one has the same id, so nothing else
 * stops two Routines from having it.
 */
const isElsewhere = (db: Db, id: string, what: 'part' | 'portion', routineId: string): boolean =>
  db
    .prepare(
      `WITH same (id, real) AS (SELECT id, real_id FROM same_as WHERE id IN (?1, ?2))
       SELECT 1 FROM routine_${what}
       WHERE ${what}_id IN (SELECT ?1 UNION SELECT real FROM same WHERE id = ?1)
         AND routine_id NOT IN (SELECT ?2 UNION SELECT real FROM same WHERE id = ?2)`,
    )
    .get(id, routineId) !== undefined;

/**
 * Whether what was sent gives something new an id that isn't free. `makes` says which of the things sent
 * is for what. The same kind is fine: it was sent before. The last of `sent` counts most, so what is in the
 * address can't be hidden by something of the same name.
 */
export function givesTaken(db: Db, makes: Record<string, Made>, ...sent: unknown[]): boolean {
  const given = Object.assign({}, ...sent) as Record<string, unknown>;
  const ids = Object.entries(makes).flatMap(([name, made]) => {
    const id = given[name];
    return typeof id === 'string' ? [{ id, made }] : [];
  });
  return (
    new Set(ids.map(({ id }) => id)).size < ids.length ||
    ids.some(
      ({ id, made }) =>
        isTaken(db, id, made) ||
        ((made === 'part' || made === 'portion') &&
          isElsewhere(db, id, made, String(given.routineId))),
    )
  );
}
