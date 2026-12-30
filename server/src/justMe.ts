import type { FastifyInstance } from 'fastify';
import type { ApiError } from '../../shared/src/api.ts';
import { canBeJustMe } from '../../shared/src/assigned.ts';
import { sameName } from '../../shared/src/names.ts';
import { acting, body, type Seen } from './auth.ts';
import { ago, changesTo, orJustAfter } from './changes.ts';
import { type Db, transaction } from './db.ts';
import { FINISHED } from './finished.ts';
import { everythingOf } from './itemsOf.ts';
import { usedByOthers } from './seen.ts';

/** Whether everyone would then see two of one name. */
const twoOf = (db: Db, table: 'item' | 'routine', { id: householdId }: Seen, name: string) =>
  db
    .prepare(
      `SELECT name FROM ${table} WHERE household_id = ? AND only_for IS NULL AND removed_at IS NULL
         ${table === 'item' ? `AND NOT ${FINISHED}` : ''}`,
    )
    .all(householdId)
    .some((other) => sameName(String(other.name), name));

/**
 * All that is one need with it, with when it was last said who sees each. Unlike what the phone works out,
 * that includes what has been removed, as bringing it back must not join it to something seen by others.
 */
const groupOf = (db: Db, thingId: string) =>
  db
    .prepare(
      `WITH RECURSIVE pair (one, other) AS (
         SELECT routine_id, item_id FROM routine_portion WHERE until_on IS NULL
         UNION SELECT item_id, routine_id FROM routine_portion WHERE until_on IS NULL),
       together (id) AS (SELECT ? UNION SELECT other FROM pair JOIN together ON one = id)
       SELECT 'item' AS kind, id, name, removed_at, only_for, only_for_set_at
         FROM item WHERE id IN (SELECT id FROM together)
       UNION ALL SELECT 'routine', id, name, removed_at, only_for, only_for_set_at
         FROM routine WHERE id IN (SELECT id FROM together)`,
    )
    .all(thingId)
    .map((row) => ({
      table: row.kind as 'item' | 'routine',
      id: String(row.id),
      name: String(row.name),
      removed: row.removed_at !== null,
      justMe: row.only_for !== null,
      setAt: String(row.only_for_set_at ?? ''),
    }));

/**
 * Says who sees something, and what is one need with it: only whoever is looking, or everyone. Returns why
 * it can't be so, having changed nothing. The caller is already in a transaction.
 */
export function setSeen(
  db: Db,
  household: Seen,
  { thingId, value, at, now }: { thingId: string; value: boolean; at: Date; now: Date },
): 'not_found' | 'others_too' | 'name_used' | undefined {
  const { viewer } = household;
  const all = everythingOf(db, household, now);
  const thing = [...all.items, ...all.routines].find(({ id }) => id === thingId);
  if (!thing) return 'not_found';
  const group = groupOf(db, thing.id);
  // All of it or none, so what is one need is never seen by some people in part.
  if (group.some(({ setAt }) => setAt > orJustAfter(at))) return undefined;
  if (value) {
    const others = usedByOthers(db, household.id, viewer);
    const theirs = group.some(({ id }) => others.has(id));
    if (theirs || !canBeJustMe(thing, all, viewer)) return 'others_too';
  } else if (
    group.some((one) => one.justMe && !one.removed && twoOf(db, one.table, household, one.name))
  ) {
    return 'name_used';
  }
  for (const { table, id, justMe } of group) {
    if (justMe === value) continue;
    db.prepare(
      `UPDATE ${table} SET only_for = ?, only_for_set_by = ?,
         only_for_set_at = max(coalesce(only_for_set_at, ''), ?) WHERE id = ?`,
    ).run(value ? viewer : null, viewer, at.toISOString(), id);
  }
  return undefined;
}

/** Who can see something: everyone, or only whoever says so (ADR-0010). */
export function registerJustMe(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  const { answer, before, meaning } = changesTo(db, now);
  for (const what of ['items', 'routines'] as const) {
    app.put<{ Params: { thingId: string }; Body: { value: boolean; ago: number } }>(
      `/api/households/:householdId/${what}/:thingId/just-me`,
      { schema: body({ value: { type: 'boolean' }, ago }) },
      (request, reply) => {
        const { value } = request.body;
        const at = before(request.body.ago);
        const thingId = meaning(request, request.params.thingId);
        const result = transaction(db, () =>
          setSeen(db, acting(request).household, { thingId, value, at, now: now() }),
        );
        if (result === 'not_found') return answer(request, reply, false);
        if (result) return reply.code(400).send({ error: result } satisfies ApiError);
        return answer(request, reply, true);
      },
    );
  }
}
