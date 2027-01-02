import { readLasted } from '../../shared/src/answers.ts';
import type { Everything, Item, Person } from '../../shared/src/api.ts';
import {
  changesFrom,
  countOn,
  inUse,
  settle,
  type Use,
  usesOf,
} from '../../shared/src/counting.ts';
import { addDays, type DateOnly, daysFrom, todayIn } from '../../shared/src/dates.ts';
import { stillMatters } from '../../shared/src/heldUp.ts';
import { shareOf } from '../../shared/src/much.ts';
import { sameName } from '../../shared/src/names.ts';
import { type Facts, latest, type Past, ranOutFirst } from '../../shared/src/past.ts';
import type { Away } from '../../shared/src/routines.ts';
import { FIRST_LASTS_DAYS } from '../../shared/src/runningLow.ts';
import { olderShop } from '../../shared/src/shops.ts';
import { arrivedAbout, type SupplyEvent, supplyFrom } from '../../shared/src/supply.ts';
import { otherProducts } from '../../shared/src/usual.ts';
import type { Db } from './db.ts';
import { FINISHED } from './finished.ts';
import { type RanOut, ranOutOf } from './ranOut.ts';
import { awayOf, onceOf, partOf, portionOf, routinesOf } from './routinesOf.ts';
import { type Home, SEEN, usedByOthers } from './seen.ts';
import { seesAll, sharedAmong, sightOf } from './sight.ts';

export function everythingOf(db: Db, household: Home, now: Date): Everything {
  const routines = routinesOf(db, household, now);
  const items = itemsOf(db, household, now, routines);
  const people = peopleIn(db, household.id);
  const used: ReadonlySet<string> =
    people.length > 1 ? usedByOthers(db, household.id, household.viewer) : new Set();
  // Who else sees what is only for those who see everything to know.
  const among = seesAll(db, household.id, household.viewer)
    ? sharedAmong(db, household.id, now)
    : () => ({});
  const marked = <T extends { id: string; justMe?: true }>(one: T): T => ({
    ...one,
    ...(used.has(one.id) && { others: true as const }),
    ...(!one.justMe && among(one.id)),
  });
  return { items: items.map(marked), routines: routines.map(marked), people };
}

const peopleIn = (db: Db, householdId: string): Person[] =>
  db
    .prepare(
      `SELECT person.id, name, sees_all FROM household_person JOIN person ON person.id = person_id
       WHERE household_id = ? ORDER BY person.created_at, name`,
    )
    .all(householdId)
    .map((row) => ({
      id: String(row.id),
      name: String(row.name),
      ...(row.sees_all === 0 && { seesSome: true as const }),
    }));

export const isHere = (db: Db, householdId: string, personId: string): boolean =>
  peopleIn(db, householdId).some(({ id }) => id === personId);

/** From when it was noticed until the day it is Needed by, if someone gave one. */
const lastsDays = (low: Record<string, unknown>) =>
  low.needed_on === null
    ? Number(low.lasts_days)
    : Math.max(0, daysFrom(String(low.noticed_on), String(low.needed_on)));

