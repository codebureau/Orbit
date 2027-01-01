import type { FastifyInstance, FastifyRequest } from 'fastify';
import { checkAssigned } from '../../shared/src/answers.ts';
import type { ApiError, Household } from '../../shared/src/api.ts';
import { ANYONE } from '../../shared/src/assigned.ts';
import { changesFrom, MOST_PORTION_HALVES } from '../../shared/src/counting.ts';
import { daysFrom, isDate, todayIn } from '../../shared/src/dates.ts';
import { checkEmoji } from '../../shared/src/emoji.ts';
import { cleanName, sameName } from '../../shared/src/names.ts';
import { checkNote } from '../../shared/src/notes.ts';
import { named } from '../../shared/src/pairs.ts';
import { FURTHEST_MOVE_DAYS, isPattern, isTime } from '../../shared/src/routines.ts';
import { checkTopic } from '../../shared/src/topics.ts';
import { acting, adding, address, body, text, USE } from './auth.ts';
import { ago, changesTo, id, orJustAfter } from './changes.ts';
import { type Db, transaction } from './db.ts';
import { backToTwo } from './finished.ts';
import { settleDone } from './fixes.ts';
import { isHere } from './itemsOf.ts';
import { routinesOf } from './routinesOf.ts';
import { partIfSeenApart } from './seen.ts';
import { removeItem } from './setup.ts';

const OWN = 'id = ? AND household_id = ?';
export const PART_NAME_LENGTH = 40;
const name = { type: 'string', nullable: true, maxLength: PART_NAME_LENGTH };

