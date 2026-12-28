import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ApiError } from '../../shared/src/api.ts';
import type { Fix } from '../../shared/src/changes.ts';
import { changesFrom } from '../../shared/src/counting.ts';
import { isDate, todayIn } from '../../shared/src/dates.ts';
import { cleanName, sameName } from '../../shared/src/names.ts';
import { arrivedAbout } from '../../shared/src/supply.ts';
import { acting, body, text } from './auth.ts';
import { ago, changesTo, id, NOT_REPORTED_SINCE, orJustAfter } from './changes.ts';
import { type Db, transaction } from './db.ts';

type Value = string | number | null;
type Values = Record<string, Value>;
/** One row as it was, and as the correction left it. */
interface Edit {
  table: string;
  id: string;
  was: Values;
  now: Values;
}

const RECORDS = { low: 'running_low', order: 'item_order', left: 'supply_check' } as const;
const KEPT = ['item', 'routine'] as const;
/** Newer than anything said about how much there was, so an old report can still be the latest word. */
const NOTHING_SINCE = `NOT EXISTS (SELECT 1 FROM supply_check
    WHERE item_id = running_low.item_id AND undone_at IS NULL AND said_at > ?1)
  AND NOT EXISTS (SELECT 1 FROM item_order
    WHERE item_id = running_low.item_id AND undone_at IS NULL AND arrived_at > ?1)`;

class Refusal extends Error {}

