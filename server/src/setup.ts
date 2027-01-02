import type { FastifyInstance } from 'fastify';
import { checkAnswer, LONGEST_ORDER_DAYS } from '../../shared/src/answers.ts';
import type { ApiError } from '../../shared/src/api.ts';
import { MOST_HALVES } from '../../shared/src/counting.ts';
import { todayIn } from '../../shared/src/dates.ts';
import { acting, body, USE } from './auth.ts';
import { afterLast, ago, changesTo, id, orJustAfter } from './changes.ts';
import { type Db, transaction } from './db.ts';
import { backToTwo, wouldClash } from './finished.ts';
import { isHere } from './itemsOf.ts';
import { partIfSeenApart } from './seen.ts';

const HOUSE_ITEM = 'id = ? AND household_id = ?';

/**
 * Nothing recorded is lost. If it has been reported or ordered since, it stays. `own` is its id, then its
 * Household's.
 */
export function removeItem(db: Db, own: string[], personId: string, at: Date): void {
  const since = orJustAfter(at);
  db.prepare(
    `UPDATE item SET removed_at = ?, removed_by = ? WHERE ${HOUSE_ITEM} AND removed_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM running_low
         WHERE item_id = item.id AND undone_at IS NULL AND reported_at > ?)
       AND NOT EXISTS (SELECT 1 FROM item_order
         WHERE item_id = item.id AND undone_at IS NULL AND ordered_at > ?)`,
  ).run(at.toISOString(), personId, ...own, since, since);
}

