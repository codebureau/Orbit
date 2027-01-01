import type { FastifyInstance } from 'fastify';
import type { ApiError, Person, Says } from '../../shared/src/api.ts';
import { daysFrom, isDate, todayIn } from '../../shared/src/dates.ts';
import { LONGEST_HELD_UP_DAYS, WHY_LENGTH } from '../../shared/src/heldUp.ts';
import { cleanName } from '../../shared/src/names.ts';
import { named } from '../../shared/src/pairs.ts';
import { checkFact } from '../../shared/src/past.ts';
import { LONGEST_LASTS_DAYS } from '../../shared/src/runningLow.ts';
import { acting, adding, body, type Seen, text, USE } from './auth.ts';
import {
  afterLast,
  ago,
  changesTo,
  id,
  orJustAfter,
  refuse,
  SLOWEST_REQUEST_MS,
} from './changes.ts';
import { type Db, transaction } from './db.ts';
import { itemsOf } from './itemsOf.ts';
import { isAddedTo } from './own.ts';
import { handOn, reopenLost } from './sameGot.ts';

const days = (minimum: number) => ({ type: 'integer', minimum, maximum: 365 });

// Every statement below names the Household, so an id from someone else's never matches.
const OWN_ITEM = 'id = ? AND household_id = ? AND removed_at IS NULL';
const OWN_LOW = 'id = ? AND item_id IN (SELECT id FROM item WHERE household_id = ?)';

