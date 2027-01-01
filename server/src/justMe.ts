import type { FastifyInstance } from 'fastify';
import type { ApiError } from '../../shared/src/api.ts';
import { canBeJustMe } from '../../shared/src/assigned.ts';
import { sameThing } from '../../shared/src/emoji.ts';
import { sameName } from '../../shared/src/names.ts';
import { linked } from '../../shared/src/pairs.ts';
import { checkTopic, TOPIC_LENGTH } from '../../shared/src/topics.ts';
import { acting, body, type Seen, text } from './auth.ts';
import { ago, changesTo, orJustAfter } from './changes.ts';
import { type Db, transaction } from './db.ts';
import { FINISHED } from './finished.ts';
import { everythingOf, isHere } from './itemsOf.ts';
import { peopleOf } from './peopleOf.ts';
import { sameSight, seesAll, sightOf } from './sight.ts';

/** Whether the same people would then see two of one name: everyone, or only this Person. */
const twoOf = (
  db: Db,
  table: 'item' | 'routine',
  { id: householdId, viewer }: Seen,
  { id, name }: { id: string; name: string },
  onlyFor: string | null,
  now: Date,
) => {
  const sees = sightOf(db, householdId, viewer, now);
  return db
    .prepare(
      `SELECT id, name FROM ${table} WHERE household_id = ? AND id <> ? AND only_for IS ?
         AND removed_at IS NULL ${table === 'item' ? `AND NOT ${FINISHED}` : ''}`,
    )
    .all(householdId, id, onlyFor)
    .some(
      (other) =>
        sameThing(String(other.name), name) &&
        (onlyFor !== null ||
          (sees(String(other.id)) && sameSight(db, householdId, [id, String(other.id)], now))),
    );
};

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
  if (changing.some((one) => twoOf(db, one.table, household, one, onlyFor, now)))
    return 'name_used';
  for (const { table, id } of changing) {
    db.prepare(
      `UPDATE ${table} SET only_for = ?, only_for_set_by = ?,
         only_for_set_at = max(coalesce(only_for_set_at, ''), ?) WHERE id = ?`,
    ).run(onlyFor, viewer, at.toISOString(), id);
    // Or showing it to everyone again would show it to them too.
    if (value) db.prepare(`DELETE FROM shared_with WHERE ${table}_id = ?`).run(id);
  }
  return undefined;
}

/** Who can see something: everyone, or only whoever says so (ADR-0010). */
export function registerJustMe(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  const { answer, before, meaning } = changesTo(db, now);

  /** Whether everything of a Topic is Shared with someone. Only for those who see all that it would show. */
  app.put<{ Params: { personId: string }; Body: { topic: string; value: boolean } }>(
    '/api/households/:householdId/people/:personId/topics',
    {
      config: { shares: true },
      schema: body({ topic: text(TOPIC_LENGTH), value: { type: 'boolean' } }),
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const { personId } = request.params;
      const topic = checkTopic(request.body.topic);
      if (!seesAll(db, household.id, person.id)) {
        return reply.code(403).send({ error: 'not_allowed' } satisfies ApiError);
      }
      if (!topic || !isHere(db, household.id, personId)) {
        return reply.code(404).send({ error: 'not_found' } satisfies ApiError);
      }
      const own = [household.id, personId, topic] as const;
      const same = db
        .prepare('SELECT topic FROM topic_shared WHERE household_id = ? AND person_id = ?')
        .all(household.id, personId)
        .filter((row) => sameName(String(row.topic), topic));
      for (const row of same) {
        db.prepare(
          'DELETE FROM topic_shared WHERE household_id = ? AND person_id = ? AND topic = ?',
        ).run(household.id, personId, String(row.topic));
      }
      if (request.body.value) {
        db.prepare(
          'INSERT INTO topic_shared (household_id, person_id, topic, set_by) VALUES (?, ?, ?, ?)',
        ).run(...own, person.id);
      }
      return reply.send(peopleOf(db, household, now()));
    },
  );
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

    /** Whether it is Shared with someone who doesn't see everything. What it is linked with goes too. */
    app.put<{
      Params: { thingId: string; personId: string };
      Body: { value: boolean; ago: number };
    }>(
      `/api/households/:householdId/${what}/:thingId/shared/:personId`,
      { config: { shares: true }, schema: body({ value: { type: 'boolean' }, ago }) },
      (request, reply) => {
        const { person, household } = acting(request);
        const { personId } = request.params;
        // Nor could they tell who else sees it.
        if (!seesAll(db, household.id, person.id)) {
          return reply.code(403).send({ error: 'cannot_change' } satisfies ApiError);
        }
        const at = before(request.body.ago);
        const all = everythingOf(db, household, now());
        const thingId = meaning(request, request.params.thingId);
        const thing = [...all.items, ...all.routines].find(({ id }) => id === thingId);
        if (!thing) {
          // Removed, so it can only stop being Shared.
          if (request.body.value) return answer(request, reply, false);
          const { changes } = db
            .prepare(
              `UPDATE shared_with SET value = 0, set_at = max(set_at, ?), set_by = ?
               WHERE coalesce(item_id, routine_id) = ? AND person_id = ? AND set_at <= ?`,
            )
            .run(at.toISOString(), person.id, thingId, personId, orJustAfter(at));
          return answer(request, reply, changes > 0);
        }
        // It became just theirs, or that Person left, before this was sent.
        if (thing.justMe || !isHere(db, household.id, personId))
          return answer(request, reply, true);
        // Marking it Just me, even if since taken back, took back all that was Shared before.
        const those = linked(thing, all).map((one) => ({ id: one.id, isRoutine: 'parts' in one }));
        // What was removed is still linked if it is brought back, so that stops being Shared too. It never starts, as
        // it would show what happened to something nobody can see now.
        const gone = db
          .prepare(
            `WITH those (id) AS (SELECT value FROM json_each(?))
             SELECT routine.id, 1 AS isRoutine FROM routine JOIN routine_portion ON routine_id = routine.id
               WHERE until_on IS NULL AND removed_at IS NOT NULL AND only_for IS NULL
                 AND item_id IN (SELECT id FROM those)
             UNION SELECT item.id, 0 FROM item JOIN routine_portion ON item_id = item.id
               WHERE until_on IS NULL AND removed_at IS NOT NULL AND only_for IS NULL
                 AND routine_id IN (SELECT id FROM those)`,
          )
          .all(JSON.stringify(those.map(({ id }) => id)))
          .map((row) => ({ id: String(row.id), isRoutine: row.isRoutine === 1 }));
        const late = those.some((one) => {
          const table = one.isRoutine ? 'routine' : 'item';
          const row = db
            .prepare(`SELECT only_for_set_at AS at FROM ${table} WHERE id = ?`)
            .get(one.id);
          return String(row?.at ?? '') > orJustAfter(at);
        });
        if (late) return answer(request, reply, true);
        transaction(db, () => {
          for (const one of [...those, ...(request.body.value ? [] : gone)]) {
            db.prepare(
              `INSERT INTO shared_with (item_id, routine_id, person_id, value, set_at, set_by)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT DO UPDATE SET value = excluded.value, set_by = excluded.set_by,
                 set_at = max(set_at, excluded.set_at) WHERE set_at <= ?`,
            ).run(
              one.isRoutine ? null : one.id,
              one.isRoutine ? one.id : null,
              personId,
              Number(request.body.value),
              at.toISOString(),
              person.id,
              orJustAfter(at),
            );
          }
        });
        return answer(request, reply, true);
      },
    );
  }
}
