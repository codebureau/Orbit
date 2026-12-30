import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { ApiError, Invitation } from '../../shared/src/api.ts';
import { sameName } from '../../shared/src/names.ts';
import { acting, body, text, USE } from './auth.ts';
import { hashCode, newCode } from './codes.ts';
import { type Db, transaction } from './db.ts';
import { signOut } from './devices.ts';
import { everythingOf } from './itemsOf.ts';
import { setSeen } from './justMe.ts';
import { noteLeaving } from './leavers.ts';
import { peopleOf } from './peopleOf.ts';

/** Long enough to send to someone who isn't here. */
export const INVITATION_HOURS = 24;

function canInvite(db: Db, householdId: string, personId: string): boolean {
  const row = db
    .prepare('SELECT can_invite FROM household_person WHERE household_id = ? AND person_id = ?')
    .get(householdId, personId);
  return row?.can_invite === 1;
}

/** Whether anyone else could still invite people, so a Household is never left without. */
function someoneElseCan(db: Db, householdId: string, personId: string): boolean {
  const other = db.prepare(
    'SELECT 1 FROM household_person WHERE household_id = ? AND person_id <> ? AND can_invite = 1',
  );
  return other.get(householdId, personId) !== undefined;
}

/** Why something couldn't be shared by someone leaving, so they haven't left. */
class NotShared extends Error {
  readonly thingId: string;
  constructor(why: string, thingId: string) {
    super(why);
    this.thingId = thingId;
  }
}

/** Someone who may no longer invite people can't have an invitation still waiting. */
function cancelInvitationsBy(db: Db, householdId: string, personId: string): void {
  db.prepare('DELETE FROM invitation WHERE household_id = ? AND made_by = ?').run(
    householdId,
    personId,
  );
}

/**
 * What they recorded stays, with their name, and what only they saw is kept, unseen, for a while. Their devices are signed out unless they have another
 * Household.
 */
function leave(db: Db, householdId: string, personId: string, now: Date): void {
  noteLeaving(db, householdId, personId, now);
  cancelInvitationsBy(db, householdId, personId);
  db.prepare('DELETE FROM invitation WHERE household_id = ? AND person_id = ?').run(
    householdId,
    personId,
  );
  db.prepare(
    `DELETE FROM reminder_device WHERE reminder_id IN
       (SELECT id FROM reminder WHERE household_id = ? AND person_id = ?)`,
  ).run(householdId, personId);
  db.prepare('DELETE FROM watched WHERE household_id = ? AND person_id = ?').run(
    householdId,
    personId,
  );
  db.prepare('DELETE FROM topic_shared WHERE household_id = ? AND person_id = ?').run(
    householdId,
    personId,
  );
  db.prepare(
    `DELETE FROM shared_with WHERE person_id = ?1 AND (
       item_id IN (SELECT id FROM item WHERE household_id = ?2)
       OR routine_id IN (SELECT id FROM routine WHERE household_id = ?2))`,
  ).run(personId, householdId);
  db.prepare('UPDATE routine SET assigned = NULL WHERE household_id = ? AND assigned = ?').run(
    householdId,
    personId,
  );
  db.prepare(
    `UPDATE routine_turn SET assigned = NULL WHERE assigned = ?
       AND routine_id IN (SELECT id FROM routine WHERE household_id = ?)`,
  ).run(personId, householdId);
  db.prepare(
    `UPDATE item_answer SET value = NULL WHERE question IN ('assigned', 'assignedOnce') AND value = ?
       AND item_id IN (SELECT id FROM item WHERE household_id = ?)`,
  ).run(personId, householdId);
  db.prepare('DELETE FROM household_person WHERE household_id = ? AND person_id = ?').run(
    householdId,
    personId,
  );
  if (db.prepare('SELECT 1 FROM household_person WHERE person_id = ?').get(personId)) return;
  db.prepare('DELETE FROM device_code WHERE person_id = ?').run(personId);
  for (const { id } of db.prepare('SELECT id FROM device WHERE person_id = ?').all(personId)) {
    signOut(db, String(id));
  }
}

