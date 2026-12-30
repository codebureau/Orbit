import type { FastifyInstance } from 'fastify';
import type { ApiError, Household } from '../../shared/src/api.ts';
import { canBeJustMe } from '../../shared/src/assigned.ts';
import { sameName } from '../../shared/src/names.ts';
import { linked } from '../../shared/src/pairs.ts';
import { acting, body } from './auth.ts';
import { ago, changesTo, orJustAfter } from './changes.ts';
import { type Db, transaction } from './db.ts';
import { FINISHED } from './finished.ts';
import { everythingOf } from './itemsOf.ts';

/** Who can see something: everyone, or only whoever says so (ADR-0010). */
export function registerJustMe(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  const base = '/api/households/:householdId';
  const { answer, before, meaning } = changesTo(db, now);

  /** Whether everyone would then see two of one name. */
  const twoOf = (table: 'item' | 'routine', { id: householdId }: Household, name: string) =>
    db
      .prepare(
        `SELECT name FROM ${table} WHERE household_id = ? AND only_for IS NULL AND removed_at IS NULL
           ${table === 'item' ? `AND NOT ${FINISHED}` : ''}`,
      )
      .all(householdId)
      .some((other) => sameName(String(other.name), name));

  for (const what of ['item', 'routine'] as const) {
    app.put<{ Params: { thingId: string }; Body: { value: boolean; ago: number } }>(
      `${base}/${what}s/:thingId/just-me`,
      { schema: body({ value: { type: 'boolean' }, ago }) },
      (request, reply) => {
        const { person, household } = acting(request);
        const { value } = request.body;
        const at = before(request.body.ago);
        const thingId = meaning(request, request.params.thingId);
        const result = transaction(db, () => {
          const all = everythingOf(db, household, now());
          const thing = [...all.items, ...all.routines].find(({ id }) => id === thingId);
          if (!thing) return 'not_found';
          const those = linked(thing, all).filter((one) => Boolean(one.justMe) !== value);
          if (value && !canBeJustMe(thing, all, person.id)) return 'others_too';
          const clash = those.some((one) =>
            twoOf('parts' in one ? 'routine' : 'item', household, one.name),
          );
          if (!value && clash) return 'name_used';
          for (const one of those) {
            db.prepare(
              `UPDATE ${'parts' in one ? 'routine' : 'item'} SET only_for = ?, only_for_set_by = ?,
                 only_for_set_at = max(coalesce(only_for_set_at, ''), ?)
               WHERE id = ? AND (only_for_set_at IS NULL OR only_for_set_at <= ?)`,
            ).run(value ? person.id : null, person.id, at.toISOString(), one.id, orJustAfter(at));
          }
          return undefined;
        });
        if (result === 'not_found') return answer(request, reply, false);
        if (result) return reply.code(400).send({ error: result } satisfies ApiError);
        return answer(request, reply, true);
      },
    );
  }
}
