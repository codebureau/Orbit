import type { FastifyInstance } from 'fastify';
import type { ApiError, Household } from '../../shared/src/api.ts';
import type { CameRound } from '../../shared/src/cameRound.ts';
import { addDays, clockIn, type DateOnly, todayIn } from '../../shared/src/dates.ts';
import {
  type Happened,
  type History,
  newestFirst,
  type Subject,
} from '../../shared/src/history.ts';
import {
  dueNow,
  isAway,
  isOver,
  occurrences,
  type Part,
  partNames,
} from '../../shared/src/routines.ts';
import { acting, type Seen } from './auth.ts';
import { changesTo, orJustAfter } from './changes.ts';
import type { Db } from './db.ts';
import { factsOf } from './itemsOf.ts';
import { yoursOf } from './own.ts';
import { awayOf, onceOf, partOf } from './routinesOf.ts';
import { SEEN } from './seen.ts';
import { sightOf } from './sight.ts';

const MOST = 9999;
type Row = Record<string, unknown>;
type Found = Happened & { at: string };
const text = (value: unknown) => (value === null ? null : String(value));

/** What has been recorded, about one Item or Routine or the whole Household. It changes nothing. */
export function registerHistory(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  const { meaning } = changesTo(db, now);
  app.get<{ Querystring: { of?: string; most?: number } }>(
    '/api/households/:householdId/history',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: { of: { type: 'string' }, most: { type: 'string', pattern: '^\\d{1,4}$' } },
        },
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const { of } = request.query;
      const most = Math.min(MOST, Number(request.query.most ?? 30));
      const id = of && meaning(request, of);
      if (id && !subjects(db, household, now()).has(id)) {
        return reply.code(404).send({ error: 'not_found' } satisfies ApiError);
      }
      return reply.send(historyOf(db, person.id, household, now(), most, id));
    },
  );
}

/** Only what this Person can see, so nothing about the rest is found below. */
export function subjects(db: Db, household: Seen, now: Date): Map<string, Subject> {
  const sees = sightOf(db, household.id, household.viewer, now);
  const items = db
    .prepare(
      `SELECT id, name, removed_at, only_for,
         (SELECT value FROM item_answer WHERE item_id = item.id AND question = 'kind') AS kind,
         (SELECT value FROM item_answer WHERE item_id = item.id AND question = 'unit') AS unit
       FROM item WHERE household_id = ? AND ${SEEN}`,
    )
    .all(household.id, household.viewer)
    .filter((row) => row.only_for !== null || sees(String(row.id)))
    .map(
      (row): Subject => ({
        id: String(row.id),
        name: String(row.name),
        kind: row.kind === 'service' ? 'service' : 'buy',
        unit: text(row.unit),
        removed: row.removed_at !== null,
        ...(row.only_for !== null && { justMe: true as const }),
      }),
    );
  const routines = db
    .prepare(
      `SELECT id, name, removed_at, only_for FROM routine WHERE household_id = ? AND ${SEEN}`,
    )
    .all(household.id, household.viewer)
    .filter((row) => row.only_for !== null || sees(String(row.id)))
    .map(
      (row): Subject => ({
        id: String(row.id),
        name: String(row.name),
        kind: 'routine',
        unit: null,
        removed: row.removed_at !== null,
        ...(row.only_for !== null && { justMe: true as const }),
      }),
    );
  return new Map([...items, ...routines].map((one) => [one.id, one]));
}

