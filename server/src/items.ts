import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError, Item } from '../../shared/src/api.ts';
import { todayIn } from '../../shared/src/dates.ts';
import { FIRST_LASTS_DAYS } from '../../shared/src/runningLow.ts';
import { acting, body, text } from './auth.ts';
import type { Db } from './db.ts';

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
const days = (minimum: number) => ({ type: 'integer', minimum, maximum: 365 });

// Every statement below names the Household, so an id from someone else's never matches.
const OWN_ITEM = 'id = ? AND household_id = ? AND removed_at IS NULL';
const OWN_LOW =
  'id = ? AND item_id IN (SELECT id FROM item WHERE household_id = ? AND removed_at IS NULL)';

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

  app.post<{ Body: { id: string; name: string } }>(
    `${base}/items`,
    { schema: body({ id, name: text(60) }) },
    (request, reply) => {
      const { person, household } = acting(request);
      db.prepare(
        `INSERT INTO item (id, household_id, name, created_at, created_by) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO NOTHING`,
      ).run(
        request.body.id,
        household.id,
        request.body.name.trim(),
        now().toISOString(),
        person.id,
      );
      const own = db
        .prepare(`SELECT 1 FROM item WHERE ${OWN_ITEM}`)
        .get(request.body.id, household.id);
      return answer(request, reply, own !== undefined);
    },
  );

  app.delete<{ Params: { itemId: string } }>(`${base}/items/:itemId`, (request, reply) => {
    const { person, household } = acting(request);
    const done = db
      .prepare(`UPDATE item SET removed_at = ?, removed_by = ? WHERE ${OWN_ITEM}`)
      .run(now().toISOString(), person.id, request.params.itemId, household.id);
    return answer(request, reply, done.changes > 0);
  });

  app.put<{ Params: { itemId: string }; Body: { days: number } }>(
    `${base}/items/:itemId/lead-time`,
    { schema: body({ days: days(0) }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const done = db
        .prepare(`UPDATE item SET lead_days = ?, lead_set_by = ? WHERE ${OWN_ITEM}`)
        .run(request.body.days, person.id, request.params.itemId, household.id);
      return answer(request, reply, done.changes > 0);
    },
  );

  app.post<{ Params: { itemId: string }; Body: { id: string } }>(
    `${base}/items/:itemId/running-low`,
    { schema: body({ id }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const item = itemsOf(db, household.id).find((i) => i.id === request.params.itemId);
      if (!item) return answer(request, reply, false);
      const at = now();
      db.prepare(
        `INSERT INTO running_low
           (id, item_id, noticed_on, lasts_days, lasts_set_by, reported_at, reported_by)
         VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      ).run(
        request.body.id,
        item.id,
        todayIn(household.timeZone, at),
        item.usualDays,
        person.id,
        at.toISOString(),
        person.id,
      );
      return answer(request, reply, true);
    },
  );

  app.put<{ Params: { lowId: string }; Body: { days: number } }>(
    `${base}/running-low/:lowId/lasts`,
    { schema: body({ days: days(1) }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const done = db
        .prepare(
          `UPDATE running_low SET lasts_days = ?, lasts_set_by = ?
           WHERE ${OWN_LOW} AND undone_at IS NULL`,
        )
        .run(request.body.days, person.id, request.params.lowId, household.id);
      return answer(request, reply, done.changes > 0);
    },
  );

  app.put<{ Params: { lowId: string } }>(`${base}/running-low/:lowId/got-it`, (request, reply) => {
    const { person, household } = acting(request);
    const done = db
      .prepare(
        `UPDATE running_low SET got_at = coalesce(got_at, ?), got_by = coalesce(got_by, ?)
         WHERE ${OWN_LOW} AND undone_at IS NULL`,
      )
      .run(now().toISOString(), person.id, request.params.lowId, household.id);
    return answer(request, reply, done.changes > 0);
  });

  /** Undoes Got it. If it has been reported again since, that newer report stands. */
  app.delete<{ Params: { lowId: string } }>(
    `${base}/running-low/:lowId/got-it`,
    (request, reply) => {
      const { household } = acting(request);
      const done = db
        .prepare(
          `UPDATE OR IGNORE running_low SET got_at = NULL, got_by = NULL
           WHERE ${OWN_LOW} AND undone_at IS NULL`,
        )
        .run(request.params.lowId, household.id);
      return answer(request, reply, done.changes > 0);
    },
  );

  app.delete<{ Params: { lowId: string } }>(`${base}/running-low/:lowId`, (request, reply) => {
    const { person, household } = acting(request);
    const done = db
      .prepare(
        `UPDATE running_low
         SET undone_at = coalesce(undone_at, ?), undone_by = coalesce(undone_by, ?)
         WHERE ${OWN_LOW}`,
      )
      .run(now().toISOString(), person.id, request.params.lowId, household.id);
    return answer(request, reply, done.changes > 0);
  });
}