/** Who is in a Household, what each can do, inviting someone, and leaving (ADR-0010). */
export function registerJoining(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  const base = '/api/households/:householdId';
  const refusal = (error: string): ApiError => ({ error });

  app.get(`${base}/people`, async (request) => peopleOf(db, acting(request).household, now()));

  app.post<{ Body: { name: string; canChange?: boolean; seesAll?: boolean } }>(
    `${base}/invitations`,
    {
      config: USE,
      schema: {
        body: {
          ...body({ name: text(60) }).body,
          properties: {
            name: text(60),
            canChange: { type: 'boolean' },
            seesAll: { type: 'boolean' },
          },
        },
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      if (!canInvite(db, household.id, person.id)) {
        return reply.code(403).send(refusal('not_allowed'));
      }
      const name = request.body.name.trim();
      const { people, invited } = peopleOf(db, household, now());
      const here = people.find((one) => sameName(one.name, name));
      // Their phone never heard that it had joined, so they start again.
      const again = here && !here.opened && here.id !== person.id;
      if (here && !again) {
        return reply.code(409).send(refusal('person_here'));
      }
      const earlier = invited.filter((one) => sameName(one.name, name));
      // A new code for the same Person says nothing about what they can do.
      const may = request.body.canChange ?? (here ?? earlier[0])?.canChange ?? true;
      const all = request.body.seesAll ?? (here ?? earlier[0])?.seesAll ?? true;
      const [id, code] = [randomUUID(), newCode()];
      const expiresAt = new Date(now().getTime() + INVITATION_HOURS * 3_600_000).toISOString();
      transaction(db, () => {
        if (again) leave(db, household.id, here.id, now());
        db.prepare('DELETE FROM invitation WHERE expires_at <= ?').run(now().toISOString());
        // Asking again for the same Person replaces the code they were given.
        for (const one of earlier) {
          db.prepare('DELETE FROM invitation WHERE id = ?').run(one.id);
        }
        db.prepare(
          `INSERT INTO invitation (id, household_id, name, code_hash, expires_at, made_by, device_id, can_change, sees_all)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          household.id,
          name,
          hashCode(code),
          expiresAt,
          person.id,
          request.deviceId,
          Number(may),
          Number(all),
        );
      });
      return reply.send({ id, name, code, expiresAt } satisfies Invitation);
    },
  );

  app.delete<{ Params: { invitationId: string } }>(
    `${base}/invitations/:invitationId`,
    { config: USE },
    (request, reply) => {
      const { person, household } = acting(request);
      if (!canInvite(db, household.id, person.id)) {
        return reply.code(403).send(refusal('not_allowed'));
      }
      // One that has been used is a Person now, and is removed as one.
      db.prepare(
        'DELETE FROM invitation WHERE id = ? AND household_id = ? AND person_id IS NULL',
      ).run(request.params.invitationId, household.id);
      return reply.send(peopleOf(db, household, now()));
    },
  );

  app.put<{ Params: { personId: string }; Body: { value: boolean } }>(
    `${base}/people/:personId/can-invite`,
    { config: USE, schema: body({ value: { type: 'boolean' } }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const { personId } = request.params;
      const { value } = request.body;
      if (!canInvite(db, household.id, person.id)) {
        return reply.code(403).send(refusal('not_allowed'));
      }
      if (!value && !someoneElseCan(db, household.id, personId)) {
        return reply.code(409).send(refusal('last_inviter'));
      }
      transaction(db, () => {
        // Someone who can invite people sees everything, so there is always someone who does.
        db.prepare(
          `UPDATE household_person SET can_invite = ?1, sees_all = max(sees_all, ?1)
           WHERE household_id = ?2 AND person_id = ?3`,
        ).run(value ? 1 : 0, household.id, personId);
        if (!value) cancelInvitationsBy(db, household.id, personId);
      });
      return reply.send(peopleOf(db, household, now()));
    },
  );

  /** Whether they can change things, or only use them. */
  app.put<{ Params: { personId: string }; Body: { value: boolean } }>(
    `${base}/people/:personId/can-change`,
    { config: USE, schema: body({ value: { type: 'boolean' } }) },
    (request, reply) => {
      const { person, household } = acting(request);
      if (!canInvite(db, household.id, person.id)) {
        return reply.code(403).send(refusal('not_allowed'));
      }
      db.prepare(
        'UPDATE household_person SET can_change = ? WHERE household_id = ? AND person_id = ?',
      ).run(Number(request.body.value), household.id, request.params.personId);
      return reply.send(peopleOf(db, household, now()));
    },
  );

  /** Whether they see everything, or only what is Shared with them. */
  app.put<{ Params: { personId: string }; Body: { value: boolean } }>(
    `${base}/people/:personId/sees-all`,
    { config: USE, schema: body({ value: { type: 'boolean' } }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const { personId } = request.params;
      const { value } = request.body;
      if (!canInvite(db, household.id, person.id)) {
        return reply.code(403).send(refusal('not_allowed'));
      }
      if (!value && canInvite(db, household.id, personId)) {
        return reply.code(409).send(refusal('inviter_sees_all'));
      }
      db.prepare(
        'UPDATE household_person SET sees_all = ? WHERE household_id = ? AND person_id = ?',
      ).run(Number(value), household.id, personId);
      return reply.send(peopleOf(db, household, now()));
    },
  );

  // What whoever asks is told of other people's jobs, of what is given to them, and of what is dealt with.
  for (const what of ['others', 'given', 'dealt'] as const) {
    app.put<{ Body: { value: boolean } }>(
      `${base}/hears-${what}`,
      { config: USE, schema: body({ value: { type: 'boolean' } }) },
      (request, reply) => {
        const { person, household } = acting(request);
        const { value } = request.body;
        db.prepare(
          `UPDATE household_person SET hears_${what} = ? WHERE household_id = ? AND person_id = ?`,
        ).run(Number(value), household.id, person.id);
        return reply.send({ value });
      },
    );
  }

  /**
   * Leaving, or being removed by someone who can invite people. Doing it twice is the same as once. Someone
   * who leaves can first share what they marked Just me. It is all done, or none of it.
   */
  app.delete<{ Params: { personId: string }; Body: { share?: string[] } | null }>(
    `${base}/people/:personId`,
    {
      config: USE,
      schema: {
        body: {
          type: ['object', 'null'],
          properties: { share: { type: 'array', maxItems: 500, items: text(80) } },
        },
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const { personId } = request.params;
      const self = personId === person.id;
      if (!self && !canInvite(db, household.id, person.id)) {
        return reply.code(403).send(refusal('not_allowed'));
      }
      if (!someoneElseCan(db, household.id, personId)) {
        return reply.code(409).send(refusal('last_inviter'));
      }
      const share = (self && request.body?.share) || [];
      try {
        transaction(db, () => {
          for (const thingId of share) {
            const wrong = setSeen(db, household, { thingId, value: false, at: now(), now: now() });
            if (wrong) throw new NotShared(wrong, thingId);
          }
          leave(db, household.id, personId, now());
        });
      } catch (error) {
        if (!(error instanceof NotShared)) throw error;
        if (error.message === 'not_found') return reply.code(404).send(refusal('not_found'));
        const { items, routines } = everythingOf(db, household, now());
        const thing = [...items, ...routines].find(({ id }) => id === error.thingId);
        return reply.code(400).send({ error: error.message, name: thing?.name } satisfies ApiError);
      }
      if (self) return reply.code(204).send();
      return reply.send(peopleOf(db, household, now()));
    },
  );
}
