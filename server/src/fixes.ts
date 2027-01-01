import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError } from '../../shared/src/api.ts';
import type { Fix } from '../../shared/src/changes.ts';
import { type DateOnly, isDate, todayIn } from '../../shared/src/dates.ts';
import { sameThing } from '../../shared/src/emoji.ts';
import { cleanName, sameName } from '../../shared/src/names.ts';
import { dealsWith } from '../../shared/src/onItsWay.ts';
import { arrivedAbout } from '../../shared/src/supply.ts';
import { acting, address, body, type Seen, text, USE } from './auth.ts';
import { ago, changesTo, id, NOT_REPORTED_SINCE, orJustAfter } from './changes.ts';
import { type Db, transaction } from './db.ts';
import { backToTwo, FINISHED, wouldClash } from './finished.ts';
import { yoursOf } from './own.ts';
import { ranOutOf } from './ranOut.ts';
import { nextFor, settle, unawareOf } from './sameGot.ts';
import { partIfSeenApart } from './seen.ts';
import { sightOf } from './sight.ts';

type Value = string | number | null;
type Values = Record<string, Value>;
/** One row as it was, and as the correction left it. */
interface Edit {
  table: string;
  id: string;
  was: Values;
  now: Values;
}

type Row = Record<string, unknown>;
interface Standing {
  order: number;
  id: string;
  about: string;
  kind: string;
  edits: Edit[];
  at: string;
}
/** Two days of one Routine are corrected separately. */
const keyOf = (fix: Fix) => (fix.kind === 'notDone' ? `notDone ${fix.on}` : fix.kind);

const RECORDS = {
  low: 'running_low',
  order: 'item_order',
  left: 'supply_check',
  ranOut: 'supply_check',
} as const;
const KEPT = ['item', 'routine'] as const;
/** Nothing newer says how much there was, so a report can still be the latest word. */
const NOTHING_SINCE = `NOT EXISTS (SELECT 1 FROM supply_check
    WHERE item_id = running_low.item_id AND undone_at IS NULL AND said_at > ?1)
  AND NOT EXISTS (SELECT 1 FROM item_order
    WHERE item_id = running_low.item_id AND undone_at IS NULL AND arrived_at > ?1)`;

class Refusal extends Error {}

/**
 * A Done sent late counts only once nobody still says, since then, that it wasn't. Someone who can't
 * change things says so only of their own.
 */
export function settleDone(
  db: Db,
  done: { id: string; routineId: string; on: DateOnly; at: Date },
): void {
  let was: Value = null;
  for (const { id: fixId, edits, fixed_at } of db
    .prepare(
      `SELECT id, edits, fixed_at FROM fix WHERE about = ? AND kind = ? AND undone_at IS NULL
         AND fixed_at > ? AND (
           fixed_by = (SELECT done_by FROM routine_done WHERE id = ?)
           OR NOT EXISTS (SELECT 1 FROM household_person
             WHERE household_id = fix.household_id AND person_id = fixed_by AND can_change = 0)
         ) ORDER BY rowid`,
    )
    .all(done.routineId, keyOf({ kind: 'notDone', on: done.on }), orJustAfter(done.at), done.id)) {
    const now = { undone_at: String(fixed_at) };
    const edit: Edit = { table: 'routine_done', id: done.id, was: { undone_at: was }, now };
    db.prepare('UPDATE fix SET edits = ? WHERE id = ?').run(
      JSON.stringify([...JSON.parse(String(edits)), edit]),
      String(fixId),
    );
    db.prepare('UPDATE routine_done SET undone_at = ? WHERE id = ?').run(now.undone_at, done.id);
    was = now.undone_at;
  }
}