export function historyOf(
  db: Db,
  personId: string,
  household: Seen,
  now: Date,
  most: number,
  of?: string,
): History {
  const known = subjects(db, household, now);
  const dayOf = (at: unknown) => todayIn(household.timeZone, new Date(String(at)));
  const rows = (sql: string) => db.prepare(sql).all(household.id);
  const found: Found[] = [];
  const about = (row: Row, id: unknown = row.item_id) => {
    const subject = known.get(String(id));
    return subject && (!of || subject.id === of) ? { id: String(row.id), of: subject } : undefined;
  };

  for (const row of rows(
    `SELECT running_low.*, reporter.name AS by_name, getter.name AS got_name,
       EXISTS (SELECT 1 FROM item_order
         WHERE low_id = running_low.id AND item_order.undone_at IS NULL)
         OR unaware_got IS NOT NULL AS by_order
     FROM running_low JOIN item ON item.id = item_id
     JOIN person AS reporter ON reporter.id = reported_by
     LEFT JOIN person AS getter ON getter.id = got_by
     WHERE household_id = ? AND undone_at IS NULL`,
  )) {
    const base = about(row);
    if (!base) continue;
    const got = row.got_at !== null && !row.by_order && !row.not_got;
    found.push({
      ...base,
      kind: 'low',
      at: String(row.reported_at),
      day: String(row.noticed_on),
      by: String(row.by_name),
      gotOn: got ? dayOf(row.got_at) : null,
      gotBy: got ? text(row.got_name) : null,
      yours: yoursOf(db, personId, 'low', row),
    });
  }

  const facts = factsOf(db, household.id);
  const others = new Map<string, Record<string, string>>();
  for (const { order_id, what, name } of rows(
    `SELECT order_id, what, person.name FROM order_fact
     JOIN item_order ON item_order.id = order_id JOIN item ON item.id = item_id
     JOIN person ON person.id = set_by
     WHERE household_id = ? AND value IS NOT NULL AND set_by <> ordered_by`,
  )) {
    others.set(String(order_id), { ...others.get(String(order_id)), [String(what)]: String(name) });
  }
  const fixes = rows(
    `SELECT about, edits, fixed_at, person.name FROM fix JOIN person ON person.id = fixed_by
     WHERE household_id = ? AND kind = 'dates' AND undone_at IS NULL ORDER BY fix.rowid DESC`,
  );
  for (const row of rows(
    `SELECT item_order.*, orderer.name AS by_name, arriver.name AS arrived_name
     FROM item_order JOIN item ON item.id = item_id
     JOIN person AS orderer ON orderer.id = ordered_by
     LEFT JOIN person AS arriver ON arriver.id = arrived_by
     WHERE household_id = ? AND undone_at IS NULL`,
  )) {
    const base = about(row);
    if (!base) continue;
    const [orderedOn, arrivedOn] = [String(row.ordered_on), text(row.arrived_on)];
    const arrived = row.arrived_at !== null;
    // Not one about an arrival that was taken back, and said again since.
    const fixed = fixes.find(
      ({ about, edits, fixed_at }) =>
        about === row.id &&
        (!String(edits).includes('"arrived_on"') ||
          orJustAfter(new Date(String(fixed_at))) >= String(row.arrived_at)),
    );
    found.push({
      ...base,
      kind: 'order',
      at: String(row.arrived_at ?? row.ordered_at),
      day: arrivedOn ?? (arrived ? dayOf(row.arrived_at) : orderedOn),
      by: String(row.by_name),
      orderedOn,
      arrived,
      arrivedOn,
      arrivedBy: text(row.arrived_name),
      fixedBy: text(fixed?.name ?? null),
      got: row.got === 1,
      yours: yoursOf(db, personId, 'order', row),
      ...facts.get(String(row.id)),
      ...(others.has(String(row.id)) && { saidBy: others.get(String(row.id)) }),
    });
  }

  for (const row of rows(
    `SELECT supply_check.*, person.name AS by_name FROM supply_check
     JOIN item ON item.id = item_id JOIN person ON person.id = said_by
     WHERE household_id = ? AND undone_at IS NULL`,
  )) {
    const base = about(row);
    if (!base) continue;
    const [day, by] = [String(row.said_on), String(row.by_name)];
    const yours = yoursOf(db, personId, 'left', row);
    const said = { ...base, at: String(row.said_at), day, by, yours };
    if (row.halves === null) {
      found.push({ ...said, kind: 'left', until: addDays(day, Number(row.days)) });
    } else {
      found.push({ ...said, kind: 'count', halves: Number(row.halves) });
    }
  }

  for (const row of rows(
    `SELECT held_up.*, person.name AS by_name FROM held_up
     JOIN item ON item.id = item_id JOIN person ON person.id = said_by
     WHERE household_id = ? AND undone_at IS NULL AND until_on IS NOT NULL`,
  )) {
    const base = about(row);
    if (!base) continue;
    found.push({
      ...base,
      kind: 'heldUp',
      at: String(row.said_at),
      day: dayOf(row.said_at),
      by: String(row.by_name),
      until: String(row.until_on),
      unsure: row.unsure === 1,
      why: text(row.why),
    });
  }

  for (const what of ['item', 'routine'] as const) {
    // One added by mistake and undone was never really there.
    const undone =
      what === 'item'
        ? `AND NOT EXISTS (SELECT 1 FROM running_low
             WHERE item_id = item.id AND added_item = 1 AND undone_at = item.removed_at)`
        : '';
    for (const row of rows(
      `SELECT ${what}.id, removed_at, person.name AS by_name
       FROM ${what} JOIN person ON person.id = removed_by
       WHERE household_id = ? AND removed_at IS NOT NULL ${undone}`,
    )) {
      const base = about(row, row.id);
      if (!base) continue;
      const at = String(row.removed_at);
      found.push({ ...base, kind: 'removed', at, day: dayOf(at), by: String(row.by_name) });
    }
  }

  for (const subject of known.values()) {
    if (subject.kind !== 'routine' || (of && subject.id !== of)) continue;
    found.push(...routineDays(db, personId, household, now, subject, of !== undefined));
  }

  found.sort(newestFirst);
  return {
    happened: found.slice(0, most).map(({ at, ...one }) => one),
    more: found.length > most,
  };
}