/** Putting right something recorded wrongly. What it said before, and who corrected it, are kept. */
export function registerFixes(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  const path = '/api/households/:householdId/fixes/:fixId';
  const { answer, before, meaning } = changesTo(db, now);

  /** Changes a row and says how. Undefined if it would clash with something newer. */
  function edit(table: string, rowId: string, values: Values): Edit | undefined {
    const names = Object.keys(values);
    const row = db.prepare(`SELECT ${names.join(', ')} FROM ${table} WHERE id = ?`).get(rowId);
    if (!row) return undefined;
    const set = names.map((name) => `${name} = ?`).join(', ');
    const { changes } = db
      .prepare(`UPDATE OR IGNORE ${table} SET ${set} WHERE id = ?`)
      .run(...Object.values(values), rowId);
    return changes > 0 ? { table, id: rowId, was: { ...row } as Values, now: values } : undefined;
  }

  const nameUsed = (table: string, householdId: string, name: string, except: string) =>
    db
      .prepare(`SELECT id, name FROM ${table} WHERE household_id = ? AND removed_at IS NULL`)
      .all(householdId)
      .some((other) => other.id !== except && sameName(String(other.name), name));

  /** What it changes, or undefined if there is no such thing in this Household. */
  function apply(request: FastifyRequest, about: string, fix: Fix, at: Date): Edit[] | undefined {
    const { person, household } = acting(request);
    const undone = { undone_at: at.toISOString(), undone_by: person.id };
    const own = (table: string) =>
      db
        .prepare(
          `SELECT * FROM ${table} WHERE id = ? AND item_id IN
             (SELECT id FROM item WHERE household_id = ?)`,
        )
        .get(about, household.id);
    const kept = KEPT.map((table) => ({
      table,
      row: db
        .prepare(`SELECT * FROM ${table} WHERE id = ? AND household_id = ?`)
        .get(about, household.id),
    })).find(({ row }) => row);
    const all = (...edits: (Edit | undefined)[]) => edits.filter((one) => one !== undefined);

    switch (fix.kind) {
      case 'dates': {
        const order = own('item_order');
        if (!order) return undefined;
        if (order.undone_at !== null) return [];
        const today = todayIn(household.timeZone, at);
        const { orderedOn, arrivedOn } = fix;
        const latest = arrivedOn ?? today;
        if (!isDate(orderedOn) || !isDate(latest) || orderedOn > latest || latest > today) {
          throw new Refusal('not_a_date');
        }
        if (order.arrived_at === null) {
          // Expected on another day now, so it may be worth asking again.
          db.prepare('DELETE FROM arrival_question WHERE order_id = ?').run(about);
          return all(edit('item_order', about, { ordered_on: orderedOn }));
        }
        const facts = db
          .prepare(
            `SELECT lead_days, (SELECT noticed_on FROM running_low WHERE id = ?) AS noticed_on
             FROM item WHERE id = ?`,
          )
          .get(order.low_id ?? null, String(order.item_id));
        const estimate = arrivedAbout(
          { orderedOn, expectedOn: order.expected_on === null ? null : String(order.expected_on) },
          null,
          todayIn(household.timeZone, new Date(String(order.arrived_at))),
          facts?.lead_days === null ? null : Number(facts?.lead_days),
          facts?.noticed_on ? String(facts.noticed_on) : undefined,
        );
        return all(
          edit('item_order', about, {
            ordered_on: orderedOn,
            arrived_on: arrivedOn,
            arrived_about: arrivedOn ? null : estimate,
          }),
        );
      }
      case 'notSo': {
        const table = RECORDS[fix.what];
        const row = own(table);
        if (!row) return undefined;
        if (row.undone_at !== null) return [];
        const edits = [edit(table, about, undone)];
        if (fix.what === 'order' && row.low_id !== null) {
          const lowId = String(row.low_id);
          const open = db
            .prepare(
              `SELECT 1 FROM running_low WHERE id = ?2 AND ${NOTHING_SINCE} AND ${NOT_REPORTED_SINCE}`,
            )
            .get(String(row.arrived_at), lowId);
          // It is still Running low, unless so much has happened since that nobody can say how it ended.
          edits.push(
            edit('running_low', lowId, open ? { got_at: null, got_by: null } : { not_got: 1 }),
          );
        }
        return all(...edits);
      }
      case 'notDone': {
        if (kept?.table !== 'routine') return undefined;
        const rows = db
          .prepare(
            'SELECT id FROM routine_done WHERE routine_id = ? AND on_date = ? AND undone_at IS NULL AND done_at <= ?',
          )
          .all(about, fix.on, orJustAfter(at));
        return all(
          ...rows.map((row) =>
            edit('routine_done', String(row.id), { undone_at: at.toISOString() }),
          ),
        );
      }
      case 'rename': {
        if (!kept) return undefined;
        const name = cleanName(fix.name);
        if (!name) throw new Refusal('no_name');
        if (nameUsed(kept.table, household.id, name, about)) throw new Refusal('name_used');
        return all(edit(kept.table, about, { name }));
      }
      case 'bringBack': {
        if (!kept) return undefined;
        const { table, row } = kept;
        if (!row || row.removed_at === null) return [];
        if (nameUsed(table, household.id, String(row.name), about)) throw new Refusal('name_used');
        if (table === 'routine') carryOn(about, String(row.removed_at), at, household.timeZone);
        return all(edit(table, about, { removed_at: null, removed_by: null }));
      }
    }
  }

  /**
   * While a Routine was removed nothing was due and nothing used, so its pattern stops on the day it
   * was removed and carries on from the day it is brought back.
   */
  function carryOn(routineId: string, removedAt: string, at: Date, timeZone: string) {
    const done = db
      .prepare('SELECT on_date FROM routine_done WHERE routine_id = ? AND undone_at IS NULL')
      .all(routineId)
      .map((row) => String(row.on_date));
    const [removed, today] = [todayIn(timeZone, new Date(removedAt)), todayIn(timeZone, at)];
    const stopped = changesFrom(
      done.filter((on) => on <= today),
      removed,
    );
    if (stopped >= today) return;
    for (const table of ['routine_part', 'routine_portion']) {
      const rows = db
        .prepare(`SELECT * FROM ${table} WHERE routine_id = ? AND until_on IS NULL`)
        .all(routineId);
      for (const row of rows) {
        const next = {
          ...row,
          version: crypto.randomUUID(),
          from_on: today,
          set_at: at.toISOString(),
        };
        db.prepare(`UPDATE ${table} SET until_on = ?, ended_at = ? WHERE version = ?`).run(
          stopped,
          removedAt,
          String(row.version),
        );
        db.prepare(
          `INSERT INTO ${table} (${Object.keys(next).join(', ')})
           VALUES (${Object.keys(next)
             .map(() => '?')
             .join(', ')})`,
        ).run(...(Object.values(next) as Value[]));
      }
    }
  }

  app.put<{ Params: { fixId: string }; Body: { about: string; fix: Fix; ago: number } }>(
    path,
    { schema: body({ about: text(80), fix: FIX, ago }) },
    (request, reply) => {
      const { person, household } = acting(request);
      const { fixId } = request.params;
      const { fix } = request.body;
      const at = before(request.body.ago);
      const about = meaning(request, request.body.about);
      try {
        const found = transaction(db, () => {
          // Sent again, or late: a newer correction of the same thing stands.
          const settled = db
            .prepare(
              `SELECT 1 FROM fix WHERE id = ? OR (household_id = ? AND about = ? AND kind = ?
                 AND undone_at IS NULL AND fixed_at > ?)`,
            )
            .get(fixId, household.id, about, fix.kind, orJustAfter(at));
          if (settled) return true;
          const edits = apply(request, about, fix, at);
          if (!edits) return false;
          db.prepare(
            `INSERT INTO fix (id, household_id, about, kind, edits, fixed_at, fixed_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            fixId,
            household.id,
            about,
            fix.kind,
            JSON.stringify(edits),
            at.toISOString(),
            person.id,
          );
          return true;
        });
        return answer(request, reply, found);
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        return reply.code(400).send({ error: error.message } satisfies ApiError);
      }
    },
  );

  /** Puts back what the Person's own correction changed, where nothing has changed it since. */
  app.delete<{ Params: { fixId: string }; Body: { ago: number } }>(
    path,
    { schema: { ...body({ ago }), params: { type: 'object', properties: { fixId: id } } } },
    (request, reply) => {
      const { person, household } = acting(request);
      transaction(db, () => {
        const fix = db
          .prepare(
            `UPDATE fix SET undone_at = ? WHERE id = ? AND household_id = ? AND fixed_by = ?
               AND undone_at IS NULL RETURNING edits`,
          )
          .get(
            before(request.body.ago).toISOString(),
            request.params.fixId,
            household.id,
            person.id,
          );
        for (const one of JSON.parse(String(fix?.edits ?? '[]')) as Edit[]) {
          const [now, was] = [Object.entries(one.now), Object.entries(one.was)];
          db.prepare(
            `UPDATE OR IGNORE ${one.table} SET ${was.map(([name]) => `${name} = ?`).join(', ')}
             WHERE id = ? AND ${now.map(([name]) => `${name} IS ?`).join(' AND ')}`,
          ).run(...was.map(([, value]) => value), one.id, ...now.map(([, value]) => value));
        }
      });
      return answer(request, reply, true);
    },
  );
}

const day = { type: 'string' };
const kindOf = (kind: Fix['kind'], properties: Record<string, object> = {}) => ({
  type: 'object',
  required: ['kind', ...Object.keys(properties)],
  properties: { kind: { const: kind }, ...properties },
});
const FIX = {
  oneOf: [
    kindOf('dates', { orderedOn: day, arrivedOn: { ...day, nullable: true } }),
    kindOf('notSo', { what: { enum: Object.keys(RECORDS) } }),
    kindOf('notDone', { on: day }),
    kindOf('rename', { name: text(60) }),
    kindOf('bringBack'),
  ],
};