/** Putting right something recorded wrongly. What it said before, and who corrected it, are kept. */
export function registerFixes(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  const path = '/api/households/:householdId/fixes/:fixId';
  const { answer, before, meaning } = changesTo(db, now);

  function orRefused(reply: FastifyReply, work: () => FastifyReply) {
    try {
      return work();
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      const status = error.message === 'cannot_change' ? 403 : 400;
      return reply.code(status).send({ error: error.message } satisfies ApiError);
    }
  }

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

  /** By something else that the same people see. */
  const nameUsed = (table: string, household: Seen, name: string, except: string) => {
    const sees = sightOf(db, household.id, household.viewer, now());
    return db
      .prepare(
        `SELECT id, name, only_for FROM ${table} WHERE household_id = ? AND removed_at IS NULL
           AND only_for IS (SELECT only_for FROM ${table} WHERE id = ?)
           ${table === 'item' ? `AND NOT ${FINISHED}` : ''}`,
      )
      .all(household.id, except)
      .some(
        (other) =>
          other.id !== except &&
          sameThing(String(other.name), name) &&
          (other.only_for !== null || sees(String(other.id))),
      );
  };

  const get = (table: string, rowId: string) =>
    db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(rowId);

  /** Takes back that a report was dealt with. If more is known since, only that isn't known. */
  function reopen(lowId: string, since: string): Edit | undefined {
    const open = db
      .prepare(
        `SELECT 1 FROM running_low WHERE id = ?2 AND ${NOTHING_SINCE} AND ${NOT_REPORTED_SINCE}`,
      )
      .get(since, lowId);
    return edit(
      'running_low',
      lowId,
      open
        ? { got_at: null, got_by: null, not_got: 0, unaware_got: null }
        : { got_at: since, not_got: 1, unaware_got: null },
    );
  }

  /** With what dealt with a report gone, something else got since may have. If not, it is open again. */
  function release(lowId: string, since: string): (Edit | undefined)[] {
    const next = nextFor(db, lowId);
    if (!next) return [reopen(lowId, since)];
    return [
      next.low_id === lowId ? undefined : edit('item_order', String(next.id), { low_id: lowId }),
      edit('running_low', lowId, {
        got_at: String(next.arrived_at),
        got_by: String(next.arrived_by),
        not_got: 0,
        unaware_got: null,
      }),
    ];
  }

  /** With what was newer gone, an earlier report may be the latest word again. */
  function reopenLast(itemId: string): Edit | undefined {
    const low = db
      .prepare(
        `SELECT id, got_at FROM running_low WHERE item_id = ? AND undone_at IS NULL
         ORDER BY reported_at DESC, rowid DESC LIMIT 1`,
      )
      .get(itemId);
    const lost = low && get('running_low', String(low.id))?.not_got === 1;
    if (!lost) return undefined;
    const found = reopen(String(low.id), String(low.got_at));
    return found?.now.not_got === 0 ? found : undefined;
  }

  /** An arrival on another day may deal with a different report, or none. */
  function relink(order: Row, arrivedOn: string | null): (Edit | undefined)[] {
    const orderId = String(order.id);
    const low = order.low_id === null ? undefined : get('running_low', String(order.low_id));
    if (low) {
      if (dealsWith(arrivedOn, String(low.noticed_on))) return [];
      return [
        edit('item_order', orderId, { low_id: null }),
        ...(low.got_by === order.arrived_by
          ? release(String(low.id), String(order.arrived_at))
          : []),
      ];
    }
    const open = db
      .prepare(
        `SELECT id, noticed_on FROM running_low WHERE item_id = ? AND got_at IS NULL
           AND undone_at IS NULL AND reported_at <= ?`,
      )
      .get(String(order.item_id), String(order.arrived_at));
    if (!open || !dealsWith(arrivedOn, String(open.noticed_on))) return [];
    return [
      edit('item_order', orderId, { low_id: String(open.id) }),
      edit('running_low', String(open.id), {
        got_at: String(order.arrived_at),
        got_by: order.arrived_by as Value,
      }),
    ];
  }

  /** About when it arrived, if nobody is sure. It follows from the rest, so it is never put back. */
  function estimateArrival(orderId: string, timeZone: string) {
    const order = db
      .prepare(
        `SELECT item_order.*, lead_days,
           (SELECT noticed_on FROM running_low WHERE id = low_id) AS noticed_on
         FROM item_order JOIN item ON item.id = item_id
         WHERE item_order.id = ? AND arrived_at IS NOT NULL`,
      )
      .get(orderId);
    if (!order) return;
    const about = arrivedAbout(
      {
        orderedOn: String(order.ordered_on),
        expectedOn: order.expected_on === null ? null : String(order.expected_on),
      },
      null,
      todayIn(timeZone, new Date(String(order.arrived_at))),
      order.lead_days === null ? null : Number(order.lead_days),
      order.noticed_on === null ? undefined : String(order.noticed_on),
    );
    db.prepare('UPDATE item_order SET arrived_about = ? WHERE id = ?').run(
      order.arrived_on === null ? about : null,
      orderId,
    );
  }

  /** Corrections that still stand, oldest first. */
  const standing = (householdId: string): Standing[] =>
    db
      .prepare(
        `SELECT rowid, id, about, kind, edits, fixed_at FROM fix
         WHERE household_id = ? AND undone_at IS NULL ORDER BY rowid`,
      )
      .all(householdId)
      .map((row) => ({
        order: Number(row.rowid),
        id: String(row.id),
        about: String(row.about),
        kind: String(row.kind),
        edits: JSON.parse(String(row.edits)),
        at: String(row.fixed_at),
      }));

  /**
   * What it changes, the thing itself first. Undefined if there is no such thing in this Household,
   * and null if something newer stands.
   */
  function apply(
    request: FastifyRequest,
    about: string,
    fix: Fix,
    at: Date,
  ): Edit[] | null | undefined {
    const { person, household } = acting(request);
    const undone = { undone_at: at.toISOString(), undone_by: person.id };
    const newer = (time: unknown) => time !== null && String(time) > orJustAfter(at);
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
        if (order.undone_at !== null) return null;
        const today = todayIn(household.timeZone, at);
        const arrived = order.arrived_at !== null;
        const orderedOn = fix.orderedOn ?? String(order.ordered_on);
        const arrivedOn = fix.arrivedOn === undefined ? order.arrived_on : fix.arrivedOn;
        const said = arrived ? todayIn(household.timeZone, new Date(String(order.arrived_at))) : '';
        const latest = arrived ? String(arrivedOn ?? said) : today;
        // One sent late may be from before it arrived.
        const ahead = latest > today && latest > said;
        if (!isDate(orderedOn) || !isDate(latest) || orderedOn > latest || ahead) {
          throw new Refusal('not_a_date');
        }
        const values: Values = {
          ...(fix.orderedOn && { ordered_on: orderedOn }),
          ...(arrived && fix.arrivedOn !== undefined && { arrived_on: fix.arrivedOn }),
        };
        // Expected on another day now, so it may be worth asking again.
        if (!arrived) db.prepare('DELETE FROM arrival_question WHERE order_id = ?').run(about);
        if (Object.keys(values).length === 0) return null;
        return all(
          edit('item_order', about, values),
          ...('arrived_on' in values ? relink(order, fix.arrivedOn ?? null) : []),
        );
      }
      case 'notSo': {
        const table = RECORDS[fix.what];
        const row = own(table);
        if (!row) return undefined;
        if (newer(row.arrived_at ?? null) || newer(row.got_at ?? null)) return null;
        const already = row.undone_at !== null;
        // A One-off that wasn't done after all comes back.
        if (table !== 'supply_check' && wouldClash(db, String(row.item_id), household, now())) {
          throw new Refusal('name_used');
        }
        // There is some after all, whoever else had said so by then.
        const same = fix.what === 'ranOut' ? ranOutOf(db, household.id).saidWith(about) : [];
        const edits = [about, ...same.filter((one) => one !== about)]
          .filter((one) => one === about || !newer(get(table, one)?.said_at))
          .map((one) => edit(table, one, undone));
        const low = row.low_id ? get('running_low', String(row.low_id)) : undefined;
        // If someone else said they got it, that stands.
        if (low && !already && low.got_by === row.arrived_by) {
          edits.push(...release(String(low.id), String(row.arrived_at)));
        }
        // And any reported by someone who didn't know of it.
        for (const { id: lowId, got_at } of already ? [] : unawareOf(db, about)) {
          edits.push(...release(String(lowId), String(got_at)));
        }
        if (fix.what !== 'low' && !already) edits.push(reopenLast(String(row.item_id)));
        return all(...edits);
      }
      case 'notDone': {
        if (kept?.table !== 'routine') return undefined;
        const rows = db
          .prepare(
            'SELECT id FROM routine_done WHERE routine_id = ? AND on_date = ? AND undone_at IS NULL AND done_at <= ?',
          )
          .all(about, fix.on, orJustAfter(at))
          .map((row) => String(row.id));
        // Said by two People, it takes both to take it back.
        const before = standing(household.id)
          .filter((one) => one.about === about && one.kind === keyOf(fix))
          .flatMap((one) => one.edits.map((past) => past.id));
        return all(
          ...[...new Set([...rows, ...before])].map((row) =>
            edit('routine_done', row, { undone_at: at.toISOString() }),
          ),
        );
      }
      case 'rename': {
        if (!kept) return undefined;
        const name = cleanName(fix.name);
        if (!name) throw new Refusal('no_name');
        if (!sameName(name, String(kept.row?.name)) && nameUsed(kept.table, household, name, about))
          throw new Refusal('name_used');
        return all(edit(kept.table, about, { name }));
      }
      case 'bringBack': {
        if (!kept) return undefined;
        const { table, row } = kept;
        if (!row || newer(row.removed_at)) return null;
        if (backToTwo(db, table, { id: about }, household, now())) {
          throw new Refusal('name_used');
        }
        const edits = all(
          edit(table, about, { removed_at: null, removed_by: null }),
          table === 'routine' && row.removed_at !== null
            ? wasAway(about, String(row.removed_at), at, household.timeZone)
            : undefined,
        );
        partIfSeenApart(db, about, todayIn(household.timeZone, now()), now());
        return edits;
      }
    }
  }

  /** Whether that check is why it now says it has run out, or was until someone else took it back. */
  function isNone(check: Row, householdId: string): boolean {
    if (Number(check.halves ?? check.days) !== 0) return false;
    if (check.undone_at !== null) return true;
    const ranOut = ranOutOf(db, householdId);
    const now = ranOut.before(String(check.item_id));
    return now !== undefined && ranOut.saidWith(now.id).includes(String(check.id));
  }

  /** Whether they recorded what this corrects themselves, which needs no permission. */
  function isTheirs(
    { person, household: { id: householdId } }: ReturnType<typeof acting>,
    about: string,
    fix: Fix,
  ): boolean {
    const personId = person.id;
    switch (fix.kind) {
      case 'dates': {
        const order = get('item_order', about);
        const yours = order ? yoursOf(db, personId, 'order', order) : [];
        return (
          (fix.orderedOn === undefined || yours.includes('ordered')) &&
          (fix.arrivedOn === undefined || yours.includes('arrived'))
        );
      }
      case 'notSo': {
        const what = fix.what === 'ranOut' ? 'left' : fix.what;
        const row = get(RECORDS[fix.what], about);
        // Anyone who can say how much is left can say that there is some, while it says there is none.
        if (fix.what === 'ranOut' && row && isNone(row, householdId)) return true;
        return row !== undefined && yoursOf(db, personId, what, row).includes('it');
      }
      case 'notDone':
        return !db
          .prepare(
            `SELECT 1 FROM routine_done
             WHERE routine_id = ? AND on_date = ? AND undone_at IS NULL AND done_by <> ?`,
          )
          .get(about, fix.on, personId);
      default:
        return false;
    }
  }

  /** While a Routine was removed nothing was due and nothing used. */
  function wasAway(routineId: string, removedAt: string, at: Date, timeZone: string) {
    const [from, until] = [todayIn(timeZone, new Date(removedAt)), todayIn(timeZone, at)];
    if (from >= until) return undefined;
    const awayId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO routine_away (id, routine_id, from_on, until_on, removed_at, undone_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(awayId, routineId, from, until, removedAt, at.toISOString());
    return edit('routine_away', awayId, { undone_at: null });
  }

  /**
   * Puts back what one correction changed. Where a later one changed the same thing, that one stands,
   * and takes over what to put back if it is undone too. Refused if it no longer can be, so that what
   * stands always has a name to it.
   */
  function putBack(edits: Edit[], later: Standing[], household: Seen) {
    const changed = new Set<Standing>();
    const heirOf = (one: Edit, name: string) => {
      for (const heir of later) {
        const same = heir.edits.find(
          ({ table, id: rowId, was }) => table === one.table && rowId === one.id && name in was,
        );
        if (same) return { heir, same };
      }
      return undefined;
    };
    /** Whether anything came of it. */
    function put(one: Edit): boolean {
      const values: Values = {};
      for (const [name, was] of Object.entries(one.was)) {
        const found = heirOf(one, name);
        // Something else was recorded between the two.
        if (found && found.same.was[name] !== one.now[name]) return false;
        if (found) {
          found.same.was[name] = was;
          changed.add(found.heir);
        } else values[name] = was;
      }
      const row = get(one.table, one.id);
      const names = Object.keys(values);
      if (names.length === 0) return true;
      if (!row || names.some((name) => row[name] !== one.now[name])) return false;
      if (!fits(one, { ...row, ...values }, household)) return false;
      return edit(one.table, one.id, values) !== undefined;
    }
    const [first, ...rest] = edits;
    const taken = first && Object.keys(first.was).map((name) => heirOf(first, name));
    const heir = taken?.[0]?.heir;
    if (!first) return;
    if (!put(first)) throw new Refusal('newer_since');
    for (const one of rest) {
      const shared = Object.keys(one.was).some((name) => heirOf(one, name));
      // What followed from it still does, for as long as the later one stands.
      if (heir && taken.every(Boolean) && !shared) {
        heir.edits.push(one);
        changed.add(heir);
      } else put(one);
    }
    for (const { id: heirId, edits: now } of changed) {
      db.prepare('UPDATE fix SET edits = ? WHERE id = ?').run(JSON.stringify(now), heirId);
    }
  }

  /** Whether a row would still make sense with what has been recorded since. */
  function fits(one: Edit, row: Row, household: Seen): boolean {
    if (one.table === 'item_order') {
      if (row.arrived_at === null) return row.arrived_on === null;
      return row.arrived_on === null || String(row.ordered_on) <= String(row.arrived_on);
    }
    if (!('name' in one.was) || row.removed_at !== null) return true;
    if (one.table !== 'item' && one.table !== 'routine') return true;
    const back = { id: one.id, name: String(row.name) };
    return !backToTwo(db, one.table, back, household, now());
  }

  app.put<{ Params: { fixId: string }; Body: { about: string; fix: Fix; ago: number } }>(
    path,
    {
      config: { ...USE, makes: { fixId: 'fix' } },
      schema: { ...body({ about: text(80), fix: FIX, ago }), ...address({ fixId: id }) },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const { fixId } = request.params;
      const { fix } = request.body;
      const at = before(request.body.ago);
      const about = meaning(request, request.body.about);
      return orRefused(reply, () => {
        const found = transaction(db, () => {
          // Sent again.
          if (db.prepare('SELECT 1 FROM fix WHERE id = ?').get(fixId)) return true;
          // Late: a newer correction of the same thing stands.
          const settled = standing(household.id).some(
            (one) =>
              one.about === about &&
              one.kind === keyOf(fix) &&
              one.at > orJustAfter(at) &&
              (fix.kind !== 'dates' ||
                one.edits.some(
                  ({ now }) =>
                    ('ordered_on' in now && fix.orderedOn) ||
                    ('arrived_on' in now && fix.arrivedOn !== undefined),
                )),
          );
          if (settled) return true;
          if (!household.canChange && !isTheirs(acting(request), about, fix)) {
            throw new Refusal('cannot_change');
          }
          const edits = apply(request, about, fix, at);
          if (!edits) return edits === null;
          if (fix.kind === 'dates') estimateArrival(about, household.timeZone);
          db.prepare(
            `INSERT INTO fix (id, household_id, about, kind, edits, fixed_at, fixed_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            fixId,
            household.id,
            about,
            keyOf(fix),
            JSON.stringify(edits),
            at.toISOString(),
            person.id,
          );
          return true;
        });
        return answer(request, reply, found);
      });
    },
  );

  /** Puts back what the Person's own correction changed, where nothing has changed it since. */
  app.delete<{ Params: { fixId: string }; Body: { ago: number } }>(
    path,
    {
      config: USE,
      schema: { ...body({ ago }), ...address({ fixId: id }) },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const undo = () => {
        const all = standing(household.id);
        const fix = all.find(({ id: known }) => known === request.params.fixId);
        const whole = fix?.kind === 'rename' || fix?.kind === 'bringBack';
        if (whole && !household.canChange) throw new Refusal('cannot_change');
        const undone = db
          .prepare(
            `UPDATE fix SET undone_at = ? WHERE id = ? AND household_id = ? AND fixed_by = ?
               AND undone_at IS NULL`,
          )
          .run(
            before(request.body.ago).toISOString(),
            request.params.fixId,
            household.id,
            person.id,
          );
        if (!fix || undone.changes === 0) return;
        const later = all.filter(({ order }) => order > fix.order);
        putBack(fix.edits, later, household);
        if (fix.kind === 'dates') estimateArrival(fix.about, household.timeZone);
        const of = get('item_order', fix.about) ?? get('running_low', fix.about);
        if (of) settle(db, String(of.item_id), household.timeZone);
      };
      return orRefused(reply, () => {
        transaction(db, undo);
        return answer(request, reply, true);
      });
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
    {
      ...kindOf('dates'),
      properties: {
        kind: { const: 'dates' },
        orderedOn: day,
        arrivedOn: { ...day, nullable: true },
      },
    },
    kindOf('notSo', { what: { enum: Object.keys(RECORDS) } }),
    kindOf('notDone', { on: day }),
    kindOf('rename', { name: text(60) }),
    kindOf('bringBack'),
  ],
};
