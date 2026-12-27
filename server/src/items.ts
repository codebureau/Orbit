import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError, Household, Item, Person } from '../../shared/src/api.ts';
import { todayIn } from '../../shared/src/dates.ts';
import { cleanName, sameName } from '../../shared/src/names.ts';
import { FIRST_LASTS_DAYS } from '../../shared/src/runningLow.ts';
import { acting, body, text } from './auth.ts';
import { type Db, transaction } from './db.ts';

export function itemsOf(db: Db, householdId: string): Item[] {
  return db
    .prepare(
      `SELECT item.id, item.name, item.lead_days,
         low.id AS low_id, low.noticed_on, low.lasts_days,
         (SELECT lasts_days FROM running_low
          WHERE item_id = item.id AND undone_at IS NULL
          ORDER BY reported_at DESC, rowid DESC LIMIT 1) AS usual_days
       FROM item
       LEFT JOIN running_low AS low
         ON low.item_id = item.id AND low.got_at IS NULL AND low.undone_at IS NULL
       WHERE item.household_id = ? AND item.removed_at IS NULL
       ORDER BY item.name COLLATE NOCASE, item.id`,
    )
    .all(householdId)
    .map((row) => ({
      id: String(row.id),
      name: String(row.name),
      leadDays: row.lead_days === null ? null : Number(row.lead_days),
      usualDays: Number(row.usual_days ?? FIRST_LASTS_DAYS),
      low:
        row.low_id === null
          ? null
          : {
              id: String(row.low_id),
              noticedOn: String(row.noticed_on),
              lastsDays: Number(row.lasts_days),
            },
    }));
}

const id = { type: 'string', format: 'uuid' };
/** Seconds since it was done. Unlike a time, this is right even if the phone's clock is wrong. */
const ago = { type: 'integer', minimum: 0, maximum: 366 * 24 * 60 * 60 };
/** The phone gives up after 10 seconds, so nothing arrives much later than that. */
const SLOWEST_REQUEST_MS = 15_000;
const days = (minimum: number) => ({ type: 'integer', minimum, maximum: 365 });

// Every statement below names the Household, so an id from someone else's never matches.
const OWN_ITEM = 'id = ? AND household_id = ? AND removed_at IS NULL';
const OWN_LOW = 'id = ? AND item_id IN (SELECT id FROM item WHERE household_id = ?)';

