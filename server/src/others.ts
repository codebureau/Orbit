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
import { linked } from '../../shared/src/pairs.ts';
import type { Message } from '../../shared/src/reminders.ts';
import { turnNow } from '../../shared/src/routines.ts';
import { type Db, transaction } from './db.ts';
import { type Home, SEEN } from './seen.ts';

// Telling someone what others did for them, and gave them (ADR-0011).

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
}
/** One thing to be told of. */
export interface About extends Thing {
  key: string;
}
type Row = Record<string, unknown>;

const same = (one: Thing) => `${one.itemId ?? one.routineId} ${one.on}`;
const thingOf = (row: Row): Thing => ({
  itemId: row.item_id === null ? null : String(row.item_id),
  routineId: row.routine_id === null ? null : String(row.routine_id),
  on: String(row.on_date),
});

/** What has lately been dealt with here and still stands, by whom, oldest first. Only what is still news. */
export function lately(db: Db, householdId: string, now: Date): Done[] {
  return db
    .prepare(
      `SELECT * FROM (
         SELECT 'ordered ' || item_order.id AS key, item_id, NULL AS routine_id, '' AS on_date,
           ordered_at AS at, ordered_by AS by, 'ordered' AS how, 0 AS nth
           FROM item_order JOIN item ON item.id = item_id
           WHERE household_id = ?1 AND undone_at IS NULL AND got = 0 AND ordered_at > ?2
         UNION ALL SELECT 'got ' || item_order.id, item_id, NULL, '', arrived_at, arrived_by, 'got', 1
           FROM item_order JOIN item ON item.id = item_id
           WHERE household_id = ?1 AND undone_at IS NULL AND arrived_at > ?2
         UNION ALL SELECT 'did ' || routine_done.id, NULL, routine_id, on_date, done_at, done_by, 'did', 1
           FROM routine_done JOIN routine ON routine.id = routine_id
           WHERE household_id = ?1 AND undone_at IS NULL AND done_at > ?2)
       WHERE by IS NOT NULL ORDER BY at, nth`,
    )
    .all(householdId, new Date(now.getTime() - NEWS_MS).toISOString())
    .map((row) => ({
      ...thingOf(row),
      key: String(row.key),
      at: String(row.at),
      by: String(row.by),
      how: row.how as Done['how'],
    }));
}

