import type { Everything } from '../../shared/src/api.ts';
import { assignedTo, justOnce, turnOf } from '../../shared/src/assigned.ts';
import { clockIn } from '../../shared/src/dates.ts';
import {
  dealtWith,
  givenTo,
  type How,
  itemMatters,
  MOST_WAIT_MS,
  NEWS_MS,
  routineMatters,
  SETTLE_MS,
} from '../../shared/src/others.ts';
import type { Message } from '../../shared/src/reminders.ts';
import { turnNow } from '../../shared/src/routines.ts';
import { sharing } from '../../shared/src/topics.ts';
import { type Db, transaction } from './db.ts';
import { type Home, SEEN } from './seen.ts';
import { sightOf } from './sight.ts';

// Telling someone what others did for them, and gave them (ADR-0011).

/** One they were nudged about longer ago than this isn't on their mind. */
const NUDGED_MS = 14 * 24 * 60 * 60 * 1000;

export type FromOthers = 'given' | 'dealt';

/** An Item, or a Routine and the day it is for. */
interface Thing {
  itemId: string | null;
  routineId: string | null;
  on: string;
}
/** Something done, or something given. `key` says which, and nothing else has the same. */
interface Act extends Thing {
  key: string;
  at: string;
  by: string;
}
interface Done extends Act {
  how: 'ordered' | 'got' | 'did';
  /** Who else said that they did the same. */
  too: string[];
}
/** One thing to be told of. */
export interface About extends Thing {
  key: string;
}
type Row = Record<string, unknown>;

const isOld = (at: string, now: Date) => now.getTime() - Date.parse(at) >= NEWS_MS;
const same = (one: Thing) => `${one.itemId ?? one.routineId} ${one.on}`;
const thingOf = (row: Row): Thing => ({
  itemId: row.item_id === null ? null : String(row.item_id),
  routineId: row.routine_id === null ? null : String(row.routine_id),
  on: String(row.on_date),
});

/**
 * What has lately been dealt with here and still stands, by whom, oldest first. It goes back further than
 * what is news, so as to know if someone did the same before that.
 */
export function lately(db: Db, householdId: string, now: Date): Done[] {
  return db
    .prepare(
      `SELECT *, (SELECT json_group_array(said_by) FROM same_as
           WHERE real_id = also AND withdrawn = 0 AND said_by IS NOT NULL) AS too
       FROM (
         SELECT 'ordered ' || item_order.id AS key, item_id, NULL AS routine_id, '' AS on_date,
           ordered_at AS at,
           -- Whoever took theirs back no longer did.
           CASE WHEN given_up = 0 THEN ordered_by ELSE (SELECT said_by FROM same_as
             WHERE real_id = item_order.id AND withdrawn = 0 ORDER BY id LIMIT 1) END AS by,
           'ordered' AS how, 0 AS nth, item_order.id AS also
           FROM item_order JOIN item ON item.id = item_id
           WHERE household_id = ?1 AND undone_at IS NULL AND got = 0 AND ordered_at > ?2
         UNION ALL SELECT 'got ' || item_order.id || ' ' || arrived_at, item_id, NULL, '', arrived_at,
           -- The same of what was On its way may only have been ordering it.
           arrived_by, 'got', 1, iif(got = 1, item_order.id, NULL)
           FROM item_order JOIN item ON item.id = item_id
           WHERE household_id = ?1 AND undone_at IS NULL AND arrived_at > ?2
         UNION ALL SELECT 'did ' || routine_done.id, NULL, routine_id, on_date, done_at, done_by, 'did', 1, NULL
           FROM routine_done JOIN routine ON routine.id = routine_id
           WHERE household_id = ?1 AND undone_at IS NULL AND done_at > ?2)
       WHERE by IS NOT NULL ORDER BY at, nth, key`,
    )
    .all(householdId, new Date(now.getTime() - 2 * NEWS_MS).toISOString())
    .map((row) => ({
      ...thingOf(row),
      key: String(row.key),
      at: String(row.at),
      by: String(row.by),
      how: row.how as Done['how'],
      too: JSON.parse(String(row.too)),
    }));
}

/** What someone else did about it that this Person would want to know, if that is the last that happened. */
function newsOf(thing: Thing, acts: Done[], personId: string, now: Date): Done | undefined {
  const about = acts.filter((act) => same(act) === same(thing));
  if (didToo(thing, about, personId)) return undefined;
  const last = about.at(-1);
  return !last || last.by === personId || isOld(last.at, now) ? undefined : last;
}

/** Whether they said that they did the same, which is no news to them unless they take that back. */
const didToo = ({ routineId }: Thing, about: Done[], personId: string) =>
  routineId
    ? about.some(({ by }) => by === personId)
    : (about.at(-1)?.too.includes(personId) ?? false);