/** Telling Orbit about an Item, one answer at a time, and removing one. */
export function registerSetup(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  const base = '/api/households/:householdId/items/:itemId';
  const { answer, before, meaning } = changesTo(db, now);
  const current = (own: string[]) =>
    db.prepare(`SELECT 1 FROM item WHERE ${HOUSE_ITEM} AND removed_at IS NULL`).get(...own) !==
    undefined;

  app.put<{
    Params: { itemId: string; question: string };
    Body: { value: unknown; order?: string; ago: number };
  }>(
    `${base}/answers/:question`,
    {
      schema: {
        body: {
          ...body({ value: {}, ago }).body,
          properties: { value: {}, order: id, ago },
        },
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const { question } = request.params;
      const said = checkAnswer(question, request.body.value);
      const at = before(request.body.ago);
      const today = todayIn(household.timeZone, at);
      // The phone's own clock may be ahead, which would keep Orbit quiet until then.
      const value = question === 'soonAsked' && said && said > today ? today : said;
      if (value === undefined) {
        return reply.code(400).send({ error: 'not_an_answer' } satisfies ApiError);
      }
      const itemId = meaning(request, request.params.itemId);
      if (!current([itemId, household.id])) return answer(request, reply, false);
      // It is part of saying that what came is the usual from now on, and someone else had said otherwise.
      const { order } = request.body;
      const stands =
        order === undefined ||
        db
          .prepare(
            `SELECT 1 FROM order_fact JOIN item_order ON item_order.id = order_id
             WHERE order_id = ? AND item_id = ? AND what = 'again' AND value = 'yes'`,
          )
          .get(meaning(request, order), itemId);
      if (!stands) return reply.code(400).send({ error: 'newer_since' } satisfies ApiError);
      const again =
        (question === 'kind' && value !== 'service') || (question === 'oneOff' && value !== 1);
      if (again && wouldClash(db, itemId, household, now())) {
        return reply.code(400).send({ error: 'name_used' } satisfies ApiError);
      }
      // They left before this was sent, so it changes nothing.
      if (question.startsWith('assigned') && value && !isHere(db, household.id, String(value))) {
        return answer(request, reply, true);
      }
      // It goes with how long one lasts, which someone has changed since.
      const late =
        question === 'lastedFrom' &&
        db
          .prepare(
            "SELECT 1 FROM item_answer WHERE item_id = ? AND question = 'orderLasts' AND set_at > ?",
          )
          .get(itemId, orJustAfter(at));
      if (late) return answer(request, reply, true);
      transaction(db, () => {
        const kept = db
          .prepare(
            `INSERT INTO item_answer (item_id, question, value, set_at, set_by) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT DO UPDATE SET value = excluded.value, set_by = excluded.set_by,
               set_at = max(set_at, excluded.set_at) WHERE set_at <= ? RETURNING set_at`,
          )
          .get(itemId, question, value, at.toISOString(), person.id, orJustAfter(at));
        if (!kept) return;
        db.prepare(
          `INSERT INTO past_answer (item_id, question, set_at, value) VALUES (?, ?, ?, ?)
           ON CONFLICT DO UPDATE SET value = excluded.value`,
        ).run(itemId, question, String(kept.set_at), value);
      });
      return answer(request, reply, true);
    },
  );

  /** How long what is there now will last. The latest thing anyone said or got counts. */
  app.post<{ Params: { itemId: string }; Body: { id: string; days: number; ago: number } }>(
    `${base}/supply`,
    {
      config: { ...USE, makes: { id: 'check' } },
      schema: body({ id, days: { type: 'integer', minimum: 0, maximum: LONGEST_ORDER_DAYS }, ago }),
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const itemId = meaning(request, request.params.itemId);
      if (!current([itemId, household.id])) return answer(request, reply, false);
      const at = before(request.body.ago);
      db.prepare(
        `INSERT INTO supply_check (id, item_id, days, said_on, said_at, said_by)
         VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      ).run(
        request.body.id,
        itemId,
        request.body.days,
        todayIn(household.timeZone, at),
        afterLast(db, itemId, at),
        person.id,
      );
      return answer(request, reply, true);
    },
  );

  /** About how many there are, in halves. */
  app.post<{ Params: { itemId: string }; Body: { id: string; halves: number; ago: number } }>(
    `${base}/count`,
    {
      config: { ...USE, makes: { id: 'check' } },
      schema: body({ id, halves: { type: 'integer', minimum: 0, maximum: MOST_HALVES }, ago }),
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const itemId = meaning(request, request.params.itemId);
      if (!current([itemId, household.id])) return answer(request, reply, false);
      const at = before(request.body.ago);
      db.prepare(
        `INSERT INTO supply_check (id, item_id, days, halves, said_on, said_at, said_by)
         VALUES (?, ?, 0, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      ).run(
        request.body.id,
        itemId,
        request.body.halves,
        todayIn(household.timeZone, at),
        afterLast(db, itemId, at),
        person.id,
      );
      return answer(request, reply, true);
    },
  );

  app.put<{ Params: { itemId: string }; Body: { ago: number } }>(
    `${base}/removed`,
    { schema: body({ ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const own = [meaning(request, request.params.itemId), household.id];
      removeItem(db, own, person.id, before(request.body.ago));
      const known = db.prepare(`SELECT 1 FROM item WHERE ${HOUSE_ITEM}`).get(...own);
      return answer(request, reply, known !== undefined);
    },
  );

  /** Undoes the Person's own removal, unless something of that name has been added since. */
  app.delete<{ Params: { itemId: string } }>(`${base}/removed`, (request, reply) => {
    const { person, household } = acting(request);
    const own = [meaning(request, request.params.itemId), household.id];
    const known = transaction(db, () => {
      const item = db.prepare(`SELECT removed_at FROM item WHERE ${HOUSE_ITEM}`).get(...own);
      if (!item) return false;
      if (backToTwo(db, 'item', { id: String(own[0]) }, household, now())) return true;
      db.prepare(
        `UPDATE item SET removed_at = NULL, removed_by = NULL WHERE ${HOUSE_ITEM} AND removed_by = ?`,
      ).run(...own, person.id);
      partIfSeenApart(db, String(own[0]), todayIn(household.timeZone, now()), now());
      return true;
    });
    return answer(request, reply, known);
  });
}