/** Every day each Routine came round, and whether anyone said it was done. */
export function cameRoundIn(db: Db, personId: string, household: Seen, now: Date): CameRound[] {
  return [...subjects(db, household, now).values()]
    .filter(({ kind }) => kind === 'routine')
    .map((of) => ({
      of: { id: of.id, name: of.name },
      days: routineDays(db, personId, household, now, of, true)
        .flatMap((one) => (one.kind === 'day' ? [one] : []))
        .map(({ day, doneBy }) => ({ day, done: doneBy.length > 0 }))
        .sort((a, b) => b.day.localeCompare(a.day)),
    }));
}

/** Each day it was Done and, if `all`, each it came round and nobody said. */
function routineDays(
  db: Db,
  personId: string,
  household: Household,
  now: Date,
  of: Subject,
  all: boolean,
): Found[] {
  const rows = (sql: string) => db.prepare(sql).all(of.id);
  const routine = db.prepare('SELECT * FROM routine WHERE id = ?').get(of.id);
  if (!routine) return [];
  const clock = clockIn(household.timeZone, now);
  const parts = rows('SELECT * FROM routine_part WHERE routine_id = ? ORDER BY set_at, rowid').map(
    partOf,
  );
  const once = rows('SELECT * FROM routine_once WHERE routine_id = ?').map(onceOf);
  const done = new Map<DateOnly, { by: string[]; at: string }>();
  const byOthers = new Set<DateOnly>();
  for (const row of rows(
    `SELECT on_date, done_at, done_by, person.name FROM routine_done JOIN person ON person.id = done_by
     WHERE routine_id = ? AND undone_at IS NULL ORDER BY done_at`,
  )) {
    if (row.done_by !== personId) byOthers.add(String(row.on_date));
    const by = done.get(String(row.on_date))?.by ?? [];
    const names = by.includes(String(row.name)) ? by : [...by, String(row.name)];
    done.set(String(row.on_date), { by: names, at: String(row.done_at) });
  }
  const away = rows('SELECT * FROM routine_away WHERE routine_id = ? AND undone_at IS NULL').map(
    awayOf,
  );
  const starts = [...parts.map(({ startsOn }) => startsOn), ...once.map(({ to }) => to)].sort();
  const last = [clock.today, ...done.keys()].sort().at(-1) ?? clock.today;
  const came = starts[0] ? occurrences({ parts, once }, starts[0], last) : [];
  const removed = text(routine.removed_at);
  const ended = removed && todayIn(household.timeZone, new Date(removed));
  const cutOff = text(routine.cut_off);
  const days = routine.remind_days_before;
  const remind = days === null ? null : { daysBefore: Number(days), at: text(routine.remind_at) };
  const current = dueNow({ parts, once, away, remind, cutOff, done: [...done.keys()] }, clock)?.on;
  const say = (day: DateOnly, those: Part[], was: DateOnly | null): Found => ({
    id: `${of.id} ${day}`,
    of,
    kind: 'day',
    day,
    at: done.get(day)?.at ?? '',
    parts: partNames(those),
    was,
    doneBy: done.get(day)?.by ?? [],
    yours: done.has(day) && !byOthers.has(day) ? ['it'] : [],
  });
  const each = came
    .filter(({ on }) => {
      if (done.has(on)) return true;
      // One still for doing isn't history yet.
      if (!all || (ended && on >= ended) || isAway({ away }, on)) return false;
      if (!removed && on === current) return false;
      return on < clock.today || (on === clock.today && isOver({ cutOff }, on, clock));
    })
    .map(({ on, parts: those, was }) => say(on, those, was ?? null));
  // Done on a day it no longer comes round, because the pattern has since been changed.
  const others = [...done.keys()].filter((day) => !came.some(({ on }) => on === day));
  return [...each, ...others.map((day) => say(day, [], null))];
}