export function itemsOf(
  db: Db,
  household: Home,
  now: Date,
  routines = routinesOf(db, household, now),
): Item[] {
  const { id: householdId, viewer } = household;
  const sees = sightOf(db, householdId, viewer, now);
  const today = todayIn(household.timeZone, now);
  const ranOut = ranOutOf(db, householdId);
  const events = supplyEvents(db, householdId, ranOut);
  const answered = pastAnswers(db, householdId);
  const takers = everyUse(db, household);
  const facts = factsOf(db, householdId, ranOut);
  const held = heldUpNow(db, householdId);
  const { past, shops, products } = pastOrders(db, household, facts, answered, ranOut);
  function supplyNow(id: string): Item['supply'] {
    const own = takers.get(id) ?? [];
    const supply = supplyFrom(
      events.get(id) ?? [],
      (at) => reallyAt(answered.get(id), at, household.timeZone),
      (at) => own.map((taker) => asOf(taker, at)),
    );
    if (!supply?.count) return supply;
    // Worked out to today, so the phone needn't know what the Routines were like before.
    const uses = own.map((taker) => asOf(taker));
    if (!inUse(uses)) {
      const ends = uses.flatMap(({ portions, away = [], done }) => {
        const gone = away.find(({ until }) => !until);
        const end = gone ? changesFrom(done, gone.from) : today;
        return portions.map(({ until }) => earlier(until, end));
      });
      const last = ends.sort().at(-1) ?? supply.count.on;
      return { ...supply, count: countOn(supply.count, uses, last) };
    }
    const { on, halves } = settle(supply.count, uses, today);
    const gone = own.filter(({ removedAt }) => removedAt).map((taker) => asOf(taker));
    // Done today or early, by a Routine the phone no longer has.
    const last =
      gone
        .flatMap(({ done }) => done)
        .sort()
        .at(-1) ?? '';
    const left = last >= on ? countOn({ on, halves }, gone, addDays(last, 1)).halves : halves;
    return { ...supply, count: { on, halves: left } };
  }
  return db
    .prepare(
      `SELECT item.id, item.name, item.lead_days, item.photo_id, item.only_for,
         low.id AS low_id, low.noticed_on, low.lasts_days, low.needed_on, low.says,
         item_order.id AS order_id, item_order.ordered_on, item_order.expected_on,
         (SELECT lasts_days FROM running_low
          WHERE item_id = item.id AND undone_at IS NULL
          ORDER BY reported_at DESC, rowid DESC LIMIT 1) AS usual_days,
         (SELECT json_group_object(question, value) FROM item_answer
          WHERE item_id = item.id) AS answers,
         (SELECT value FROM item_answer AS said WHERE item_id = item.id AND question = 'assignedOnce'
            AND NOT ${gotBetween('item.id', 'said.set_at')}) AS once
       FROM item
       LEFT JOIN running_low AS low
         ON low.item_id = item.id AND low.got_at IS NULL AND low.undone_at IS NULL
       LEFT JOIN item_order ON item_order.item_id = item.id
         AND item_order.arrived_at IS NULL AND item_order.undone_at IS NULL
       WHERE item.household_id = ? AND item.removed_at IS NULL AND NOT ${FINISHED} AND ${SEEN}
       ORDER BY item.name COLLATE NOCASE, item.created_at, item.id`,
    )
    .all(householdId, viewer)
    .filter((row) => row.only_for !== null || sees(String(row.id)))
    .map((row) => {
      const id = String(row.id);
      const {
        kind = null,
        orderLasts = null,
        lastedFrom,
        pack = null,
        packs = null,
        product,
        usedTo,
        unit = null,
        holds = null,
        soon,
        soonAsked,
        leadKept,
        regular,
        oneOff,
        by,
        nextFrom,
        note,
        barcode,
        topic,
        emoji,
        assigned,
        othersToo,
      } = JSON.parse(String(row.answers));
      return {
        id,
        name: String(row.name),
        leadDays: row.lead_days === null ? null : Number(row.lead_days),
        usualDays: Number(row.usual_days ?? FIRST_LASTS_DAYS),
        kind,
        orderLasts,
        pack,
        packs,
        unit,
        holds,
        uses: usesOf(routines, id),
        supply: supplyNow(id),
        low:
          row.low_id === null
            ? null
            : {
                id: String(row.low_id),
                noticedOn: String(row.noticed_on),
                lastsDays: lastsDays(row),
                ...(row.needed_on !== null && { neededOn: String(row.needed_on) }),
                ...(row.says !== null && { says: JSON.parse(String(row.says)) }),
              },
        ...(held.has(id) && { heldUp: held.get(id) }),
        ...(ranOut.before(id) && { ranOut: ranOut.before(id) }),
        order:
          row.order_id === null
            ? null
            : {
                id: String(row.order_id),
                orderedOn: String(row.ordered_on),
                expectedOn: row.expected_on === null ? null : String(row.expected_on),
                ...facts.get(String(row.order_id)),
              },
        ...(soon && { soon }),
        ...(soonAsked && { soonAsked }),
        ...(leadKept && { leadKept }),
        ...(lastedFrom && { lastedFrom }),
        ...(regular && { regular }),
        ...(oneOff && { oneOff }),
        ...(by && { by }),
        ...(nextFrom && { nextFrom }),
        ...(note && { note }),
        ...(barcode && { barcode }),
        ...(product && { product }),
        ...(usedTo && { usedTo }),
        // Said to be nothing in particular is something someone said.
        ...(typeof topic === 'string' && { topic }),
        ...(emoji && { emoji }),
        ...(assigned && { assigned }),
        ...(row.once !== null && { assignedOnce: String(row.once) }),
        ...(othersToo && { othersToo }),
        ...(row.only_for !== null && { justMe: true as const }),
        ...(row.photo_id !== null && { photo: String(row.photo_id) }),
        ...(past.has(id) && { past: past.get(id) }),
        ...(shops.has(id) && { shop: shops.get(id) }),
        ...(products.has(id) && { products: products.get(id) }),
      };
    });
}

