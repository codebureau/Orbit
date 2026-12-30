import type { Everything, Item } from '../../shared/src/api.ts';
import { sameName } from '../../shared/src/names.ts';
import type { Routine } from '../../shared/src/routines.ts';
import { topicOf } from '../../shared/src/topics.ts';
import type { Db } from './db.ts';

// What someone sees who doesn't see everything (ADR-0010).

/** What was theirs just this once stays in sight this long after, so that they can still put it right. */
const AFTER_DAYS = 7;

export type Sees = (thingId: string) => boolean;

const everything: Sees = () => true;

export const seesAll = (db: Db, householdId: string, personId: string): boolean =>
  db
    .prepare('SELECT sees_all FROM household_person WHERE household_id = ? AND person_id = ?')
    .get(householdId, personId)?.sees_all !== 0;

/**
 * Whether a Person sees each thing, apart from what is Just me. If not everything, it is what they added, is
 * Assigned to them, or is Shared with them alone or by its Topic, and all that any of it is linked with.
 * What they removed themselves they could see, and may want back for a while.
 */
export function sightOf(
  db: Db,
  householdId: string,
  personId: string,
  now: Date,
  groups = () => groupsOf(db, householdId),
): Sees {
  if (seesAll(db, householdId, personId)) return everything;
  const since = new Date(now.getTime() - AFTER_DAYS * 86_400_000).toISOString();
  const seen = new Set(
    db
      .prepare(
        `SELECT id FROM item WHERE household_id = ?1
           AND (created_by = ?2 OR (removed_by = ?2 AND removed_at >= ?3))
         UNION SELECT id FROM routine
           WHERE household_id = ?1
             AND (created_by = ?2 OR assigned = ?2 OR (removed_by = ?2 AND removed_at >= ?3))
         UNION SELECT coalesce(item_id, routine_id) FROM shared_with WHERE person_id = ?2 AND value = 1
         UNION SELECT turn.routine_id FROM routine_turn AS turn
           LEFT JOIN routine_once AS moved USING (routine_id, on_date)
           WHERE assigned = ?2
             AND max(turn.on_date, coalesce(to_date, turn.on_date)) >= substr(?3, 1, 10)
         UNION SELECT item_id FROM item_answer WHERE question = 'assigned' AND value = ?2
         UNION SELECT item_id FROM item_answer AS said WHERE question = 'assignedOnce' AND value = ?2
           AND NOT EXISTS (SELECT 1 FROM item_order WHERE item_id = said.item_id
             AND undone_at IS NULL AND arrived_at BETWEEN said.set_at AND ?3)`,
      )
      .all(householdId, personId, since)
      .map(({ id }) => String(id)),
  );
  const topics = db
    .prepare('SELECT topic FROM topic_shared WHERE household_id = ? AND person_id = ?')
    .all(householdId, personId)
    .map(({ topic }) => String(topic));
  for (const { ids, topics: its } of groups()) {
    const shared = its.some((topic) => topics.some((one) => sameName(one, topic)));
    if (shared || ids.some((id) => seen.has(id))) for (const id of ids) seen.add(id);
  }
  return (id) => seen.has(id);
}

/** Those that are linked, however far apart, and every Topic any of them has. */
interface Group {
  ids: string[];
  topics: string[];
}

