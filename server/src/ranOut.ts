import type { DateOnly } from '../../shared/src/dates.ts';
import type { Db } from './db.ts';

// When something ran out, from someone having said there was none left. Worked out, so putting right or
// undoing anything around it leaves it as it should be.

interface Said {
  at: string;
  /** Missing where it was got, or some was left after all. */
  ranOut?: { id: string; on: DateOnly };
  /** The day an order came. One that came before it ran out is what ran out. */
  came?: DateOnly;
}
export interface RanOut {
  /** What it had run out of just before then, since it was last got. The first to say so gives the day. */
  before: (itemId: string, at?: string) => { id: string; on: DateOnly } | undefined;
  /** A report made once it had run out, or a check since replaced, says nothing about how much there was. */
  isBeside: (recordId: string) => boolean;
  /** Every time it was said, of the time that this was. */
  saidWith: (checkId: string) => string[];
}

/** In all of a Household, with what is no longer kept track of. */
export function ranOutOf(db: Db, householdId: string): RanOut {
  const said = new Map<string, Said[]>();
  const add = (item: unknown, one: Said) => {
    const all = said.get(String(item));
    if (all) all.push(one);
    else said.set(String(item), [one]);
  };
  const rows = (sql: string) => db.prepare(sql).all(householdId);
  // One that is a service is due, not used up.
  const kept = `JOIN item ON item.id = item_id WHERE household_id = ? AND undone_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM item_answer
      WHERE item_id = item.id AND question = 'kind' AND value = 'service')`;
  for (const row of rows(
    `SELECT supply_check.id, item_id, said_on, said_at, days, halves FROM supply_check ${kept}`,
  )) {
    const none = Number(row.halves ?? row.days) === 0;
    const at = String(row.said_at);
    add(
      row.item_id,
      none ? { at, ranOut: { id: String(row.id), on: String(row.said_on) } } : { at },
    );
  }
  for (const row of rows(`SELECT item_id, arrived_at, arrived_on FROM item_order ${kept}`)) {
    if (row.arrived_at === null) continue;
    const came = row.arrived_on === null ? {} : { came: String(row.arrived_on) };
    add(row.item_id, { at: String(row.arrived_at), ...came });
  }
  const lows = rows(
    `SELECT running_low.id, item_id, reported_at, some_left_at, got_at, not_got,
       EXISTS (SELECT 1 FROM item_order WHERE low_id = running_low.id AND item_order.undone_at IS NULL)
         OR unaware_got IS NOT NULL AS by_order
     FROM running_low ${kept}`,
  );
  for (const row of lows) {
    // One its order dealt with is counted as that order.
    if (row.got_at !== null && !row.not_got && !row.by_order) {
      add(row.item_id, { at: String(row.got_at) });
    }
    if (row.some_left_at !== null) add(row.item_id, { at: String(row.some_left_at) });
  }

  const beside = new Set<string>();
  /** Of each, the first to say so. */
  const first = new Map<string, string>();
  for (const all of said.values()) {
    all.sort((a, b) => a.at.localeCompare(b.at));
    all.forEach((one, n) => {
      const last = all[n - 1]?.ranOut;
      if (one.ranOut && last) {
        // Said again, it is still from the first time.
        beside.add(one.ranOut.id);
        first.set(one.ranOut.id, last.id);
        one.ranOut = last;
      } else if (last && one.came && one.came < last.on) {
        one.ranOut = last;
      } else if (one.ranOut) first.set(one.ranOut.id, one.ranOut.id);
    });
  }
  const before: RanOut['before'] = (itemId, at) =>
    said.get(itemId)?.findLast((one) => !at || one.at < at)?.ranOut;
  for (const row of lows) {
    const [from, set] = [String(row.reported_at), row.some_left_at];
    if (set === null && before(String(row.item_id), from)) beside.add(String(row.id));
    if (set === null) continue;
    // There was some after all, and how long that lasts is counted from when it was noticed.
    const wrong = before(String(row.item_id), String(set));
    if (wrong) beside.add(wrong.id);
  }
  return {
    before,
    isBeside: (recordId) => beside.has(recordId),
    saidWith: (checkId) =>
      [...first].filter(([, of]) => of === first.get(checkId)).map(([id]) => id),
  };
}