/** That it was got between two times, one way or another. */
const gotBetween = (item: string, from: string, to = "'9999'") => `EXISTS (
  SELECT 1 FROM (
    SELECT arrived_at AS at FROM item_order WHERE item_id = ${item} AND undone_at IS NULL
    UNION ALL SELECT got_at FROM running_low
      WHERE item_id = ${item} AND undone_at IS NULL AND not_got = 0)
  WHERE at > ${from} AND at < ${to})`;

/** What can't be ordered yet, and until when. Worked out, so undoing a Got it brings it back. */
function heldUpNow(db: Db, householdId: string): Map<string, NonNullable<Item['heldUp']>> {
  const latest = db
    .prepare(
      `SELECT held_up.*, person.name FROM held_up JOIN item ON item.id = item_id
       JOIN person ON person.id = said_by
       WHERE household_id = ? AND removed_at IS NULL AND undone_at IS NULL
         AND NOT ${gotBetween('held_up.item_id', 'said_at')}
         AND (low_id IS NULL OR EXISTS (SELECT 1 FROM running_low
           WHERE id = low_id AND got_at IS NULL AND undone_at IS NULL))
       ORDER BY said_at, held_up.rowid`,
    )
    .all(householdId);
  const held = new Map<string, NonNullable<Item['heldUp']>>();
  for (const row of latest) {
    if (row.until_on === null) held.delete(String(row.item_id));
    else {
      held.set(String(row.item_id), {
        id: String(row.id),
        until: String(row.until_on),
        ...(row.unsure === 1 && { unsure: true as const }),
        ...(row.why !== null && { why: String(row.why) }),
        by: { id: String(row.said_by), name: String(row.name) },
        ...(row.low_id !== null && { lowId: String(row.low_id) }),
      });
    }
  }
  return held;
}

/** What has been said about each order, and that it came too late if it had been said to have run out. */
export function factsOf(
  db: Db,
  householdId: string,
  ranOut = ranOutOf(db, householdId),
): Map<string, Facts> {
  const facts = new Map<string, Facts>();
  for (const { order_id, what, value } of db
    .prepare(
      `SELECT order_fact.* FROM order_fact JOIN item_order ON item_order.id = order_id
       JOIN item ON item.id = item_id WHERE household_id = ? AND value IS NOT NULL`,
    )
    .all(householdId)) {
    facts.set(String(order_id), { ...facts.get(String(order_id)), [String(what)]: value });
  }
  for (const { id, item_id, arrived_on, arrived_at } of db
    .prepare(
      `SELECT item_order.id, item_id, arrived_on, arrived_at FROM item_order JOIN item ON item.id = item_id
       WHERE household_id = ? AND undone_at IS NULL AND arrived_at IS NOT NULL AND got = 0`,
    )
    .all(householdId)) {
    const known = facts.get(String(id));
    const gone = ranOut.before(String(item_id), String(arrived_at));
    if (!known?.timing && ranOutFirst(gone, arrived_on === null ? null : String(arrived_on))) {
      facts.set(String(id), { ...known, timing: 'ranOut' });
    }
  }
  return facts;
}