/** What is this Person's now because it was said to be, and who said so. */
function giftsOf(db: Db, all: Everything, personId: string, home: Home, now: Date): Act[] {
  const clock = clockIn(home.timeZone, now);
  const items = all.items.flatMap((item) => {
    if (assignedTo(item, all)?.id !== personId) return [];
    const once = justOnce(item) === personId;
    if (!once && item.assigned !== personId) return [];
    const row = db
      .prepare(
        'SELECT set_at AS at, set_by AS by FROM item_answer WHERE item_id = ? AND question = ?',
      )
      .get(item.id, once ? 'assignedOnce' : 'assigned');
    return giftIn(row, { itemId: item.id, routineId: null, on: '' }, once);
  });
  const routines = all.routines.flatMap((routine) => {
    if (!routine.assigned && !routine.turns?.length) return [];
    const on = turnNow(routine, clock);
    if (assignedTo(routine, all, on)?.id !== personId) return [];
    const once = justOnce(routine, on) === personId;
    if (!once && routine.assigned !== personId) return [];
    const row =
      once && on
        ? db
            .prepare(
              'SELECT set_at AS at, set_by AS by FROM routine_turn WHERE routine_id = ? AND on_date = ?',
            )
            .get(routine.id, turnOf(routine, on))
        : db
            .prepare(
              'SELECT assigned_set_at AS at, assigned_set_by AS by FROM routine WHERE id = ?',
            )
            .get(routine.id);
    return giftIn(row, { itemId: null, routineId: routine.id, on: '' }, once);
  });
  return [...items, ...routines];
}

const giftIn = (row: Row | undefined, thing: Thing, once: boolean): Act[] =>
  row?.at && row.by
    ? [
        {
          ...thing,
          key: `${once ? 'once' : 'always'} ${row.at} ${row.by}`,
          at: String(row.at),
          by: String(row.by),
        },
      ]
    : [];

/** What showed as needing this Person, was brought up with them, or is theirs. */
function mattersTo(db: Db, all: Everything, personId: string, home: Home, now: Date): Thing[] {
  const clock = clockIn(home.timeZone, now);
  const asked = new Set(
    db
      .prepare(
        `SELECT item_id FROM running_low WHERE got_at IS NULL AND undone_at IS NULL
           AND (reported_by = ?1 AND given_up = 0 OR EXISTS (SELECT 1 FROM same_as
             WHERE real_id = running_low.id AND said_by = ?1 AND withdrawn = 0))
         UNION SELECT item_id FROM reminder WHERE person_id = ?1 AND household_id = ?2 AND kind = 'nudge'
           AND EXISTS (SELECT 1 FROM reminder_device WHERE reminder_id = reminder.id)
           AND due_at > ?3 AND due_at > coalesce((SELECT max(arrived_at) FROM item_order
             WHERE item_id = reminder.item_id AND undone_at IS NULL), '')`,
      )
      .all(personId, home.id, new Date(now.getTime() - NUDGED_MS).toISOString())
      .map(({ item_id }) => String(item_id)),
  );
  const told = db
    .prepare(
      `SELECT DISTINCT routine_id, on_date FROM reminder
       JOIN reminder_device ON reminder_id = reminder.id
       WHERE person_id = ? AND household_id = ? AND kind = 'late'
         -- Not one that turned out to have nothing to say to them.
         AND (gone_at IS NULL OR gone_at <> sent_at)`,
    )
    .all(personId, home.id);
  return [
    ...all.items
      .filter((item) => itemMatters(item, all, personId, clock.today, asked))
      .map(({ id }) => ({ itemId: id, routineId: null, on: '' })),
    ...all.routines.flatMap((routine) =>
      routineMatters(
        routine,
        all,
        personId,
        clock,
        told
          .filter(({ routine_id }) => routine_id === routine.id)
          .map(({ on_date }) => String(on_date)),
      ).map((on) => ({ itemId: null, routineId: routine.id, on })),
    ),
  ];
}

/** Whether there is anything to tell about one thing, as it was last noted. */
interface Noted {
  known: Record<string, string>;
  act: string | null;
  by: string | null;
  seenAt: string | null;
  endedAt: string | null;
}

const notedIn = (row: Row | undefined): Noted | undefined =>
  row && {
    known: JSON.parse(String(row.known)),
    act: text(row.act),
    by: text(row.act_by),
    seenAt: text(row.seen_at),
    endedAt: text(row.ended_at),
  };
const text = (value: unknown) => (value === null ? null : String(value));