/** Items, and reporting them Running low. Every change answers with the Household's current Items. */
export function registerItems(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  const base = '/api/households/:householdId';

  /** Ids come from the phone, so a request sent twice changes nothing the second time. */
  function answer(request: FastifyRequest, reply: FastifyReply, found: boolean) {
    if (!found) return reply.code(404).send({ error: 'not_found' } satisfies ApiError);
    return reply.send(itemsOf(db, acting(request).household.id));
  }

  app.get(`${base}/items`, async (request) => itemsOf(db, acting(request).household.id));

  const before = (seconds: number) => new Date(now().getTime() - seconds * 1000);
  /**
   * The latest time something else can have been done and still count as before `at`. A slow request
   * makes a change look later than it was, so close calls go to whichever arrived last.
   */
  const orJustAfter = (at: Date) => new Date(at.getTime() + SLOWEST_REQUEST_MS).toISOString();

  const meaning = (request: FastifyRequest, given: string): string => {
    const row = db
      .prepare('SELECT real_id FROM same_as WHERE id = ? AND household_id = ?')
      .get(given, acting(request).household.id);
    return row ? String(row.real_id) : given;
  };
  const sameAs = (given: string, household: Household, real: string) =>
    given !== real &&
    db
      .prepare(
        'INSERT INTO same_as (id, household_id, real_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      )
      .run(given, household.id, real);

  /**
   * Reports an Item Running low, unless it already is, or this report has been seen before, or it was
   * noticed before someone last got it: a report sent late must not bring back something dealt with.
   */
  function report(
    who: { person: Person; household: Household },
    lowId: string,
    itemId: string,
    addedItem: boolean,
    at: Date,
  ): boolean {
    const item = itemsOf(db, who.household.id).find((i) => i.id === itemId);
    if (!item) return false;
    const other = db
      .prepare(
        `SELECT id FROM running_low WHERE item_id = ? AND id <> ? AND undone_at IS NULL
           AND (got_at IS NULL OR got_at > ?)
         ORDER BY got_at IS NULL DESC, got_at DESC LIMIT 1`,
      )
      .get(item.id, lowId, orJustAfter(at));
    const seen = db
      .prepare('SELECT 1 FROM running_low WHERE id = ?1 UNION SELECT 1 FROM same_as WHERE id = ?1')
      .get(lowId);
    // Sent again because the answer was lost. Whatever has happened since still stands.
    if (seen) return true;
    if (other) {
      sameAs(lowId, who.household, String(other.id));
      return true;
    }
    db.prepare(
      `INSERT INTO running_low (id, item_id, noticed_on, lasts_days, lasts_set_by,
         reported_at, reported_by, added_item)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    ).run(
      lowId,
      item.id,
      todayIn(who.household.timeZone, at),
      item.usualDays,
      who.person.id,
      at.toISOString(),
      who.person.id,
      addedItem ? 1 : 0,
    );
    return true;
  }

  /** Adds an Item and reports it Running low together. A name already in use means that Item. */
  app.post<{ Body: { id: string; name: string; lowId: string; ago: number } }>(
    `${base}/items`,
    { schema: body({ id, name: text(60), lowId: id, ago }) },
    (request, reply) => {
      const who = acting(request);
      const name = cleanName(request.body.name);
      if (!name) return reply.code(400).send({ error: 'no_name' } satisfies ApiError);
      const at = before(request.body.ago);
      const found = transaction(db, () => {
        // A repeat of an earlier request, perhaps after it was undone, must not add it again.
        const seen = db.prepare(`SELECT 1 FROM running_low WHERE ${OWN_LOW}`);
        const { lowId } = request.body;
        if (seen.get(lowId, who.household.id) || meaning(request, lowId) !== lowId) return true;
        const known = itemsOf(db, who.household.id).find((item) => sameName(item.name, name));
        if (known) sameAs(request.body.id, who.household, known.id);
        if (known) return report(who, request.body.lowId, known.id, false, at);
        const added = db
          .prepare(
            `INSERT INTO item (id, household_id, name, created_at, created_by)
             VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
          )
          .run(request.body.id, who.household.id, name, at.toISOString(), who.person.id);
        return added.changes > 0 && report(who, request.body.lowId, request.body.id, true, at);
      });
      return answer(request, reply, found);
    },
  );

  app.put<{ Params: { itemId: string }; Body: { days: number; ago: number } }>(
    `${base}/items/:itemId/lead-time`,
    { schema: body({ days: days(0), ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const at = before(request.body.ago);
      const own = [meaning(request, request.params.itemId), household.id];
      db.prepare(
        `UPDATE item SET lead_days = ?, lead_set_by = ?,
           lead_set_at = max(coalesce(lead_set_at, ''), ?)
         WHERE ${OWN_ITEM} AND (lead_set_at IS NULL OR lead_set_at <= ?)`,
      ).run(request.body.days, person.id, at.toISOString(), ...own, orJustAfter(at));
      const found = db.prepare(`SELECT 1 FROM item WHERE ${OWN_ITEM}`).get(...own);
      return answer(request, reply, found !== undefined);
    },
  );

  app.post<{ Params: { itemId: string }; Body: { id: string; ago: number } }>(
    `${base}/items/:itemId/running-low`,
    { schema: body({ id, ago }) },
    (request, reply) =>
      answer(
        request,
        reply,
        report(
          acting(request),
          request.body.id,
          meaning(request, request.params.itemId),
          false,
          before(request.body.ago),
        ),
      ),
  );

  app.put<{ Params: { lowId: string }; Body: { days: number; ago: number } }>(
    `${base}/running-low/:lowId/lasts`,
    { schema: body({ days: days(1), ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const at = before(request.body.ago);
      const own = [meaning(request, request.params.lowId), household.id];
      const current = `${OWN_LOW} AND undone_at IS NULL AND got_at IS NULL`;
      db.prepare(
        `UPDATE running_low SET lasts_days = ?, lasts_set_by = ?,
           lasts_set_at = max(coalesce(lasts_set_at, ''), ?)
         WHERE ${current} AND (lasts_set_at IS NULL OR lasts_set_at <= ?)`,
      ).run(request.body.days, person.id, at.toISOString(), ...own, orJustAfter(at));
      const found = db.prepare(`SELECT 1 FROM running_low WHERE ${current}`).get(...own);
      return answer(request, reply, found !== undefined);
    },
  );

  app.put<{ Params: { lowId: string }; Body: { ago: number } }>(
    `${base}/running-low/:lowId/got-it`,
    { schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const done = db
        .prepare(
          `UPDATE running_low SET got_at = coalesce(got_at, ?), got_by = coalesce(got_by, ?)
         WHERE ${OWN_LOW} AND undone_at IS NULL`,
        )
        .run(
          before(request.body.ago).toISOString(),
          person.id,
          meaning(request, request.params.lowId),
          household.id,
        );
      return answer(request, reply, done.changes > 0);
    },
  );

  /**
   * Undoes the Person's own Got it. If someone else got it, or it has been reported or got again
   * since, that stands.
   */
  app.delete<{ Params: { lowId: string }; Body: { ago: number } }>(
    `${base}/running-low/:lowId/got-it`,
    { schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const own = [meaning(request, request.params.lowId), household.id];
      db.prepare(
        `UPDATE OR IGNORE running_low SET got_at = NULL, got_by = NULL
         WHERE ${OWN_LOW} AND undone_at IS NULL AND got_by = ? AND got_at <= ?`,
      ).run(...own, person.id, orJustAfter(before(request.body.ago)));
      const found = db.prepare(`SELECT 1 FROM running_low WHERE ${OWN_LOW}`).get(...own);
      return answer(request, reply, found !== undefined);
    },
  );

  /**
   * Undoes a report, unless someone else has reported the same thing: theirs stands. If it also added the Item, and nobody has reported it since, that goes too.
   */
  app.delete<{ Params: { lowId: string } }>(`${base}/running-low/:lowId`, (request, reply) => {
    const { person, household } = acting(request);
    const at = now().toISOString();
    const own = [request.params.lowId, household.id];
    const found = transaction(db, () => {
      const mine = db
        .prepare('UPDATE same_as SET withdrawn = 1 WHERE id = ? AND household_id = ?')
        .run(...own);
      const shared = db
        .prepare('SELECT 1 FROM same_as WHERE real_id = ? AND household_id = ? AND withdrawn = 0')
        .get(...own);
      if (mine.changes > 0 || shared) return true;
      const row = db
        .prepare(
          `UPDATE running_low
           SET undone_at = coalesce(undone_at, ?), undone_by = coalesce(undone_by, ?)
           WHERE ${OWN_LOW} RETURNING item_id, added_item`,
        )
        .get(at, person.id, ...own);
      if (row?.added_item) {
        db.prepare(
          `UPDATE item SET removed_at = ?, removed_by = ?
           WHERE id = ? AND removed_at IS NULL AND NOT EXISTS
             (SELECT 1 FROM running_low WHERE item_id = item.id AND undone_at IS NULL)`,
        ).run(at, person.id, String(row.item_id));
      }
      return row !== undefined;
    });
    return answer(request, reply, found);
  });
}
