import type { FastifyInstance } from 'fastify';
import type { ApiError } from '../../shared/src/api.ts';
import { canBeJustMe } from '../../shared/src/assigned.ts';
import { sameName } from '../../shared/src/names.ts';
import { linked } from '../../shared/src/pairs.ts';
import { acting, body, type Seen } from './auth.ts';
import { ago, changesTo, orJustAfter } from './changes.ts';
import { type Db, transaction } from './db.ts';
import { FINISHED } from './finished.ts';
import { everythingOf } from './itemsOf.ts';

/** Whether the same people would then see two of one name: everyone, or only this Person. */
const twoOf = (
  db: Db,
  table: 'item' | 'routine',
  { id: householdId }: Seen,
  { id, name }: { id: string; name: string },
  onlyFor: string | null,
) =>
  db
    .prepare(
      `SELECT name FROM ${table} WHERE household_id = ? AND id <> ? AND only_for IS ?
         AND removed_at IS NULL ${table === 'item' ? `AND NOT ${FINISHED}` : ''}`,
    )
    .all(householdId, id, onlyFor)
    .some((other) => sameName(String(other.name), name));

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
  const those = linked(thing, all).map((one) => ({
    ...one,
    table: 'parts' in one ? ('routine' as const) : ('item' as const),
  }));
  // All of it or none, so what is one need is never seen by some people in part.
  const late = those.some(({ table, id }) => {
    const row = db.prepare(`SELECT only_for_set_at AS at FROM ${table} WHERE id = ?`).get(id);
    return String(row?.at ?? '') > orJustAfter(at);
  });
  if (late) return undefined;
  if (value && !canBeJustMe(thing, all, viewer)) return 'others_too';
  const onlyFor = value ? viewer : null;
  const changing = those.filter((one) => Boolean(one.justMe) !== value);
  if (changing.some((one) => twoOf(db, one.table, household, one, onlyFor))) return 'name_used';
  for (const { table, id } of changing) {
    db.prepare(
      `UPDATE ${table} SET only_for = ?, only_for_set_by = ?,
         only_for_set_at = max(coalesce(only_for_set_at, ''), ?) WHERE id = ?`,
    ).run(onlyFor, viewer, at.toISOString(), id);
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
      { config: { shares: true }, schema: body({ value: { type: 'boolean' }, ago }) },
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