/** Enough to find any of them again by its barcode. */
const MOST_PRODUCTS = 20;
/** The last few of each Item that arrived, newest first, and where to go back to if only an older one says. */
function pastOrders(
  db: Db,
  { id }: Home,
  facts: Map<string, Facts>,
  answered: Map<string, PastAnswers>,
  ranOut: RanOut,
): {
  past: Map<string, Past[]>;
  shops: Map<string, NonNullable<Item['shop']>>;
  products: Map<string, NonNullable<Item['products']>>;
} {
  const past = new Map<string, Past[]>();
  for (const row of db
    .prepare(
      `SELECT item_order.*, (SELECT max(CASE WHEN held_up.low_id IS NULL
           THEN until_on ELSE '9999' END) FROM held_up
         WHERE held_up.item_id = item_order.item_id AND held_up.undone_at IS NULL
           AND until_on IS NOT NULL
           -- A slow request makes it look later than it was.
           AND julianday(said_at) <= julianday(ordered_at, '+15 seconds')
           AND (held_up.low_id IS NULL OR EXISTS (SELECT 1 FROM running_low WHERE id = held_up.low_id
               AND running_low.undone_at IS NULL AND (got_at IS NULL OR got_at >= ordered_at)))
           AND NOT ${gotBetween('held_up.item_id', 'said_at', 'ordered_at')}) AS held_until
       FROM item_order JOIN item ON item.id = item_id
       WHERE household_id = ? AND undone_at IS NULL AND arrived_at IS NOT NULL
       ORDER BY arrived_at DESC, item_order.rowid DESC`,
    )
    .all(id)) {
    const until = row.held_until === null ? undefined : String(row.held_until);
    const held =
      until &&
      (until === '9999' ||
        stillMatters(
          { until },
          String(row.ordered_on),
          ranOut.before(String(row.item_id), String(row.arrived_at)),
        ));
    past.set(String(row.item_id), [
      ...(past.get(String(row.item_id)) ?? []),
      {
        id: String(row.id),
        orderedOn: String(row.ordered_on),
        arrivedOn: row.arrived_on === null ? null : String(row.arrived_on),
        ...(row.got === 1 && { got: true as const }),
        ...(answersAt(answered.get(String(row.item_id)), String(row.arrived_at)).kind ===
          'service' && { booked: true as const }),
        ...facts.get(String(row.id)),
        ...(held && { heldUp: true as const }),
      },
    ]);
  }
  const shops = new Map<string, NonNullable<Item['shop']>>();
  const products = new Map<string, NonNullable<Item['products']>>();
  for (const [itemId, all] of past) {
    const kept = latest(all);
    past.set(itemId, kept);
    const [now, ever] = [kept, all].map((some) => otherProducts({ order: null, past: some }));
    const gone = ever?.filter(
      ({ name, code }) => !now?.some((one) => sameName(one.name, name) && (one.code || !code)),
    );
    if (gone?.length) products.set(itemId, gone.slice(0, MOST_PRODUCTS));
    const older = olderShop(all);
    if (older) shops.set(itemId, older);
  }
  return { past, shops, products };
}

/** When something was said, and when it was replaced or removed. */
interface Said {
  setAt: string;
  endedAt: string | null;
}
interface Taker {
  parts: (Use['parts'][number] & Said)[];
  once: (NonNullable<Use['once']>[number] & Pick<Said, 'setAt'>)[];
  portions: (Use['portions'][number] & Said)[];
  done: { on: DateOnly; at: string }[];
  removedAt: string | null;
  /** Each time it was removed. */
  away: (Away & { removedAt: string })[];
}

/** What it took as things stood at a time, or as they are now. */
function asOf(taker: Taker, at?: string): Use {
  const by = (time: string) => !at || time <= at;
  const done = taker.done.filter((one) => by(one.at)).map(({ on }) => on);
  const away = taker.away
    .filter(({ removedAt }) => by(removedAt))
    .map(({ from, until }) => ({ from, until }));
  const then = <T extends Said & { until: DateOnly | null }>(all: T[]) =>
    all
      .filter(({ setAt }) => by(setAt))
      .map((one) => ({ ...one, until: one.endedAt && !by(one.endedAt) ? null : one.until }));
  return {
    parts: then(taker.parts),
    portions: then(taker.portions),
    once: taker.once.filter(({ setAt }) => by(setAt)),
    away,
    done,
  };
}