/** From when what others do is news to this Person: when it was first asked. */
function watchingSince(db: Db, personId: string, householdId: string, now: Date): string {
  const own = [personId, householdId] as const;
  const row = db
    .prepare(
      'SELECT watching_since AS at FROM household_person WHERE person_id = ? AND household_id = ?',
    )
    .get(...own);
  if (row?.at) return String(row.at);
  db.prepare(
    'UPDATE household_person SET watching_since = ? WHERE person_id = ? AND household_id = ?',
  ).run(now.toISOString(), ...own);
  return now.toISOString();
}

/**
 * Notes what matters to a Person, and what someone else has since done about it or given them. Nothing
 * recorded before it was noted counts, so an update never announces what is long done. `tell` is called
 * once they have finished, for each Person who did something, with when the last of it was.
 */
export function watchOthers(
  db: Db,
  home: Home,
  all: Everything,
  acts: Done[],
  now: Date,
  tell: (kind: FromOthers, by: string, at: string, about: About[]) => void,
): void {
  const personId = home.viewer;
  transaction(db, () => {
    const since = watchingSince(db, personId, home.id, now);
    const rows = db
      .prepare('SELECT rowid, * FROM watched WHERE person_id = ? AND household_id = ?')
      .all(personId, home.id);
    // Nobody else to do anything, unless they did it just before they left.
    const alone = (all.people?.length ?? 0) < 2;
    if (alone && rows.length === 0) return;
    const byThing = (things: Thing[]) => new Map(things.map((one) => [same(one), one]));
    const gifts = alone ? [] : giftsOf(db, all, personId, home, now);
    const matters = byThing(alone ? [] : mattersTo(db, all, personId, home, now));
    const actsOn = (thing: Thing) => acts.filter((act) => same(act) === same(thing));
    const kept = (kind: FromOthers) =>
      new Map(rows.filter((row) => row.kind === kind).map((row) => [same(thingOf(row)), row]));

    /** Writes only what has changed, as this is asked every few seconds. */
    const note = (
      kind: FromOthers,
      thing: Thing,
      row: Row | undefined,
      { news, known, ends }: { news?: Act; known: Act[]; ends: boolean },
    ) => {
      const was = notedIn(row);
      const still = Object.entries(was?.known ?? {}).concat(known.map(({ key, at }) => [key, at]));
      const is: Noted = {
        // What is older can't come back as news.
        known: Object.fromEntries(still.filter(([, at]) => !isOld(at, now))),
        act: news?.key ?? null,
        by: news?.by ?? null,
        seenAt: !news ? null : was?.act === news.key ? was.seenAt : now.toISOString(),
        endedAt: ends ? (was?.endedAt ?? now.toISOString()) : null,
      };
      if (JSON.stringify(was) === JSON.stringify(is)) return;
      const values = [JSON.stringify(is.known), is.act, is.by, is.seenAt, is.endedAt];
      if (row) {
        db.prepare(
          'UPDATE watched SET known = ?, act = ?, act_by = ?, seen_at = ?, ended_at = ? WHERE rowid = ?',
        ).run(...values, Number(row.rowid));
        return;
      }
      db.prepare(
        `INSERT INTO watched (known, act, act_by, seen_at, ended_at,
           person_id, household_id, kind, item_id, routine_id, on_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(...values, personId, home.id, kind, thing.itemId, thing.routineId, thing.on);
    };

    const given = kept('given');
    const isTheirs = (id: string) => given.get(`${id} `)?.ended_at === null;
    /** A linked one is Assigned with it, so it was theirs already. */
    const hadIt = ({ itemId, routineId }: Thing) => {
      const thing = [...all.items, ...all.routines].find(({ id }) => id === (itemId ?? routineId));
      return (
        thing !== undefined && sharing(thing, all).some(({ id }) => id !== thing.id && isTheirs(id))
      );
    };
    for (const gift of gifts) {
      const row = given.get(same(gift));
      const was = notedIn(row);
      const theirs = was?.endedAt === null;
      // If it was theirs already, saying so again is no news, but may change what is yet to be told.
      const fresh = theirs ? was.act !== null : !was?.known[gift.key] && !hadIt(gift);
      const news = fresh && gift.by !== personId && gift.at > since && !isOld(gift.at, now);
      note('given', gift, row, {
        ends: false,
        ...(news ? { news: gift, known: [] } : { known: [gift] }),
      });
    }
    const mine = byThing(gifts);
    for (const [key, row] of given) {
      if (!mine.has(key)) note('given', thingOf(row), row, { known: [], ends: true });
    }

    const dealt = kept('dealt');
    for (const [key, thing] of new Map([
      ...matters,
      ...[...dealt].map(([key, row]) => [key, thingOf(row)] as const),
    ])) {
      const row = dealt.get(key);
      const was = notedIn(row);
      const act = newsOf(thing, acts, personId, now);
      // More may be done to it before they are told.
      const mattered =
        was && (was.endedAt === null || was.act !== null || (act && act.at <= was.endedAt));
      const news = act && mattered && !was.known[act.key] ? act : undefined;
      const about = actsOn(thing);
      const too = was !== undefined && didToo(thing, about, personId);
      const ends = !matters.has(key);
      note('dealt', thing, row, {
        ends,
        ...(news ? { news, known: [] } : { known: too ? [] : about }),
      });
    }

    const waiting = db
      .prepare(
        `SELECT rowid, * FROM watched
         WHERE person_id = ? AND household_id = ? AND act IS NOT NULL ORDER BY seen_at, rowid`,
      )
      .all(personId, home.id);
    for (const kind of ['given', 'dealt'] as const) {
      const ofKind = waiting.filter((row) => row.kind === kind);
      for (const by of new Set(ofKind.map((row) => String(row.act_by)))) {
        const theirs = ofKind.filter((row) => row.act_by === by);
        const age = (row?: Row) => now.getTime() - Date.parse(String(row?.seen_at));
        // They may be doing more, or about to undo it.
        if (age(theirs.at(-1)) < SETTLE_MS && age(theirs[0]) < MOST_WAIT_MS) continue;
        const ready = theirs.filter((row) => age(row) >= SETTLE_MS);
        const about = ready.map((row) => ({ ...thingOf(row), key: String(row.act) }));
        const known = (thing: Thing): Act[] =>
          kind === 'dealt' ? actsOn(thing) : gifts.filter((gift) => same(gift) === same(thing));
        const at = about
          .flatMap((one) => known(one).filter(({ key }) => key === one.key))
          .map((act) => act.at)
          .sort()
          .at(-1);
        if (at) tell(kind, by, at, about);
        for (const row of ready) {
          const thing = thingOf(row);
          note(kind, thing, row, { known: known(thing), ends: row.ended_at !== null });
        }
      }
    }
    db.prepare(
      `DELETE FROM watched
       WHERE person_id = ? AND household_id = ? AND act IS NULL AND ended_at <= ?`,
    ).run(personId, home.id, new Date(now.getTime() - NEWS_MS).toISOString());
  });
}

/**
 * What to say of those, as they are now: what was undone, taken back or hidden since is left out.
 * `replaced` says whether this device shows, or is about to, that a Routine's reminder was dealt with, and
 * `told` whether it has been sent a reminder of that one thing since then.
 */
export function fromOthers(
  db: Db,
  kind: FromOthers,
  by: string,
  about: About[],
  all: Everything,
  home: Home,
  now: Date,
  replaced: (one: About) => boolean,
  told: (thing: Thing, since: string) => boolean,
): Message | undefined {
  const { name } = db.prepare('SELECT name FROM person WHERE id = ?').get(by) ?? {};
  if (kind === 'given') {
    const gifts = giftsOf(db, all, home.viewer, home, now);
    const things = about.flatMap((one) => {
      const gift = gifts.find((gift) => same(gift) === same(one) && gift.key === one.key);
      const thing = [...all.items, ...all.routines].find(
        ({ id }) => id === (one.itemId ?? one.routineId),
      );
      return gift && thing && !told(one, gift.at)
        ? [{ thing, once: gift.key.startsWith('once') }]
        : [];
    });
    // Linked ones are given together.
    const first = things.filter(
      ({ thing }, at) =>
        !things
          .slice(0, at)
          .some((other) => sharing(thing, all).some(({ id }) => id === other.thing.id)),
    );
    return givenTo(
      String(name),
      first.map(({ thing, once }) => ({ name: thing.name, once })),
    );
  }
  const acts = lately(db, home.id, now);
  const sees = sightOf(db, home.id, home.viewer, now);
  const things = about.flatMap((one) => {
    const act = newsOf(one, acts, home.viewer, now);
    if (act?.key !== one.key || act.by !== by || replaced(one)) return [];
    // A One-off that has been done is no longer among everything.
    const [table, id] = one.itemId ? ['item', one.itemId] : ['routine', one.routineId];
    const thing = db
      .prepare(`SELECT name, only_for FROM ${table} WHERE id = ? AND ${SEEN}`)
      .get(id, home.viewer);
    if (!thing?.name || (thing.only_for === null && !sees(String(id)))) return [];
    const service =
      one.itemId &&
      db
        .prepare(
          "SELECT 1 FROM item_answer WHERE item_id = ? AND question = 'kind' AND value = 'service'",
        )
        .get(one.itemId);
    const how: How = !service ? act.how : act.how === 'got' ? 'did' : 'booked';
    return [{ name: String(thing.name), how }];
  });
  return dealtWith(String(name), things);
}
