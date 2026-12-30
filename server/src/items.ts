import type { FastifyInstance } from 'fastify';
import type { ApiError, Household, Person } from '../../shared/src/api.ts';
import { daysFrom, isDate, todayIn } from '../../shared/src/dates.ts';
import { LONGEST_HELD_UP_DAYS, WHY_LENGTH } from '../../shared/src/heldUp.ts';
import { cleanName, sameName } from '../../shared/src/names.ts';
import { LONGEST_LASTS_DAYS } from '../../shared/src/runningLow.ts';
import { acting, body, text, USE } from './auth.ts';
import {
  afterLast,
  ago,
  changesTo,
  id,
  NOT_REPORTED_SINCE,
  orJustAfter,
  refuse,
  SLOWEST_REQUEST_MS,
} from './changes.ts';
import { type Db, transaction } from './db.ts';
import { wouldClash } from './finished.ts';
import { itemsOf } from './itemsOf.ts';
import { isAddedTo } from './own.ts';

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

  const { answer, answerFor, before, meaning, sameAs, withdraw } = changesTo(db, now);

  app.get(`${base}/items`, async (request) => answerFor(request));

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
    const item = itemsOf(db, who.household, now()).find((i) => i.id === itemId);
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
      afterLast(db, item.id, at),
      who.person.id,
      addedItem ? 1 : 0,
    );
    return true;
  }

  const newItem = (
    who: { person: Person; household: Household },
    id: string,
    name: string,
    at: Date,
  ) =>
    db
      .prepare(
        `INSERT INTO item (id, household_id, name, created_at, created_by)
         VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      )
      .run(id, who.household.id, name, at.toISOString(), who.person.id).changes > 0;

  /** Adds an Item that isn't Running low. A name already in use means that Item. */
  app.post<{ Body: { id: string; name: string; ago: number } }>(
    `${base}/tracked`,
    { schema: body({ id, name: text(60), ago }) },
    (request, reply) => {
      const who = acting(request);
      const given = request.body.id;
      const name = cleanName(request.body.name);
      if (!name) return reply.code(400).send({ error: 'no_name' } satisfies ApiError);
      const found = transaction(db, () => {
        // A repeat of an earlier request, perhaps after it was removed, must not add it again.
        const seen = db.prepare('SELECT 1 FROM item WHERE id = ? AND household_id = ?');
        if (seen.get(given, who.household.id) || meaning(request, given) !== given) return true;
        const known = itemsOf(db, who.household, now()).find((item) => sameName(item.name, name));
        if (known) sameAs(given, who.household, known.id);
        return known !== undefined || newItem(who, given, name, before(request.body.ago));
      });
      return answer(request, reply, found);
    },
  );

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
        const known = itemsOf(db, who.household, now()).find((item) => sameName(item.name, name));
        if (known) sameAs(request.body.id, who.household, known.id);
        if (known) return report(who, request.body.lowId, known.id, false, at);
        const added = newItem(who, request.body.id, name, at);
        return added && report(who, request.body.lowId, request.body.id, true, at);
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
    { config: USE, schema: body({ id, ago }) },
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

  /** About how long it will last, which is then usual, or the day it is Needed by, this time only. */
  app.put<{ Params: { lowId: string }; Body: { days?: number; on?: string; ago: number } }>(
    `${base}/running-low/:lowId/lasts`,
    {
      config: USE,
      schema: {
        body: { ...body({ ago }).body, properties: { days: days(1), on: { type: 'string' }, ago } },
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const at = before(request.body.ago);
      const { days: length, on } = request.body;
      const ahead = isDate(on) ? daysFrom(todayIn(household.timeZone, at), on) : undefined;
      const fits = ahead !== undefined && ahead >= 0 && ahead <= LONGEST_LASTS_DAYS;
      if (on === undefined ? length === undefined : !fits) {
        return reply.code(400).send({ error: 'not_a_date' } satisfies ApiError);
      }
      const own = [meaning(request, request.params.lowId), household.id];
      const current = `${OWN_LOW} AND undone_at IS NULL AND got_at IS NULL`;
      db.prepare(
        `UPDATE running_low SET lasts_days = coalesce(?, lasts_days), needed_on = ?,
           lasts_set_by = ?,
           lasts_set_at = max(coalesce(lasts_set_at, ''), ?)
         WHERE ${current} AND (lasts_set_at IS NULL OR lasts_set_at <= ?)`,
      ).run(
        on ? null : (length ?? null),
        on ?? null,
        person.id,
        at.toISOString(),
        ...own,
        orJustAfter(at),
      );
      const found = db.prepare(`SELECT 1 FROM running_low WHERE ${current}`).get(...own);
      return answer(request, reply, found !== undefined);
    },
  );

  app.put<{ Params: { lowId: string }; Body: { ago: number } }>(
    `${base}/running-low/:lowId/got-it`,
    { config: USE, schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const at = before(request.body.ago);
      const found = transaction(db, () => {
        const low = db
          .prepare(`SELECT * FROM running_low WHERE ${OWN_LOW} AND undone_at IS NULL`)
          .get(meaning(request, request.params.lowId), household.id);
        if (!low || low.got_at !== null) return low !== undefined;
        db.prepare('UPDATE running_low SET got_at = ?, got_by = ? WHERE id = ?').run(
          afterLast(db, String(low.item_id), at),
          person.id,
          String(low.id),
        );
        return true;
      });
      return answer(request, reply, found);
    },
  );

  /** It can't be ordered until that day, or (null) it can be after all. */
  app.post<{
    Params: { itemId: string };
    Body: { id: string; until: string | null; unsure?: boolean; lowId?: string; ago: number };
  }>(
    `${base}/items/:itemId/held-up`,
    {
      config: USE,
      schema: {
        body: {
          ...body({ id, until: {}, ago }).body,
          properties: {
            id,
            until: { type: ['string', 'null'] },
            unsure: { type: 'boolean' },
            lowId: id,
            ago,
          },
        },
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const { id: heldId, until, unsure = false } = request.body;
      const at = before(request.body.ago);
      const ahead = (from: Date) =>
        isDate(until) ? daysFrom(todayIn(household.timeZone, from), until) : 0;
      // Said just before midnight, it may only be heard just after.
      const past = ahead(new Date(at.getTime() - SLOWEST_REQUEST_MS)) < 1;
      if (until !== null && (past || ahead(at) > LONGEST_HELD_UP_DAYS)) {
        return reply.code(400).send({ error: 'not_a_date' } satisfies ApiError);
      }
      const itemId = meaning(request, request.params.itemId);
      const found = transaction(db, () => {
        const own = db.prepare(`SELECT 1 FROM item WHERE ${OWN_ITEM}`).get(itemId, household.id);
        if (!own) return false;
        const about = db
          .prepare('SELECT id FROM running_low WHERE id = ? AND item_id = ?')
          .get(meaning(request, request.body.lowId ?? ''), itemId);
        db.prepare(
          `INSERT INTO held_up (id, item_id, low_id, until_on, unsure, said_at, said_by)
           VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        ).run(
          heldId,
          itemId,
          about ? String(about.id) : null,
          until,
          until && unsure ? 1 : 0,
          afterLast(db, itemId, at),
          person.id,
        );
        return true;
      });
      return answer(request, reply, found);
    },
  );

  /** Only whoever said it, as it is told as theirs. Someone else can say it is held up themselves. */
  app.put<{ Params: { heldId: string }; Body: { why: string | null; ago: number } }>(
    `${base}/held-up/:heldId/why`,
    {
      config: USE,
      schema: body({ why: { type: ['string', 'null'], maxLength: WHY_LENGTH }, ago }),
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const at = before(request.body.ago);
      const own = [request.params.heldId, household.id];
      const found = db.prepare(`SELECT said_by FROM held_up WHERE ${OWN_LOW}`).get(...own);
      if (found && found.said_by !== person.id) return refuse(reply, 'cannot_change');
      db.prepare(
        `UPDATE held_up SET why = ?, why_set_at = max(coalesce(why_set_at, ''), ?)
         WHERE ${OWN_LOW} AND undone_at IS NULL AND (why_set_at IS NULL OR why_set_at <= ?)`,
      ).run(
        request.body.why && (cleanName(request.body.why) || null),
        at.toISOString(),
        ...own,
        orJustAfter(at),
      );
      return answer(request, reply, found !== undefined);
    },
  );

  /** Undoes what this Person said. What was said before, or since, stands. */
  app.delete<{ Params: { heldId: string } }>(
    `${base}/held-up/:heldId`,
    { config: USE },
    (request, reply) => {
      const { person, household } = acting(request);
      const own = [request.params.heldId, household.id];
      db.prepare(
        `UPDATE held_up SET undone_at = coalesce(undone_at, ?) WHERE ${OWN_LOW} AND said_by = ?`,
      ).run(now().toISOString(), ...own, person.id);
      const found = db.prepare(`SELECT 1 FROM held_up WHERE ${OWN_LOW}`).get(...own);
      return answer(request, reply, found !== undefined);
    },
  );

  /**
   * Undoes the Person's own Got it. If someone else got it, or it has been reported or got again
   * since, that stands.
   */
  app.delete<{ Params: { lowId: string }; Body: { ago: number } }>(
    `${base}/running-low/:lowId/got-it`,
    { config: USE, schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const own = [meaning(request, request.params.lowId), household.id];
      const low = db.prepare(`SELECT item_id FROM running_low WHERE ${OWN_LOW}`).get(...own);
      if (low && wouldClash(db, String(low.item_id), household.id)) {
        return answer(request, reply, true);
      }
      db.prepare(
        `UPDATE OR IGNORE running_low SET got_at = NULL, got_by = NULL
         WHERE ${OWN_LOW} AND undone_at IS NULL AND got_by = ? AND got_at <= ?
           AND NOT EXISTS (SELECT 1 FROM item_order
             WHERE low_id = running_low.id AND item_order.undone_at IS NULL)
           AND ${NOT_REPORTED_SINCE}`,
      ).run(...own, person.id, orJustAfter(before(request.body.ago)));
      const found = db.prepare(`SELECT 1 FROM running_low WHERE ${OWN_LOW}`).get(...own);
      return answer(request, reply, found !== undefined);
    },
  );

  /**
   * Undoes a report, unless someone else has reported the same thing: theirs stands. If it also
   * added the Item, and nobody has reported, ordered or set it up since, that goes too. Someone who
   * can't change things can take back only their own, and the Item stays.
   */
  app.delete<{ Params: { lowId: string } }>(
    `${base}/running-low/:lowId`,
    { config: USE },
    (request, reply) => {
      const { person, household } = acting(request);
      const at = now().toISOString();
      const own = [request.params.lowId, household.id];
      const found = transaction(db, () => {
        const mine = withdraw(request.params.lowId, household);
        const shared = db
          .prepare('SELECT 1 FROM same_as WHERE real_id = ? AND household_id = ? AND withdrawn = 0')
          .get(...own);
        if (mine || shared) return true;
        const low = db.prepare(`SELECT * FROM running_low WHERE ${OWN_LOW}`).get(...own);
        if (low && !household.canChange && low.reported_by !== person.id) return 'cannot_change';
        // Someone has dealt with it since, and that stands.
        const dealtWith = low && low.got_by !== null && low.got_by !== person.id;
        const added = low && !household.canChange && isAddedTo(db, person.id, 'low', low);
        if (low?.undone_at === null && (dealtWith || added)) return 'added_since';
        const row = db
          .prepare(
            `UPDATE running_low
           SET undone_at = coalesce(undone_at, ?), undone_by = coalesce(undone_by, ?)
           WHERE ${OWN_LOW} RETURNING item_id, added_item`,
          )
          .get(at, person.id, ...own);
        if (row?.added_item && household.canChange) {
          db.prepare(
            `UPDATE item SET removed_at = ?1, removed_by = ?2
           WHERE id = ?3 AND removed_at IS NULL AND NOT EXISTS
             (SELECT 1 FROM running_low WHERE item_id = item.id AND undone_at IS NULL)
             AND NOT EXISTS
             (SELECT 1 FROM item_order WHERE item_id = item.id AND undone_at IS NULL)
             AND NOT EXISTS
             (SELECT 1 FROM item_answer WHERE item_id = item.id AND set_by <> ?2)
             AND (photo_set_by IS NULL OR photo_set_by = ?2)
             AND NOT EXISTS
             (SELECT 1 FROM supply_check WHERE item_id = item.id AND undone_at IS NULL AND said_by <> ?2)
             AND NOT EXISTS
             (SELECT 1 FROM held_up WHERE item_id = item.id AND undone_at IS NULL AND said_by <> ?2)`,
          ).run(at, person.id, String(row.item_id));
        }
        return row !== undefined;
      });
      if (typeof found === 'string') return refuse(reply, found);
      return answer(request, reply, found);
    },
  );
}
