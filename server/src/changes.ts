import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError, Everything, Item } from '../../shared/src/api.ts';
import { acting, type Seen } from './auth.ts';
import type { Db } from './db.ts';
import { everythingOf, itemsOf } from './itemsOf.ts';
import { isTaken } from './newIds.ts';

// What every Change a phone sends has in common: it can be late, and it can be sent twice.

export const id = { type: 'string', format: 'uuid' };
/** Seconds since it was done. Unlike a time, this is right even if the phone's clock is wrong. */
export const ago = { type: 'integer', minimum: 0, maximum: 366 * 24 * 60 * 60 };
/** The phone gives up after 10 seconds, so nothing arrives much later than that. */
export const SLOWEST_REQUEST_MS = 15_000;

/**
 * The latest time something else can have been done and still count as before `at`. A slow request
 * makes a change look later than it was, so close calls go to whichever arrived last.
 */
export const orJustAfter = (at: Date) => new Date(at.getTime() + SLOWEST_REQUEST_MS).toISOString();

/** For undoing: even if a newer report has been dealt with too, bringing back this one would be wrong. */
export const NOT_REPORTED_SINCE = `NOT EXISTS (SELECT 1 FROM running_low AS newer
  WHERE newer.item_id = running_low.item_id AND newer.id <> running_low.id
    AND newer.undone_at IS NULL AND newer.reported_at > running_low.reported_at)`;

/**
 * When to say something about an Item's Supply happened: `at`, unless a slow request made something
 * done before it look later.
 */
export function afterLast(db: Db, itemId: string, at: Date): string {
  const row = db
    .prepare(
      `SELECT max(at) AS last FROM (
         SELECT said_at AS at FROM supply_check WHERE item_id = ?1 AND undone_at IS NULL
         UNION ALL SELECT arrived_at FROM item_order WHERE item_id = ?1 AND undone_at IS NULL
         UNION ALL SELECT got_at FROM running_low WHERE item_id = ?1 AND undone_at IS NULL
         UNION ALL SELECT reported_at FROM running_low WHERE item_id = ?1 AND undone_at IS NULL
         UNION ALL SELECT some_left_at FROM running_low WHERE item_id = ?1 AND undone_at IS NULL
         UNION ALL SELECT set_at FROM item_answer WHERE item_id = ?1
         UNION ALL SELECT said_at FROM held_up WHERE item_id = ?1 AND undone_at IS NULL
       ) WHERE at BETWEEN ?2 AND ?3`,
    )
    .get(itemId, at.toISOString(), orJustAfter(at));
  return row?.last ? new Date(Date.parse(String(row.last)) + 1).toISOString() : at.toISOString();
}

/** `cannot_change`: it is someone else's. `added_since`: someone else has since said more about it. */
export const refuse = (reply: FastifyReply, error: 'cannot_change' | 'added_since') =>
  reply.code(error === 'cannot_change' ? 403 : 400).send({ error } satisfies ApiError);

export function changesTo(db: Db, now: () => Date) {
  /** A phone still running an app from before Routines understands only a list of Items. */
  const answerFor = (request: FastifyRequest): Item[] | Everything => {
    const { household } = acting(request);
    if (request.headers['orbit-answer'] === 'everything') return everythingOf(db, household, now());
    return itemsOf(db, household, now());
  };

  return {
    answerFor,
    before: (seconds: number) => new Date(now().getTime() - seconds * 1000),

    /** Ids come from the phone, so a request sent twice changes nothing the second time. */
    answer(request: FastifyRequest, reply: FastifyReply, found: boolean) {
      if (!found) return reply.code(404).send({ error: 'not_found' } satisfies ApiError);
      return reply.send(answerFor(request));
    },

    /** What an id from a phone refers to, if someone else had already done the same thing. */
    meaning(request: FastifyRequest, given: string): string {
      const row = db
        .prepare('SELECT real_id FROM same_as WHERE id = ? AND household_id = ?')
        .get(given, acting(request).household.id);
      return row ? String(row.real_id) : given;
    },

    /** Never for an id that is something itself, as that could then no longer be reached. */
    sameAs: (given: string, household: Seen, real: string) =>
      !isTaken(db, given) &&
      db
        .prepare(
          `INSERT INTO same_as (id, household_id, real_id, said_by) VALUES (?, ?, ?, ?)
           ON CONFLICT DO NOTHING`,
        )
        .run(given, household.id, real, household.viewer),

    /** Takes back something of theirs that someone else had also done. False if `given` was never that. */
    withdraw: (given: string, household: Seen): boolean =>
      db
        .prepare(`UPDATE same_as SET withdrawn = 1 WHERE id = ? AND household_id = ?
             AND (said_by IS NULL OR said_by = ?)`)
        .run(given, household.id, household.viewer).changes > 0,
  };
}