/** Everything, each with all it is linked with. Asked of every request, so nothing is compared with all the rest. */
function groupsOf(db: Db, householdId: string, back = ''): Group[] {
  const { items, routines } = outline(db, householdId, back);
  const beside = new Map<string, (Item | Routine)[]>();
  const put = (id: string, one: Item | Routine) =>
    beside.get(id)?.push(one) ?? beside.set(id, [one]);
  const itemsById = new Map(items.map((item) => [item.id, item]));
  for (const routine of routines) {
    for (const { itemId } of routine.portions ?? []) {
      const item = itemsById.get(itemId);
      if (!item) continue;
      put(itemId, routine);
      put(routine.id, item);
    }
  }
  const done = new Set<string>();
  return [...items, ...routines].flatMap((first) => {
    if (done.has(first.id)) return [];
    const group = new Set<Item | Routine>([first]);
    // What is added on the way is gone through too.
    for (const one of group) for (const other of beside.get(one.id) ?? []) group.add(other);
    for (const { id } of group) done.add(id);
    const those = [...group];
    const all: Everything = {
      items: those.filter((one): one is Item => !('parts' in one)),
      routines: those.filter((one): one is Routine => 'parts' in one),
    };
    const said = new Set(those.flatMap(({ topic }) => topic ?? []));
    // Which one counts only matters if there are several, and takes longer.
    const topics = said.size > 1 ? those.flatMap((one) => topicOf(one, all) ?? []) : said;
    return [{ ids: those.map(({ id }) => id), topics: [...new Set(topics)] }];
  });
}

/** Everything that hasn't been removed, and what may be brought back: only what each is to do with, and what uses what. */
function outline(db: Db, householdId: string, back: string): Everything {
  const portions = db
    .prepare(
      `SELECT routine_id, item_id FROM routine_portion
       WHERE until_on IS NULL AND routine_id IN (SELECT id FROM routine WHERE household_id = ?)`,
    )
    .all(householdId);
  const said = (topic: unknown) => (topic === null ? {} : { topic: String(topic) });
  return {
    items: db
      .prepare(
        `SELECT id, (SELECT value FROM item_answer WHERE item_id = item.id AND question = 'topic') AS topic
         FROM item WHERE household_id = ? AND ((removed_at IS NULL AND only_for IS NULL) OR id = ?)`,
      )
      .all(householdId, back)
      .map((row) => ({ id: String(row.id), ...said(row.topic) }) as Item),
    routines: db
      .prepare(
        `SELECT id, topic FROM routine
         WHERE household_id = ? AND ((removed_at IS NULL AND only_for IS NULL) OR id = ?)`,
      )
      .all(householdId, back)
      .map(
        (row) =>
          ({
            id: String(row.id),
            ...said(row.topic),
            parts: [],
            portions: portions
              .filter(({ routine_id }) => routine_id === row.id)
              .map(({ item_id }) => ({ itemId: String(item_id) })),
          }) as unknown as Routine,
      ),
  };
}

/** For each thing, who it is Shared with alone, and which of those who don't see everything see it. */
export function sharedAmong(db: Db, householdId: string, now: Date) {
  let known: Group[] | undefined;
  const groups = () => {
    known ??= groupsOf(db, householdId);
    return known;
  };
  const some = db
    .prepare('SELECT person_id FROM household_person WHERE household_id = ? AND sees_all = 0')
    .all(householdId)
    .map(({ person_id }) => ({
      id: String(person_id),
      sees: sightOf(db, householdId, String(person_id), now, groups),
    }));
  if (some.length === 0) return () => ({});
  const alone = db
    .prepare(
      `SELECT coalesce(item_id, routine_id) AS id, person_id FROM shared_with
       WHERE value = 1 AND person_id IN (SELECT person_id FROM household_person
         WHERE household_id = ? AND sees_all = 0)`,
    )
    .all(householdId);
  return (thingId: string) => ({
    seenBy: some.filter(({ sees }) => sees(thingId)).map(({ id }) => id),
    sharedWith: alone.filter(({ id }) => id === thingId).map(({ person_id }) => String(person_id)),
  });
}

/** Whether exactly the same people would see both, once the first is back. */
export function sameSight(
  db: Db,
  householdId: string,
  [back, other]: [string, string],
  now: Date,
): boolean {
  const groups = groupsOf(db, householdId, back);
  return db
    .prepare('SELECT person_id FROM household_person WHERE household_id = ? AND sees_all = 0')
    .all(householdId)
    .every(({ person_id }) => {
      const sees = sightOf(db, householdId, String(person_id), now, () => groups);
      return sees(back) === sees(other);
    });
}