/** Setting up Routines, and saying one has been done. */
export function registerRoutines(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  const base = '/api/households/:householdId';
  const { answer, before, meaning, sameAs } = changesTo(db, now);
  const wrong = { error: 'not_an_answer' } satisfies ApiError;

  /** The Routine's id, if it is this Household's and still kept track of. */
  const current = (request: FastifyRequest<{ Params: { routineId: string } }>) => {
    const own = [meaning(request, request.params.routineId), acting(request).household.id];
    const row = db
      .prepare(`SELECT id FROM routine WHERE ${OWN} AND removed_at IS NULL`)
      .get(...own);
    return row && String(row.id);
  };

  /**
   * A name already in use means that Routine. An Item that turned out to be one goes in the same step, so
   * that it is never lost with nothing in its place.
   */
  app.post<{
    Body: { id: string; name: string; justMe?: boolean; insteadOf?: string; ago: number };
  }>(
    `${base}/routines`,
    {
      config: { makes: { id: 'routine' } },
      schema: adding({ id, name: text(60), ago }, { insteadOf: id }),
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const given = request.body.id;
      const called = cleanName(request.body.name);
      if (!called) return reply.code(400).send({ error: 'no_name' } satisfies ApiError);
      const at = before(request.body.ago);
      const found = transaction(db, () => {
        // A repeat of an earlier request, perhaps after it was removed, must not add it again.
        const seen = db.prepare(`SELECT 1 FROM routine WHERE ${OWN}`).get(given, household.id);
        if (seen || meaning(request, given) !== given) return true;
        const { insteadOf } = request.body;
        if (insteadOf) {
          removeItem(db, [meaning(request, insteadOf), household.id], person.id, at);
        }
        const known = named(routinesOf(db, household, now()), called, request.body.justMe);
        if (known) {
          sameAs(given, household, known.id);
          return true;
        }
        const added =
          db
            .prepare(
              `INSERT INTO routine (id, household_id, name, created_at, created_by, only_for)
               VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
            )
            .run(
              given,
              household.id,
              called,
              at.toISOString(),
              person.id,
              request.body.justMe ? person.id : null,
            ).changes > 0;
        if (added && insteadOf && !request.body.justMe) {
          // It is the same thing, so whoever it was Shared with, or added it, still sees it.
          const old = meaning(request, insteadOf);
          db.prepare(
            `INSERT INTO shared_with (routine_id, person_id, value, set_at, set_by)
             SELECT ?, person_id, value, set_at, set_by FROM shared_with WHERE item_id = ?`,
          ).run(given, old);
          db.prepare(
            `INSERT INTO shared_with (routine_id, person_id, value, set_at, set_by)
             SELECT ?1, created_by, 1, ?3, ?4 FROM item
               JOIN household_person ON household_person.household_id = item.household_id
                 AND person_id = created_by
               WHERE item.id = ?2 AND only_for IS NULL AND created_by <> ?4
             ON CONFLICT DO UPDATE SET value = 1`,
          ).run(given, old, at.toISOString(), person.id);
        }
        return added;
      });
      return answer(request, reply, found);
    },
  );

  /** Ends the part as it was, unless something newer has been said about it. */
  function end(
    what: 'part' | 'portion',
    routineId: string,
    partId: string,
    at: Date,
    today: string,
    personId: string,
  ) {
    db.prepare(
      `UPDATE routine_${what} SET until_on = ?, ended_at = ?, ended_by = ?
       WHERE routine_id = ? AND ${what}_id = ? AND until_on IS NULL AND set_at <= ?`,
    ).run(today, at.toISOString(), personId, routineId, partId, orJustAfter(at));
  }

  /** The day a change to a Portion counts from. */
  function portionsFrom(routineId: string, at: Date, { timeZone }: Household): string {
    const done = db
      .prepare(
        `SELECT on_date FROM routine_done
         WHERE routine_id = ? AND undone_at IS NULL AND done_at <= ?`,
      )
      .all(routineId, orJustAfter(at))
      .map(({ on_date }) => String(on_date));
    return changesFrom(done, todayIn(timeZone, at));
  }

  /**
   * Which one is meant. A new one with the name of another, or no name when that has none either, is
   * the same one, set up on two phones at once.
   */
  function the(
    what: 'part' | 'portion',
    request: FastifyRequest,
    routineId: string,
    given: string,
    called: string | null,
  ): string {
    const known = meaning(request, given);
    const rows = db
      .prepare(`SELECT ${what}_id AS id, name, until_on FROM routine_${what} WHERE routine_id = ?`)
      .all(routineId);
    if (rows.some((row) => row.id === known)) return known;
    const same = rows.find(
      (row) =>
        row.until_on === null &&
        (called === null ? row.name === null : row.name && sameName(String(row.name), called)),
    );
    if (!same) return known;
    sameAs(given, acting(request).household, String(same.id));
    return String(same.id);
  }

  /** A late change never replaces a newer one, nor brings back what was removed since. */
  function tooLate(
    what: 'part' | 'portion',
    version: string,
    routineId: string,
    partId: string,
    at: Date,
  ): boolean {
    const row = db
      .prepare(
        `SELECT 1 FROM routine_${what} WHERE version = ?
           OR (routine_id = ? AND ${what}_id = ? AND max(set_at, coalesce(ended_at, '')) > ?)`,
      )
      .get(version, routineId, partId, orJustAfter(at));
    return row !== undefined;
  }

  app.put<{
    Params: { routineId: string; partId: string };
    Body: {
      version: string;
      name: string | null;
      every: number;
      unit: string;
      startsOn: string;
      ago: number;
    };
  }>(
    `${base}/routines/:routineId/parts/:partId`,
    {
      config: { makes: { partId: 'part', version: 'partVersion' } },
      schema: {
        ...address({ partId: id }),
        ...body({
          version: id,
          name,
          every: { type: 'integer' },
          unit: { type: 'string' },
          startsOn: { type: 'string' },
          ago,
        }),
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const { version, every, unit, startsOn } = request.body;
      const called = request.body.name === null ? null : cleanName(request.body.name);
      if (!isPattern(every, unit) || !isDate(startsOn) || called === '') {
        return reply.code(400).send(wrong);
      }
      const routineId = current(request);
      if (!routineId) return answer(request, reply, false);
      const at = before(request.body.ago);
      transaction(db, () => {
        const partId = the('part', request, routineId, request.params.partId, called);
        if (tooLate('part', version, routineId, partId, at)) return;
        end('part', routineId, partId, at, todayIn(household.timeZone, at), person.id);
        db.prepare(
          `INSERT INTO routine_part (version, routine_id, part_id, name, every, unit, starts_on, set_at, set_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          version,
          routineId,
          partId,
          called,
          every,
          unit,
          startsOn,
          at.toISOString(),
          person.id,
        );
      });
      return answer(request, reply, true);
    },
  );

  app.delete<{ Params: { routineId: string; partId: string }; Body: { ago: number } }>(
    `${base}/routines/:routineId/parts/:partId`,
    { schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const routineId = current(request);
      const at = before(request.body.ago);
      if (routineId) {
        end(
          'part',
          routineId,
          meaning(request, request.params.partId),
          at,
          todayIn(household.timeZone, at),
          person.id,
        );
      }
      return answer(request, reply, routineId !== undefined);
    },
  );

  /** What one recipient uses each time, from the day it was said. */
  app.put<{
    Params: { routineId: string; portionId: string };
    Body: { version: string; name: string | null; itemId: string; halves: number; ago: number };
  }>(
    `${base}/routines/:routineId/portions/:portionId`,
    {
      config: { makes: { portionId: 'portion', version: 'portionVersion' } },
      schema: {
        ...address({ portionId: id }),
        ...body({
          version: id,
          name,
          itemId: id,
          halves: { type: 'integer', minimum: 1, maximum: MOST_PORTION_HALVES },
          ago,
        }),
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const { version, halves } = request.body;
      const called = request.body.name === null ? null : cleanName(request.body.name);
      if (called === '') return reply.code(400).send(wrong);
      const routineId = current(request);
      const item = db
        .prepare(`SELECT id, only_for FROM item WHERE ${OWN} AND removed_at IS NULL`)
        .get(meaning(request, request.body.itemId), household.id);
      if (!routineId || !item) return answer(request, reply, false);
      const routine = db.prepare('SELECT only_for FROM routine WHERE id = ?').get(routineId);
      // They are seen together, so joining them would hide one from people or show them the other.
      if (routine?.only_for !== item.only_for) {
        return reply.code(400).send({ error: 'seen_apart' } satisfies ApiError);
      }
      const at = before(request.body.ago);
      const today = portionsFrom(routineId, at, household);
      transaction(db, () => {
        const portionId = the('portion', request, routineId, request.params.portionId, called);
        if (tooLate('portion', version, routineId, portionId, at)) return;
        end('portion', routineId, portionId, at, today, person.id);
        db.prepare(
          `INSERT INTO routine_portion
             (version, routine_id, portion_id, name, item_id, halves, from_on, set_at, set_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          version,
          routineId,
          portionId,
          called,
          String(item.id),
          halves,
          today,
          at.toISOString(),
          person.id,
        );
      });
      return answer(request, reply, true);
    },
  );

  app.delete<{ Params: { routineId: string; portionId: string }; Body: { ago: number } }>(
    `${base}/routines/:routineId/portions/:portionId`,
    { schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const routineId = current(request);
      const at = before(request.body.ago);
      if (routineId) {
        const today = portionsFrom(routineId, at, household);
        const portionId = meaning(request, request.params.portionId);
        end('portion', routineId, portionId, at, today, person.id);
      }
      return answer(request, reply, routineId !== undefined);
    },
  );

  /** `at` null is in the Daily summary. */
  app.put<{
    Params: { routineId: string };
    Body: { daysBefore: number; at: string | null; ago: number };
  }>(
    `${base}/routines/:routineId/reminder`,
    {
      schema: body({
        daysBefore: { type: 'integer', minimum: 0, maximum: 1 },
        at: { type: 'string', nullable: true },
        ago,
      }),
    },
    (request, reply) => {
      const { daysBefore, at: time } = request.body;
      if (time !== null && !isTime(time)) return reply.code(400).send(wrong);
      const routineId = current(request);
      const at = before(request.body.ago);
      db.prepare(
        `UPDATE routine SET remind_days_before = ?, remind_at = ?, remind_set_by = ?,
           remind_set_at = max(coalesce(remind_set_at, ''), ?)
         WHERE id = ? AND (remind_set_at IS NULL OR remind_set_at <= ?)`,
      ).run(
        daysBefore,
        time,
        acting(request).person.id,
        at.toISOString(),
        routineId ?? '',
        orJustAfter(at),
      );
      return answer(request, reply, routineId !== undefined);
    },
  );

  app.put<{ Params: { routineId: string }; Body: { value: string; ago: number } }>(
    `${base}/routines/:routineId/cut-off`,
    { schema: body({ value: { type: 'string' }, ago }) },
    (request, reply) => {
      const { value } = request.body;
      if (value !== 'never' && !isTime(value)) return reply.code(400).send(wrong);
      const routineId = current(request);
      const at = before(request.body.ago);
      db.prepare(
        `UPDATE routine SET cut_off = ?, cut_off_set_by = ?,
           cut_off_set_at = max(coalesce(cut_off_set_at, ''), ?)
         WHERE id = ? AND (cut_off_set_at IS NULL OR cut_off_set_at <= ?)`,
      ).run(value, acting(request).person.id, at.toISOString(), routineId ?? '', orJustAfter(at));
      return answer(request, reply, routineId !== undefined);
    },
  );

  // Each is null to take it away.
  for (const [what, check] of [
    ['note', checkNote],
    ['topic', checkTopic],
    ['emoji', checkEmoji],
    ['assigned', checkAssigned],
  ] as const) {
    app.put<{
      Params: { routineId: string };
      Body: { value: unknown; ifNone?: boolean; ago: number };
    }>(
      `${base}/routines/:routineId/${what}`,
      {
        schema: {
          body: {
            ...body({ value: {}, ago }).body,
            properties: { value: {}, ifNone: { type: 'boolean' }, ago },
          },
        },
      },
      (request, reply) => {
        const value = check(request.body.value);
        if (value === undefined) return reply.code(400).send(wrong);
        const routineId = current(request);
        const at = before(request.body.ago);
        // They left before this was sent, so it changes nothing.
        if (what === 'assigned' && value && !isHere(db, acting(request).household.id, value)) {
          return answer(request, reply, routineId !== undefined);
        }
        db.prepare(
          `UPDATE routine SET ${what} = ?, ${what}_set_by = ?,
             ${what}_set_at = max(coalesce(${what}_set_at, ''), ?)
           WHERE id = ? AND (${what}_set_at IS NULL OR ${what}_set_at <= ?)
             AND (${what} IS NULL OR ? = 0)`,
        ).run(
          value,
          acting(request).person.id,
          at.toISOString(),
          routineId ?? '',
          orJustAfter(at),
          Number(request.body.ifNone ?? false),
        );
        return answer(request, reply, routineId !== undefined);
      },
    );
  }

  /** Whose it is just this once. `on` is the day the pattern says. */
  app.put<{ Params: { routineId: string; on: string }; Body: { value: unknown; ago: number } }>(
    `${base}/routines/:routineId/assigned/:on`,
    { schema: body({ value: {}, ago }) },
    (request, reply) => {
      const { on } = request.params;
      if (!isDate(on)) return reply.code(400).send({ error: 'not_a_date' } satisfies ApiError);
      const given = request.body.value;
      const value = given === ANYONE ? given : checkAssigned(given);
      if (value === undefined) return reply.code(400).send(wrong);
      const { person, household } = acting(request);
      const routineId = current(request);
      // Unless they left before this was sent.
      if (routineId && (!value || isHere(db, household.id, value))) {
        const at = before(request.body.ago);
        db.prepare(
          `INSERT INTO routine_turn (routine_id, on_date, assigned, set_at, set_by)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT DO UPDATE SET assigned = excluded.assigned, set_by = excluded.set_by,
             set_at = max(set_at, excluded.set_at) WHERE set_at <= ?`,
        ).run(routineId, on, value, at.toISOString(), person.id, orJustAfter(at));
      }
      return answer(request, reply, routineId !== undefined);
    },
  );

  /** When everyone is told if one that is Assigned still isn't done, or null for never. */
  app.put<{
    Params: { routineId: string };
    Body: { value: { daysBefore: number; at: string } | null; ago: number };
  }>(
    `${base}/routines/:routineId/tell-all`,
    {
      schema: body({
        value: {
          type: 'object',
          nullable: true,
          required: ['daysBefore', 'at'],
          properties: {
            daysBefore: { type: 'integer', minimum: 0, maximum: 1 },
            at: { type: 'string' },
          },
        },
        ago,
      }),
    },
    (request, reply) => {
      const { value } = request.body;
      if (value && !isTime(value.at)) return reply.code(400).send(wrong);
      const routineId = current(request);
      const at = before(request.body.ago);
      db.prepare(
        `UPDATE routine SET tell_days_before = ?, tell_at = ?, tell_set_by = ?,
           tell_set_at = max(coalesce(tell_set_at, ''), ?)
         WHERE id = ? AND (tell_set_at IS NULL OR tell_set_at <= ?)`,
      ).run(
        value?.daysBefore ?? null,
        value?.at ?? null,
        acting(request).person.id,
        at.toISOString(),
        routineId ?? '',
        orJustAfter(at),
      );
      return answer(request, reply, routineId !== undefined);
    },
  );

  /**
   * Moves or swaps one occurrence. The latest anyone said counts. If it once used something others see, that
   * would change how much of it is left for them too.
   */
  app.put<{
    Params: { routineId: string; on: string };
    Body: { to: string; parts: string[] | null; ago: number };
  }>(
    `${base}/routines/:routineId/once/:on`,
    {
      config: { counts: true },
      schema: body({
        to: { type: 'string' },
        parts: { type: 'array', nullable: true, minItems: 1, maxItems: 20, items: id },
        ago,
      }),
    },
    (request, reply) => {
      const { on } = request.params;
      const { to, parts } = request.body;
      if (!isDate(on) || !isDate(to) || Math.abs(daysFrom(on, to)) > FURTHEST_MOVE_DAYS) {
        return reply.code(400).send({ error: 'not_a_date' } satisfies ApiError);
      }
      const routineId = current(request);
      if (routineId) {
        const at = before(request.body.ago);
        db.prepare(
          `INSERT INTO routine_once (routine_id, on_date, to_date, parts, set_at, set_by)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT DO UPDATE SET to_date = excluded.to_date, parts = excluded.parts,
             set_by = excluded.set_by, set_at = max(set_at, excluded.set_at) WHERE set_at <= ?`,
        ).run(
          routineId,
          on,
          to,
          parts && JSON.stringify(parts.map((part) => meaning(request, part))),
          at.toISOString(),
          acting(request).person.id,
          orJustAfter(at),
        );
      }
      return answer(request, reply, routineId !== undefined);
    },
  );

  /** `on` is the day it was for. Everyone who did it is recorded. */
  app.post<{ Params: { routineId: string }; Body: { id: string; on: string; ago: number } }>(
    `${base}/routines/:routineId/done`,
    {
      config: { ...USE, makes: { id: 'done' } },
      schema: body({ id, on: { type: 'string' }, ago }),
    },
    (request, reply) => {
      const { on } = request.body;
      if (!isDate(on)) return reply.code(400).send({ error: 'not_a_date' } satisfies ApiError);
      const routineId = current(request);
      if (routineId) {
        const at = before(request.body.ago);
        transaction(db, () => {
          const { changes } = db
            .prepare(
              `INSERT INTO routine_done (id, routine_id, on_date, done_at, done_by)
               VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
            )
            .run(request.body.id, routineId, on, at.toISOString(), acting(request).person.id);
          if (changes > 0) settleDone(db, { id: request.body.id, routineId, on, at });
        });
      }
      return answer(request, reply, routineId !== undefined);
    },
  );

  /** Undoes the Person's own. If someone else did it too, it stays done. */
  app.delete<{ Params: { doneId: string }; Body: { ago: number } }>(
    `${base}/routine-done/:doneId`,
    { config: USE, schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const own = db
        .prepare(
          `UPDATE routine_done SET undone_at = coalesce(undone_at, ?)
           WHERE id = ? AND done_by = ?
             AND routine_id IN (SELECT id FROM routine WHERE household_id = ?)`,
        )
        .run(
          before(request.body.ago).toISOString(),
          request.params.doneId,
          person.id,
          household.id,
        );
      return answer(request, reply, own.changes > 0);
    },
  );

  /** Nothing recorded is lost. */
  app.put<{ Params: { routineId: string }; Body: { ago: number } }>(
    `${base}/routines/:routineId/removed`,
    { schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const own = [meaning(request, request.params.routineId), household.id];
      db.prepare(
        `UPDATE routine SET removed_at = ?, removed_by = ? WHERE ${OWN} AND removed_at IS NULL`,
      ).run(before(request.body.ago).toISOString(), person.id, ...own);
      const known = db.prepare(`SELECT 1 FROM routine WHERE ${OWN}`).get(...own);
      return answer(request, reply, known !== undefined);
    },
  );

  /** Undoes the Person's own removal, unless something of that name has been added since. */
  app.delete<{ Params: { routineId: string } }>(
    `${base}/routines/:routineId/removed`,
    (request, reply) => {
      const { person, household } = acting(request);
      const own = [meaning(request, request.params.routineId), household.id];
      const known = transaction(db, () => {
        const row = db.prepare(`SELECT removed_at FROM routine WHERE ${OWN}`).get(...own);
        if (!row) return false;
        if (backToTwo(db, 'routine', { id: String(own[0]) }, household, now())) return true;
        db.prepare(
          `UPDATE routine SET removed_at = NULL, removed_by = NULL WHERE ${OWN} AND removed_by = ?`,
        ).run(...own, person.id);
        partIfSeenApart(db, String(own[0]), todayIn(household.timeZone, now()), now());
        return true;
      });
      return answer(request, reply, known);
    },
  );
}