/** Everything any Routine ever took from each Item, including Routines since changed or removed. */
function everyUse(db: Db, { id: householdId, timeZone }: Home): Map<string, Taker[]> {
  const takers = new Map<string, Taker[]>();
  const said = (row: Record<string, unknown>) => ({
    setAt: String(row.set_at),
    endedAt: row.ended_at === null ? null : String(row.ended_at),
  });
  const rows = (from: string, routineId: unknown, where = 'true', by = 'set_at') =>
    db
      .prepare(`SELECT * FROM ${from} WHERE routine_id = ? AND ${where} ORDER BY ${by}`)
      .all(String(routineId));
  for (const routine of db
    .prepare(
      `SELECT id, removed_at FROM routine WHERE household_id = ?
         AND id IN (SELECT routine_id FROM routine_portion)`,
    )
    .all(householdId)) {
    const removedAt = routine.removed_at === null ? null : String(routine.removed_at);
    const every: Omit<Taker, 'portions'> = {
      parts: rows('routine_part', routine.id).map((row) => ({ ...partOf(row), ...said(row) })),
      once: rows('routine_once', routine.id).map((row) => ({
        ...onceOf(row),
        setAt: String(row.set_at),
      })),
      done: db
        .prepare('SELECT * FROM routine_done WHERE routine_id = ? AND undone_at IS NULL')
        .all(String(routine.id))
        .map((one) => ({ on: String(one.on_date), at: String(one.done_at) })),
      removedAt,
      away: [
        ...rows('routine_away', routine.id, 'undone_at IS NULL', 'from_on').map((row) => ({
          ...awayOf(row),
          removedAt: String(row.removed_at),
        })),
        ...(removedAt
          ? [
              {
                from: todayIn(timeZone, new Date(removedAt)),
                until: null,
                removedAt,
              },
            ]
          : []),
      ],
    };
    const portions = rows('routine_portion', routine.id).map((row) => ({
      ...portionOf(row),
      ...said(row),
    }));
    for (const itemId of new Set(portions.map((portion) => portion.itemId))) {
      const own = portions.filter((portion) => portion.itemId === itemId);
      takers.set(itemId, [...(takers.get(itemId) ?? []), { ...every, portions: own }]);
    }
  }
  return takers;
}

const earlier = (day: DateOnly | null, other: DateOnly) => (day && day < other ? day : other);

type PastAnswers = { question: string; value: unknown; setAt: string }[];

/** Every answer each Item has had, oldest first. */
function pastAnswers(db: Db, householdId: string): Map<string, PastAnswers> {
  const past = new Map<string, PastAnswers>();
  for (const { item_id, question, value, set_at } of db
    .prepare(
      `SELECT past_answer.* FROM past_answer JOIN item ON item.id = item_id
       WHERE household_id = ? AND removed_at IS NULL AND question IN ('orderLasts', 'lastedFrom', 'kind', 'packs', 'holds', 'oneOff', 'nextFrom')
       ORDER BY set_at`,
    )
    .all(householdId)) {
    const answers = past.get(String(item_id)) ?? [];
    past.set(String(item_id), answers);
    answers.push({ question: String(question), value, setAt: String(set_at) });
  }
  return past;
}

function answersAt(
  past: PastAnswers = [],
  at: string,
): Pick<Item, 'orderLasts' | 'kind' | 'packs' | 'holds' | 'oneOff' | 'nextFrom'> {
  const then = Object.fromEntries(
    past.filter(({ setAt }) => setAt <= at).map(({ question, value }) => [question, value]),
  );
  return { orderLasts: null, kind: null, packs: null, holds: null, ...then };
}

/** The same, but no longer than one was later said to have really lasted: what seemed to be left over never was. */
function reallyAt(past: PastAnswers = [], at: string, timeZone: string) {
  const then = answersAt(past, at);
  const really = past.findLast(({ question }) => question === 'lastedFrom');
  const lasted = readLasted(really?.value);
  if (!really || !lasted || then.orderLasts === null || at >= really.setAt) return then;
  const day = todayIn(timeZone, new Date(at));
  const days = lasted.filter(({ from, to }) => from <= day && day <= to).map((one) => one.days);
  return { ...then, orderLasts: Math.min(then.orderLasts, ...days) };
}