/** What someone else did about it that this Person would want to know, if that is the last that happened. */
function newsOf(thing: Thing, acts: Done[], personId: string): Done | undefined {
  const about = acts.filter((act) => same(act) === same(thing));
  // A Routine they did as well is no news to them.
  if (thing.routineId && about.some(({ by }) => by === personId)) return undefined;
  const last = about.at(-1);
  return last?.by === personId ? undefined : last;
}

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
           AND (reported_by = ?1 OR EXISTS (SELECT 1 FROM same_as
             WHERE real_id = running_low.id AND said_by = ?1 AND withdrawn = 0))
         UNION SELECT item_id FROM reminder WHERE person_id = ?1 AND household_id = ?2 AND kind = 'nudge'
           AND EXISTS (SELECT 1 FROM reminder_device WHERE reminder_id = reminder.id)
           AND due_at > coalesce((SELECT max(arrived_at) FROM item_order
             WHERE item_id = reminder.item_id AND undone_at IS NULL), '')`,
      )
      .all(personId, home.id)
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
  // Nobody else to do anything.
  if ((all.people?.length ?? 0) < 2) return;
  const gifts = new Map(giftsOf(db, all, personId, home, now).map((gift) => [same(gift), gift]));
  const matters = new Map(mattersTo(db, all, personId, home, now).map((one) => [same(one), one]));
  transaction(db, () => {
    const rows = db
      .prepare('SELECT rowid, * FROM watched WHERE person_id = ? AND household_id = ?')
      .all(personId, home.id);
    const kept = (kind: FromOthers) =>
      new Map(rows.filter((row) => row.kind === kind).map((row) => [same(thingOf(row)), row]));
    const drop = (row: Row) =>
      db.prepare('DELETE FROM watched WHERE rowid = ?').run(Number(row.rowid));
    const note = (kind: FromOthers, thing: Thing, known: string[], news?: Act) =>
      db
        .prepare(
          `INSERT INTO watched (person_id, household_id, kind, item_id, routine_id, on_date, known, act, act_by, seen_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          personId,
          home.id,
          kind,
          thing.itemId,
          thing.routineId,
          thing.on,
          JSON.stringify(known),
          news?.key ?? null,
          news?.by ?? null,
          news ? now.toISOString() : null,
        );
    /** Only when something has changed, as this is asked every few seconds. */
    const change = (row: Row, known: string[], news?: Act) => {
      const [was, is] = [row.known, JSON.stringify(known)];
      if (was === is && row.act === (news?.key ?? null)) return;
      const seenAt = !news ? null : row.act === news.key ? String(row.seen_at) : now.toISOString();
      db.prepare(
        'UPDATE watched SET known = ?, act = ?, act_by = ?, seen_at = ? WHERE rowid = ?',
      ).run(is, news?.key ?? null, news?.by ?? null, seenAt, Number(row.rowid));
    };

    const given = kept('given');
    const isNews = ({ by, at }: Act) => by !== personId && now.getTime() - Date.parse(at) < NEWS_MS;
    for (const [key, gift] of gifts) {
      const row = given.get(key);
      if (!row) note('given', gift, [gift.key], isNews(gift) ? gift : undefined);
      // It was theirs already, so only what is yet to be told can change.
      else change(row, [gift.key], row.act !== null && isNews(gift) ? gift : undefined);
    }
    for (const [key, row] of given) if (!gifts.has(key)) drop(row);

    const dealt = kept('dealt');
    const keysOf = (thing: Thing) =>
      acts.filter((act) => same(act) === same(thing)).map((act) => act.key);
    for (const [key, thing] of matters) if (!dealt.has(key)) note('dealt', thing, keysOf(thing));
    for (const [key, row] of dealt) {
      const thing = thingOf(row);
      const known: string[] = JSON.parse(String(row.known));
      const news = newsOf(thing, acts, personId);
      if (news && !known.includes(news.key)) change(row, known, news);
      else if (matters.has(key)) change(row, [...new Set([...known, ...keysOf(thing)])].sort());
      else drop(row);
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
        const keys = new Set(ready.map((row) => String(row.act)));
        const at = (kind === 'given' ? [...gifts.values()] : acts)
          .filter(({ key }) => keys.has(key))
          .map((act) => act.at)
          .sort()
          .at(-1);
        const about = ready.map((row) => ({ ...thingOf(row), key: String(row.act) }));
        if (at) tell(kind, by, at, about);
        for (const row of ready) {
          const known: string[] = JSON.parse(String(row.known));
          change(row, [...new Set([...known, ...(kind === 'dealt' ? keysOf(thingOf(row)) : [])])]);
        }
      }
    }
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
  replaced: (thing: Thing) => boolean,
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
          .some((other) => linked(thing, all).some(({ id }) => id === other.thing.id)),
    );
    return givenTo(
      String(name),
      first.map(({ thing, once }) => ({ name: thing.name, once })),
    );
  }
  const acts = lately(db, home.id, now);
  const things = about.flatMap((one) => {
    const act = newsOf(one, acts, home.viewer);
    if (act?.key !== one.key || replaced(one)) return [];
    // A One-off that has been done is no longer among everything.
    const [table, id] = one.itemId ? ['item', one.itemId] : ['routine', one.routineId];
    const thing = db
      .prepare(`SELECT name FROM ${table} WHERE id = ? AND ${SEEN}`)
      .get(id, home.viewer);
    if (!thing?.name) return [];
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