/** As it is kept: null if it says nothing, and undefined if any of it isn't an answer. */
function checkSays(says: Partial<Record<keyof Says, unknown>> = {}): string | null | undefined {
  const supplier = checkFact('supplier', says.supplier ?? null);
  const price = checkFact('price', says.price ?? null);
  if (supplier === undefined || price === undefined) return undefined;
  const said = { ...(supplier && { supplier }), ...(price !== null && { price }) };
  return Object.keys(said).length > 0 ? JSON.stringify(said) : null;
}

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
    who: { person: Person; household: Seen },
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
    // It may have been got since by someone who knew of no report.
    if (handOn(db, lowId)) {
      db.prepare(
        `UPDATE running_low SET unaware_got = (SELECT id FROM item_order
           WHERE low_id = ?1 AND undone_at IS NULL) WHERE id = ?1`,
      ).run(lowId);
    }
    return true;
  }

  const newItem = (
    who: { person: Person; household: Seen },
    { id, justMe }: { id: string; justMe?: boolean },
    name: string,
    at: Date,
  ) =>
    db
      .prepare(
        `INSERT INTO item (id, household_id, name, created_at, created_by, only_for)
         VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      )
      .run(
        id,
        who.household.id,
        name,
        at.toISOString(),
        who.person.id,
        justMe ? who.person.id : null,
      ).changes > 0;

  /** Adds an Item that isn't Running low. A name already in use means that Item. */
  app.post<{ Body: { id: string; name: string; justMe?: boolean; ago: number } }>(
    `${base}/tracked`,
    { config: { makes: { id: 'item' } }, schema: adding({ id, name: text(60), ago }) },
    (request, reply) => {
      const who = acting(request);
      const given = request.body.id;
      const name = cleanName(request.body.name);
      if (!name) return reply.code(400).send({ error: 'no_name' } satisfies ApiError);
      const found = transaction(db, () => {
        // A repeat of an earlier request, perhaps after it was removed, must not add it again.
        const seen = db.prepare('SELECT 1 FROM item WHERE id = ? AND household_id = ?');
        if (seen.get(given, who.household.id) || meaning(request, given) !== given) return true;
        const known = named(itemsOf(db, who.household, now()), name, request.body.justMe);
        if (known) sameAs(given, who.household, known.id);
        return known !== undefined || newItem(who, request.body, name, before(request.body.ago));
      });
      return answer(request, reply, found);
    },
  );

  /** Adds an Item and reports it Running low together. A name already in use means that Item. */
  app.post<{
    Body: { id: string; name: string; lowId: string; justMe?: boolean; ago: number };
  }>(
    `${base}/items`,
    {
      config: { makes: { id: 'item', lowId: 'low' } },
      schema: adding({ id, name: text(60), lowId: id, ago }),
    },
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
        // Someone else had already added it, so that is the one meant, whatever this calls it.
        const meant = meaning(request, request.body.id);
        if (meant !== request.body.id) return report(who, lowId, meant, false, at);
        const known = named(itemsOf(db, who.household, now()), name, request.body.justMe);
        if (known) sameAs(request.body.id, who.household, known.id);
        if (known) return report(who, request.body.lowId, known.id, false, at);
        const added = newItem(who, request.body, name, at);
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
      const { days: length } = request.body;
      transaction(db, () => {
        const kept = db
          .prepare(
            `UPDATE item SET lead_days = ?, lead_set_by = ?,
               lead_set_at = max(coalesce(lead_set_at, ''), ?)
             WHERE ${OWN_ITEM} AND (lead_set_at IS NULL OR lead_set_at <= ?)
             RETURNING id, lead_set_at`,
          )
          .get(length, person.id, at.toISOString(), ...own, orJustAfter(at));
        if (!kept) return;
        // Only for looking back: one that is replaced can't be recovered. The same again adds nothing.
        db.prepare(
          `INSERT INTO past_answer (item_id, question, set_at, value)
           SELECT ?1, 'leadDays', ?2, ?3 WHERE ?3 IS NOT (SELECT value FROM past_answer
             WHERE item_id = ?1 AND question = 'leadDays' ORDER BY set_at DESC LIMIT 1)
           ON CONFLICT DO UPDATE SET value = excluded.value`,
        ).run(String(kept.id), String(kept.lead_set_at), length);
      });
      const found = db.prepare(`SELECT 1 FROM item WHERE ${OWN_ITEM}`).get(...own);
      return answer(request, reply, found !== undefined);
    },
  );

  app.post<{ Params: { itemId: string }; Body: { id: string; ago: number } }>(
    `${base}/items/:itemId/running-low`,
    { config: { ...USE, makes: { id: 'low' } }, schema: body({ id, ago }) },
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

  /**
   * That there was some left then, which stands even if something newer is known about how long it lasts.
   * Sent again, it is no later than it was, or it would come after what someone else has said since.
   */
  function sayLeft(
    low: Record<string, unknown>,
    { days: length, by, at }: { days: number | undefined; by: string; at: Date },
  ) {
    const last = low.some_left_at === null ? undefined : String(low.some_left_at);
    const again =
      last !== undefined &&
      low.lasts_days === length &&
      low.lasts_set_by === by &&
      Math.abs(Date.parse(last) - at.getTime()) <= SLOWEST_REQUEST_MS &&
      // Their own phone sends in order, so after this it would be something new.
      !db
        .prepare(
          `SELECT 1 FROM supply_check
           WHERE item_id = ? AND said_by = ? AND undone_at IS NULL AND said_at > ?`,
        )
        .get(String(low.item_id), by, last);
    if (again) return;
    const since = afterLast(db, String(low.item_id), at);
    db.prepare(
      "UPDATE running_low SET some_left_at = max(coalesce(some_left_at, ''), ?) WHERE id = ?",
    ).run(since, String(low.id));
  }

  /** About how long it will last, which is then usual, or the day it is Needed by, this time only. */
  app.put<{
    Params: { lowId: string };
    Body: { days?: number; on?: string; says?: Record<keyof Says, unknown>; ago: number };
  }>(
    `${base}/running-low/:lowId/lasts`,
    {
      config: USE,
      schema: {
        body: {
          ...body({ ago }).body,
          properties: { days: days(1), on: { type: 'string' }, says: { type: 'object' }, ago },
        },
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const at = before(request.body.ago);
      const { days: length, on, says } = request.body;
      const said = checkSays(says);
      if (said === undefined) {
        return reply.code(400).send({ error: 'not_an_answer' } satisfies ApiError);
      }
      const ahead = isDate(on) ? daysFrom(todayIn(household.timeZone, at), on) : undefined;
      const fits = ahead !== undefined && ahead >= 0 && ahead <= LONGEST_LASTS_DAYS;
      if (on === undefined ? length === undefined : !fits) {
        return reply.code(400).send({ error: 'not_a_date' } satisfies ApiError);
      }
      const own = [meaning(request, request.params.lowId), household.id];
      const current = `${OWN_LOW} AND undone_at IS NULL
        AND (got_at IS NULL OR unaware_got IS NOT NULL)`;
      const low = db.prepare(`SELECT * FROM running_low WHERE ${current}`).get(...own);
      if (low && on === undefined) sayLeft(low, { days: length, by: person.id, at });
      db.prepare(
        `UPDATE running_low SET lasts_days = coalesce(?, lasts_days), needed_on = ?,
           -- It came with that day, so it goes if there is no longer one.
           says = CASE WHEN ? IS NULL THEN NULL WHEN ? THEN ? ELSE says END,
           lasts_set_by = ?,
           lasts_set_at = max(coalesce(lasts_set_at, ''), ?)
         WHERE ${current} AND (lasts_set_at IS NULL OR lasts_set_at <= ?)`,
      ).run(
        on ? null : (length ?? null),
        on ?? null,
        on ?? null,
        says ? 1 : 0,
        said,
        person.id,
        at.toISOString(),
        ...own,
        orJustAfter(at),
      );
      return answer(request, reply, low !== undefined);
    },
  );

  /**
   * Takes back the day they gave, to the one before if there was one, which may have gone by. How long it
   * lasts otherwise was never replaced. What anyone has said since stands.
   */
  app.delete<{
    Params: { lowId: string };
    Body: { was: string; on?: string; says?: Record<keyof Says, unknown>; ago: number };
  }>(
    `${base}/running-low/:lowId/lasts`,
    {
      config: USE,
      schema: {
        body: {
          ...body({ was: {}, ago }).body,
          properties: {
            was: { type: 'string' },
            on: { type: 'string' },
            says: { type: 'object' },
            ago,
          },
        },
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const { was, on, says } = request.body;
      if (on !== undefined && !isDate(on)) {
        return reply.code(400).send({ error: 'not_a_date' } satisfies ApiError);
      }
      const said = checkSays(says);
      if (said === undefined) {
        return reply.code(400).send({ error: 'not_an_answer' } satisfies ApiError);
      }
      const at = before(request.body.ago);
      const lowId = meaning(request, request.params.lowId);
      const found = db
        .prepare(`SELECT 1 FROM running_low WHERE ${OWN_LOW}`)
        .get(lowId, household.id);
      db.prepare(
        `UPDATE running_low SET needed_on = ?, says = ?, lasts_set_at = max(lasts_set_at, ?)
         WHERE ${OWN_LOW} AND undone_at IS NULL AND (got_at IS NULL OR unaware_got IS NOT NULL)
           AND needed_on = ? AND lasts_set_by = ? AND lasts_set_at <= ?`,
      ).run(
        on ?? null,
        on ? said : null,
        at.toISOString(),
        lowId,
        household.id,
        was,
        person.id,
        orJustAfter(at),
      );
      return answer(request, reply, found !== undefined);
    },
  );

  /** It can't be ordered until that day, or (null) it can be after all. */
  app.post<{
    Params: { itemId: string };
    Body: { id: string; until: string | null; unsure?: boolean; lowId?: string; ago: number };
  }>(
    `${base}/items/:itemId/held-up`,
    {
      config: { ...USE, makes: { id: 'heldUp' } },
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
   * Undoes a report, once everyone who reported the same thing has undone it. If it also
   * added the Item, and nobody has reported, ordered or set it up since, that goes too. Someone who
   * can't change things can take back only their own, and the Item stays.
   */
  app.delete<{ Params: { lowId: string } }>(
    `${base}/running-low/:lowId`,
    { config: USE },
    (request, reply) => {
      const { person, household } = acting(request);
      const at = now().toISOString();
      const own = [meaning(request, request.params.lowId), household.id];
      const found = transaction(db, () => {
        const joined = withdraw(request.params.lowId, household);
        const shared = db
          .prepare('SELECT 1 FROM same_as WHERE real_id = ? AND household_id = ? AND withdrawn = 0')
          .get(...own);
        const low = db.prepare(`SELECT * FROM running_low WHERE ${OWN_LOW}`).get(...own);
        if (shared && low?.id === request.params.lowId) {
          db.prepare(
            `UPDATE running_low SET given_up = 1 WHERE ${OWN_LOW} AND reported_by = ?`,
          ).run(...own, person.id);
        }
        if (shared || (joined && low?.given_up !== 1)) return true;
        if (low && !joined && !household.canChange && low.reported_by !== person.id)
          return 'cannot_change';
        // Someone has dealt with it since, and that stands. Unless they knew nothing of it.
        const unaware = low !== undefined && low.unaware_got !== null;
        const dealtWith = low && !unaware && low.got_by !== null && low.got_by !== person.id;
        // Of one they joined, what its reporter said goes with it.
        const added =
          low &&
          !household.canChange &&
          [person.id, String(low.reported_by)].every((by) => isAddedTo(db, by, 'low', low));
        if (low?.undone_at === null && (dealtWith || added)) return 'added_since';
        const row = db
          .prepare(
            `UPDATE running_low
           SET undone_at = coalesce(undone_at, ?), undone_by = coalesce(undone_by, ?)
           WHERE ${OWN_LOW} RETURNING item_id, added_item`,
          )
          .get(at, person.id, ...own);
        if (row && unaware) {
          db.prepare('UPDATE item_order SET low_id = NULL WHERE low_id = ?').run(String(low.id));
        }
        // With the newer one gone, an older one may be the latest word again.
        if (row && low?.undone_at === null) reopenLost(db, String(row.item_id));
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