/** Everything recorded that says how much of each Item there was. */
function supplyEvents(db: Db, householdId: string, ranOut: RanOut): Map<string, SupplyEvent[]> {
  const zone = db.prepare('SELECT time_zone FROM household WHERE id = ?').get(householdId);
  const dayOf = (at: string): DateOnly => todayIn(String(zone?.time_zone), new Date(at));
  const events = new Map<string, SupplyEvent[]>();
  const add = (item: unknown, event: SupplyEvent) => {
    const all = events.get(String(item)) ?? [];
    events.set(String(item), [...all, event]);
  };
  const given = (on: unknown) => (on === null ? {} : { neededOn: String(on) });
  const rows = (from: string) =>
    db.prepare(`${from} AND household_id = ? AND removed_at IS NULL`).all(householdId);

  for (const low of rows(
    // One still open stands on its own. One its order dealt with is counted as that order, on the day it arrived.
    `SELECT running_low.*, EXISTS (SELECT 1 FROM item_order
       WHERE low_id = running_low.id AND item_order.undone_at IS NULL) AS by_order
     FROM running_low JOIN item ON item.id = item_id
     WHERE undone_at IS NULL AND got_at IS NOT NULL`,
  )) {
    const [day, at] = [String(low.noticed_on), String(low.reported_at)];
    const got = String(low.got_at);
    // It had already been got, so how little there was no longer counted.
    if (low.unaware_got !== null && !low.by_order) continue;
    if (!ranOut.isBeside(String(low.id))) {
      add(low.item_id, {
        day,
        at,
        kind: 'left',
        days: lastsDays(low),
        dealtWith: got,
        ...given(low.needed_on),
      });
    }
    if (low.by_order || low.not_got) continue;
    add(low.item_id, { day: dayOf(got), at: got, kind: 'got', ...given(low.needed_on) });
  }
  for (const order of rows(
    `SELECT item_order.*, lead_days,
       (SELECT value FROM order_fact WHERE order_id = item_order.id AND what = 'much') AS much,
       (SELECT noticed_on FROM running_low WHERE id = low_id) AS noticed_on,
       (SELECT needed_on FROM running_low WHERE id = low_id AND undone_at IS NULL) AS needed_on
     FROM item_order JOIN item ON item.id = item_id
     WHERE undone_at IS NULL AND arrived_at IS NOT NULL
       -- Two can be left with one report by undoing a correction. It was only dealt with once.
       AND NOT (got = 1 AND low_id IS NOT NULL AND EXISTS (SELECT 1 FROM item_order AS other
         WHERE other.low_id = item_order.low_id AND other.undone_at IS NULL
           AND (other.got = 0 OR other.rowid < item_order.rowid)))`,
  )) {
    const at = String(order.arrived_at);
    const arrived = order.arrived_on ?? order.arrived_about;
    const day = arrivedAbout(
      {
        orderedOn: String(order.ordered_on),
        expectedOn: order.expected_on === null ? null : String(order.expected_on),
      },
      arrived === null ? null : String(arrived),
      dayOf(at),
      order.lead_days === null ? null : Number(order.lead_days),
      order.noticed_on === null ? undefined : String(order.noticed_on),
    );
    // If nobody is sure when, it can't have been before it ran out.
    const gone = order.arrived_on === null && ranOut.before(String(order.item_id), at);
    add(order.item_id, {
      day: gone && gone.on > day ? gone.on : day,
      at,
      kind: 'got',
      ...given(order.needed_on),
      ...(order.due_on !== null && { dueOn: String(order.due_on) }),
      share: shareOf(order.much),
    });
  }
  for (const check of rows(
    'SELECT supply_check.* FROM supply_check JOIN item ON item.id = item_id WHERE undone_at IS NULL',
  )) {
    if (ranOut.isBeside(String(check.id))) continue;
    const [day, at] = [String(check.said_on), String(check.said_at)];
    add(
      check.item_id,
      check.halves === null
        ? { day, at, kind: 'left', days: Number(check.days) }
        : { day, at, kind: 'count', halves: Number(check.halves) },
    );
  }
  return events;
}
