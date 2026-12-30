import { randomUUID } from 'node:crypto';
import type { Everything } from '../../shared/src/api.ts';
import { assignedTo, someoneElse, turnDays } from '../../shared/src/assigned.ts';
import { type Clock, clockIn, todayIn } from '../../shared/src/dates.ts';
import { askArrived } from '../../shared/src/onItsWay.ts';
import { NEWS_MS } from '../../shared/src/others.ts';
import {
  cutOffAt,
  dueNow,
  hearsOf,
  LATER_HOURS,
  lateReminder,
  lateReminders,
  type Message,
  noLongerNeeded,
  notDue,
  nudgeFor,
  ownReminders,
  type Reminded,
  type ReminderKind,
  routineReminder,
  routinesInSummary,
  summary,
  takenOn,
} from '../../shared/src/reminders.ts';
import { isOver, occurrences, type Routine } from '../../shared/src/routines.ts';
import { type Db, transaction } from './db.ts';
import { everythingOf } from './itemsOf.ts';
import { type About, type FromOthers, fromOthers, lately, watchOthers } from './others.ts';
import type { Push, Send } from './push.ts';
import { routinesOf } from './routinesOf.ts';
import type { Home } from './seen.ts';
import { sightOf } from './sight.ts';

const LATER_MS = LATER_HOURS * 60 * 60 * 1000;
const LATER_WINDOW_MS = 4 * 60 * 60 * 1000;
/** Long enough to undo a Done before its reminder goes. */
const UNDO_MS = 30_000;
/** Two about one Routine this close together are one too many. */
const TOGETHER_MS = 10 * 60 * 1000;
/** A notification still showing after this is left alone. */
const CLEAR_WITHIN_MS = 7 * 24 * 60 * 60 * 1000;
/** Clearing one is still worth it when a phone has been off for a day. */
const CLEAR_KEEP_SECONDS = 24 * 60 * 60;

/**
 * Decides which reminders are due. Each kind is decided once a day for each Person and Household,
 * even if there turns out to be nothing to say, so something reported at 9am doesn't set off the 8am summary.
 */
export function planReminders(db: Db, now: Date): void {
  const everyone = db
    .prepare(
      `SELECT person_id, household_id, hears_others, hears_given, hears_dealt, time_zone
       FROM household_person
       JOIN household ON household.id = household_id`,
    )
    .all();
  /** By Household, as it is the same for everyone in it. */
  const done = new Map<string, ReturnType<typeof lately>>();
  for (const row of everyone) {
    const [person, household, zone] = [row.person_id, row.household_id, row.time_zone].map(String);
    if (!person || !household || !zone) continue;
    const today = todayIn(zone, now);
    for (const { kind, minutesLeft } of dueNow(zone, now)) {
      transaction(db, () => {
        if (!decide(db, person, household, kind, today)) return;
        const all = everythingOf(db, { id: household, timeZone: zone, viewer: person }, now);
        const reminded = { id: person, hearsOthers: row.hears_others === 1 };
        const about =
          kind === 'summary'
            ? [null]
            : all.items.map((item) => nudgeFor(reminded, item, all, today) && item.id);
        const expires = new Date(now.getTime() + minutesLeft * 60_000);
        for (const itemId of about) {
          if (itemId === undefined) continue;
          const id = addReminder(db, { person, household, kind, itemId, due: now, expires });
          if (kind !== 'summary') continue;
          for (const { order } of all.items.filter(
            (item) => askArrived(item, today) && !someoneElse(item, all, person),
          )) {
            // Only if there is a phone to ask on, and only the first time.
            db.prepare(
              `INSERT INTO arrival_question (order_id, person_id, reminder_id)
               SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM reminder_device WHERE reminder_id = ?3)
               ON CONFLICT DO NOTHING`,
            ).run(order?.id ?? '', person, id);
          }
        }
      });
    }
    const home = { id: household, timeZone: zone, viewer: person };
    const all = everythingOf(db, home, now);
    planRoutines(db, person, home, all, now);
    const acts = done.get(household) ?? lately(db, household, now);
    done.set(household, acts);
    watchOthers(db, home, all, acts, now, (kind, by, at, about) => {
      const hears = kind === 'given' ? row.hears_given : row.hears_dealt;
      if (hears === 1) addFromOthers(db, home, kind, by, at, about, now);
    });
  }
}

function addFromOthers(
  db: Db,
  { id: household, viewer: person }: Home,
  kind: FromOthers,
  by: string,
  at: string,
  about: About[],
  now: Date,
): void {
  const expires = new Date(Date.parse(at) + NEWS_MS);
  const id = addReminder(db, { person, household, kind, by, due: now, expires });
  for (const { itemId, routineId, on, key } of about) {
    db.prepare(
      `INSERT INTO reminder_about (reminder_id, item_id, routine_id, on_date, act)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(id, itemId, routineId, on, key);
  }
}

/** At the times chosen for Routines. Everyone is told if it is Assigned to nobody, as anyone might do it. */
function planRoutines(db: Db, person: string, household: Home, all: Everything, now: Date): void {
  for (const routine of all.routines) {
    planLate(db, person, household, routine, all, now);
    for (const { on, due, expires } of ownReminders(routine, household.timeZone, now)) {
      // Whoever set it up after that time has just seen it.
      if (lastSetUp(db, routine.id) > due.toISOString()) continue;
      // Not decided, as it may yet be theirs today.
      if (someoneElse(routine, all, person, on)) continue;
      if (toldLate(db, person, routine.id, on, due)) continue;
      transaction(db, () => {
        // Even if it is done, so undoing that later doesn't set it off. A new time is a new decision.
        const { at, daysBefore } = routine.remind ?? {};
        const kind = `routine ${routine.id} ${at} ${daysBefore}`;
        if (!decide(db, person, household.id, kind, on)) return;
        // Whoever said who does it after that time has just seen it too.
        if (saidWho(db, routine, on, person) > due.toISOString()) return;
        const about = { person, household: household.id, routineId: routine.id, on };
        addReminder(db, { ...about, kind: 'routine', due: now, expires });
      });
    }
  }
}

function lastSetUp(db: Db, routineId: string): string {
  const row = db
    .prepare(
      `SELECT max(coalesce(remind_set_at, ''),
         coalesce((SELECT max(set_at) FROM routine_part WHERE routine_id = routine.id), ''),
         coalesce((SELECT max(set_at) FROM routine_once WHERE routine_id = routine.id), '')) AS at
       FROM routine WHERE id = ?`,
    )
    .get(routineId);
  return String(row?.at ?? '');
}

/** At the time chosen for telling everyone, if it was already someone's to do by then. */
function planLate(
  db: Db,
  person: string,
  household: Home,
  routine: Routine,
  all: Everything,
  now: Date,
): void {
  for (const { on, due, expires } of lateReminders(routine, household.timeZone, now)) {
    if (!assignedTo(routine, all, on)) continue;
    const said = [lastSetUp(db, routine.id), toldSetAt(db, routine.id), saidWho(db, routine, on)];
    if (said.some((at) => at > due.toISOString())) continue;
    transaction(db, () => {
      const { at, daysBefore } = routine.tellAll ?? {};
      const kind = `late ${routine.id} ${at} ${daysBefore}`;
      if (!decide(db, person, household.id, kind, on)) return;
      const about = { person, household: household.id, routineId: routine.id, on };
      addReminder(db, { ...about, kind: 'late', due: now, expires });
    });
  }
}

/**
 * Whether they have been told since then, or are about to be, that it still isn't done. That is enough,
 * unless its reminder is for later.
 */
const toldLate = (db: Db, person: string, routineId: string, on: string, due: Date): boolean =>
  db
    .prepare(
      `SELECT 1 FROM reminder JOIN reminder_device ON reminder_id = reminder.id
       WHERE person_id = ?1 AND routine_id = ?2 AND on_date = ?3 AND reminder.kind = 'late'
         AND asked_for = 0 AND due_at >= ?4
         AND (gone_at IS NULL OR gone_at <> sent_at)
         AND EXISTS (SELECT 1 FROM reminder_day WHERE person_id = ?1 AND day = ?3
           AND kind LIKE 'late ' || ?2 || ' %')`,
    )
    .get(person, routineId, on, due.toISOString()) !== undefined;

const toldSetAt = (db: Db, routineId: string) =>
  String(db.prepare('SELECT tell_set_at AS at FROM routine WHERE id = ?').get(routineId)?.at ?? '');

/** When anyone, or this Person, last said who does it on that day. */
function saidWho(db: Db, routine: Routine, on: string, personId?: string): string {
  const row = db
    .prepare(
      `SELECT max(at) AS at FROM (
         SELECT assigned_set_at AS at, assigned_set_by AS by FROM routine WHERE id = ?1
         UNION ALL SELECT set_at, set_by FROM routine_turn
           WHERE routine_id = ?1 AND on_date IN (SELECT value FROM json_each(?2)))
       WHERE ?3 IS NULL OR by = ?3`,
    )
    .get(routine.id, JSON.stringify(turnDays(routine, on)), personId ?? null);
  return String(row?.at ?? '');
}

/** False if it has been decided before. */
function decide(db: Db, person: string, household: string, kind: string, day: string): boolean {
  const first = db
    .prepare(
      `INSERT INTO reminder_day (person_id, household_id, kind, day) VALUES (?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    )
    .run(person, household, kind, day);
  return first.changes > 0;
}

/** So they are reminded again if it comes back to them, as they last heard that it had gone. */
function undecide(db: Db, { person_id, household_id, routine_id, on_date }: Row): void {
  db.prepare(
    `DELETE FROM reminder_day WHERE person_id = ?1 AND household_id = ?2 AND day = ?3
       AND (kind LIKE 'routine ' || ?4 || ' %' OR kind LIKE 'late ' || ?4 || ' %')`,
  ).run(String(person_id), String(household_id), String(on_date), String(routine_id));
}

interface NewReminder {
  person: string;
  household: string;
  kind: ReminderKind;
  itemId?: string | null;
  routineId?: string | null;
  /** The day a Routine's is for. */
  on?: string | null;
  /** Who did what it tells of. */
  by?: string;
  due: Date;
  expires: Date;
  askedFor?: boolean;
}

/** For the phones that have notifications on now. One turned on later waits for the next. */
function addReminder(db: Db, reminder: NewReminder): string {
  const { person, household, kind, itemId, routineId, on, by, due, expires, askedFor } = reminder;
  const id = randomUUID();
  db.prepare(
    `INSERT INTO reminder (id, person_id, household_id, kind, item_id, routine_id, on_date, due_at, expires_at, asked_for, about_person)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    person,
    household,
    kind,
    itemId ?? null,
    routineId ?? null,
    on ?? null,
    due.toISOString(),
    expires.toISOString(),
    Number(askedFor ?? false),
    by ?? null,
  );
  db.prepare(
    `INSERT INTO reminder_device (reminder_id, device_id)
     SELECT ?, device_id FROM push_device JOIN device ON device.id = device_id WHERE person_id = ?`,
  ).run(id, person);
  return id;
}

/**
 * Sends what is due and not yet sent. A phone is ticked off only once its push service has accepted
 * it, so a restart carries on where it stopped. If the server stops in between, that phone is sent it
 * again under the same tag, which replaces the first one quietly.
 */
export async function sendReminders(db: Db, clock: () => Date, send: Send): Promise<void> {
  const waiting = db
    .prepare(
      `SELECT reminder.*, time_zone, device_id, endpoint, p256dh, auth
       FROM reminder_device
       JOIN reminder ON reminder.id = reminder_id
       JOIN push_device USING (device_id)
       JOIN household ON household.id = household_id
       WHERE sent_at IS NULL AND due_at <= ?1 AND expires_at > ?1
       ORDER BY due_at`,
    )
    .all(clock().toISOString());
  await Promise.all(
    waiting.map(async (row) => {
      const now = clock();
      // What is true now, not when it was planned: it may have been dealt with since.
      const household = homeOf(row);
      const time = clockIn(household.timeZone, now);
      const { today } = time;
      const all = everythingOf(db, household, now);
      const person = remindedBy(db, row);
      const { items, routines } = all;
      const routine = routines.find(({ id }) => id === row.routine_id);
      const item = items.find(({ id }) => id === row.item_id);
      const askedFor = row.asked_for === 1;
      const asking = db
        .prepare('SELECT order_id FROM arrival_question WHERE reminder_id = ?')
        .all(String(row.id))
        .map(({ order_id }) => String(order_id));
      // Both at once would be one too many, and that one says more.
      const lateToo =
        routine &&
        row.kind === 'routine' &&
        lateWaits(db, row, now) &&
        aboutRoutine({ ...row, kind: 'late' }, person, routine, time, all) !== undefined;
      const message: Message | undefined = {
        summary: () => {
          const own = ownOf(all, person.id, time, askedFor);
          return summary(own.items, today, askedFor, new Set(asking), own.doing, items);
        },
        nudge: () => item && nudgeFor(person, item, all, today, askedFor),
        routine: () =>
          routine && !lateToo ? aboutRoutine(row, person, routine, time, all) : undefined,
        late: () => routine && aboutRoutine(row, person, routine, time, all),
        given: () => sayFromOthers(db, row, 'given', all, household, now),
        dealt: () => sayFromOthers(db, row, 'dealt', all, household, now),
      }[row.kind as ReminderKind]();
      const [reminderId, deviceId] = [String(row.id), String(row.device_id)];
      let showing = false;
      const told = routine ? partsOn(routine, String(row.on_date)) : null;
      if (message) {
        const keep = (Date.parse(String(row.expires_at)) - now.getTime()) / 1000;
        const outcome = await send(
          phoneOf(row),
          {
            title: message.title,
            body: message.body,
            tag: tagOf(row),
            // One that tells of what others did can't be put off.
            ...(row.about_person === null && { reminderId }),
            ...(row.kind === 'dealt' && { silent: true as const }),
            ...buttons(message, household.id, String(row.person_id)),
          },
          keep,
        );
        if (outcome === 'failed') return;
        if (outcome === 'gone') {
          // Not ticked off, so it still arrives if notifications are turned on again in time.
          forgetPhone(db, deviceId, String(row.endpoint));
          return;
        }
        showing = outcome === 'sent';
        if (routine && showing) replaced(db, routine.id, deviceId, now);
      } else if (
        routine &&
        row.kind === 'routine' &&
        someoneElse(routine, all, person.id, String(row.on_date))
      ) {
        undecide(db, row);
      }
      db.prepare(
        `UPDATE reminder_device SET sent_at = ?, gone_at = ?, told_parts = ?
         WHERE reminder_id = ? AND device_id = ?`,
      ).run(now.toISOString(), showing ? null : now.toISOString(), told, reminderId, deviceId);
    }),
  );
}

type Row = Record<string, unknown>;

/** What others did, as one of this Person's devices is told of it. */
function sayFromOthers(
  db: Db,
  row: Row,
  kind: FromOthers,
  all: Everything,
  home: Home,
  now: Date,
): Message | undefined {
  const about = db
    .prepare('SELECT * FROM reminder_about WHERE reminder_id = ? ORDER BY rowid')
    .all(String(row.id))
    .map((one) => ({
      itemId: one.item_id === null ? null : String(one.item_id),
      routineId: one.routine_id === null ? null : String(one.routine_id),
      on: String(one.on_date),
      key: String(one.act),
    }));
  // Its reminder is replaced by one that says so, or is about to be.
  const replaced = db.prepare(
    `SELECT 1 FROM reminder JOIN reminder_device ON reminder_id = reminder.id
     WHERE person_id = ? AND device_id = ? AND routine_id = ? AND on_date = ?
       AND sent_at IS NOT NULL AND (gone_at IS NULL OR EXISTS (
         SELECT 1 FROM routine_done WHERE routine_done.id = told_done AND undone_at IS NULL))`,
  );
  // That is enough to know it is theirs, even if it is only now being sent.
  const reminded = db.prepare(
    `SELECT 1 FROM reminder JOIN reminder_device ON reminder_id = reminder.id
     WHERE person_id = ? AND device_id = ? AND coalesce(item_id, routine_id) = ? AND due_at > ?
       AND about_person IS NULL AND due_at <= ? AND (sent_at IS NULL OR gone_at IS NOT sent_at)`,
  );
  const [person, device] = [home.viewer, String(row.device_id)];
  return fromOthers(
    db,
    kind,
    String(row.about_person),
    about,
    all,
    home,
    now,
    ({ routineId, on }) => Boolean(routineId && replaced.get(person, device, routineId, on)),
    ({ itemId, routineId }, since) =>
      reminded.get(person, device, itemId ?? routineId, since, now.toISOString()) !== undefined,
  );
}

/** The Household as whoever a reminder is for sees it. */
const homeOf = (row: Row): Home => ({
  id: String(row.household_id),
  timeZone: String(row.time_zone),
  viewer: String(row.person_id),
});

/** Whether the same device shows, or is about to, what was said at about the same time: that it still isn't done. */
function lateWaits(db: Db, row: Row, now: Date): boolean {
  const from = new Date(Date.parse(String(row.due_at)) - TOGETHER_MS).toISOString();
  return (
    db
      .prepare(
        `SELECT 1 FROM reminder JOIN reminder_device ON reminder_id = reminder.id
         WHERE kind = 'late' AND person_id = ? AND routine_id = ? AND on_date = ? AND device_id = ?
           AND gone_at IS NULL AND due_at BETWEEN ? AND ?`,
      )
      .get(
        String(row.person_id),
        String(row.routine_id),
        String(row.on_date),
        String(row.device_id),
        from,
        now.toISOString(),
      ) !== undefined
  );
}

/** What a summary for this Person can mention: their own, and what is for anyone. */
function ownOf(all: Everything, personId: string, clock: Clock, askedFor: boolean) {
  return {
    items: all.items.filter((item) => !someoneElse(item, all, personId)),
    doing: routinesInSummary(all.routines, clock, askedFor).filter(
      ({ routine, occurrence }) => !someoneElse(routine, all, personId, occurrence.on),
    ),
  };
}

function aboutRoutine(
  row: Row,
  person: Reminded,
  routine: Routine,
  clock: Clock,
  all: Everything,
): Message | undefined {
  const on = String(row.on_date);
  if (row.kind === 'late') return lateReminder(person, routine, on, clock, all);
  if (someoneElse(routine, all, person.id, on)) return undefined;
  return routineReminder(routine, on, clock, all.items);
}

/** Who a reminder is for, and what they want to know now. */
function remindedBy(db: Db, { person_id, household_id }: Row): Reminded {
  const found = db
    .prepare('SELECT hears_others FROM household_person WHERE person_id = ? AND household_id = ?')
    .get(String(person_id), String(household_id));
  return { id: String(person_id), hearsOthers: found?.hears_others === 1 };
}

const partsOn = (routine: Routine, on: string) =>
  occurrences(routine, on, on)
    .flatMap(({ parts }) => parts.map(({ id }) => id))
    .sort()
    .join(' ');

const phoneOf = (row: Row) => ({
  endpoint: String(row.endpoint),
  keys: { p256dh: String(row.p256dh), auth: String(row.auth) },
});
/** One about a Routine takes the place of the last, whichever kind it is. */
const tagOf = (row: Row) =>
  // Each about what others did is about something else.
  row.about_person
    ? `${row.kind} ${row.id}`
    : `${row.kind === 'late' ? 'routine' : row.kind} ${row.item_id ?? row.routine_id ?? row.household_id}`;

/** What the phone sends for each. The ids are made here, so trying again records it once. */
function buttons(
  { canOrder, canDo, canFinish }: Message,
  household: string,
  personId: string,
): Pick<Push, 'order' | 'done'> {
  const base = `/api/households/${household}`;
  return {
    ...(canOrder && {
      order: {
        url: `${base}/items/${canOrder.itemId}/orders`,
        id: randomUUID(),
        personId,
        label: canOrder.label,
      },
    }),
    ...(canDo && {
      done: {
        url: `${base}/routines/${canDo.routineId}/done`,
        id: randomUUID(),
        on: canDo.on,
        personId,
      },
    }),
    ...(canFinish && {
      done: {
        url: `${base}/items/${canFinish.itemId}/got`,
        id: randomUUID(),
        since: canFinish.on,
        personId,
      },
    }),
  };
}

/** A new one about the same Routine takes the place of the last. */
function replaced(db: Db, routineId: string, deviceId: string, now: Date): void {
  db.prepare(
    `UPDATE reminder_device SET gone_at = ?
     WHERE device_id = ? AND sent_at IS NOT NULL AND gone_at IS NULL
       AND reminder_id IN (SELECT id FROM reminder WHERE routine_id = ?)`,
  ).run(now.toISOString(), deviceId, routineId);
}

/** It no longer shows on that device. */
export function isGone(db: Db, reminderId: string, deviceId: string, now: Date): void {
  db.prepare(
    `UPDATE reminder_device SET gone_at = ?
     WHERE reminder_id = ? AND device_id = ? AND gone_at IS NULL`,
  ).run(now.toISOString(), reminderId, deviceId);
}

/**
 * Takes a Routine's reminder off the phones still showing it, once it is done or its Cut-off has
 * passed or someone else has taken it on. Browsers don't let a message show nothing, so something quiet
 * takes its place (ADR-0007).
 */
export async function clearReminders(db: Db, clock: () => Date, send: Send): Promise<void> {
  const showing = db
    .prepare(
      `SELECT reminder.*, routine.name, routine.only_for, told_parts, time_zone, device_id, endpoint, p256dh, auth
       FROM reminder_device
       JOIN reminder ON reminder.id = reminder_id
       JOIN routine ON routine.id = routine_id
       JOIN push_device USING (device_id)
       JOIN household ON household.id = reminder.household_id
       WHERE sent_at IS NOT NULL AND gone_at IS NULL AND due_at > ?`,
    )
    .all(new Date(clock().getTime() - CLEAR_WITHIN_MS).toISOString());
  await Promise.all(
    showing.map(async (row) => {
      const now = clock();
      const household = homeOf(row);
      const all = everythingOf(db, household, now);
      const routine = all.routines.find(({ id }) => id === row.routine_id);
      // Everyone was told that it wasn't done, so only taking it on after that is news.
      const other =
        routine &&
        (row.kind === 'routine' ||
          saidWho(db, routine, String(row.on_date)) > String(row.due_at)) &&
        someoneElse(routine, all, String(row.person_id), String(row.on_date));
      const time = clockIn(household.timeZone, now);
      const by = routine && whoElseDid(db, routine.id, String(row.on_date), household.viewer);
      const message = routine
        ? (noLongerNeeded(routine, String(row.on_date), time, by && String(by.name)) ??
          (other && takenOn(routine.name, other.name)))
        : // Not by name if they can't see it now, as it may have a new one.
          notDue(
            (
              row.only_for === null
                ? sightOf(db, household.id, household.viewer, now)(String(row.routine_id))
                : row.only_for === row.person_id
            )
              ? String(row.name)
              : '',
          );
      const [on, device] = [String(row.on_date), String(row.device_id)];
      const swapped = routine && !message && partsOn(routine, on) !== row.told_parts;
      if (!message && !swapped) return;
      // Someone may be about to undo it.
      const since =
        now.getTime() -
        Date.parse(lastChanged(db, String(row.routine_id), routine, String(row.on_date)));
      if (since < UNDO_MS && !(routine && isOver(routine, on, time))) {
        return;
      }
      if (swapped) {
        await correct(db, row, routine, all, now, send);
        return;
      }
      if (!message) return;
      const push = { ...message, tag: tagOf(row), over: true } as const;
      const outcome = await send(phoneOf(row), push, CLEAR_KEEP_SECONDS);
      if (outcome === 'failed') return;
      if (outcome === 'gone') forgetPhone(db, device, String(row.endpoint));
      isGone(db, String(row.id), device, now);
      if (by) {
        db.prepare(
          'UPDATE reminder_device SET told_done = ? WHERE reminder_id = ? AND device_id = ?',
        ).run(String(by.id), String(row.id), device);
      }
      if (other) undecide(db, row);
    }),
  );
}

/** The latest to have done it, and who, unless this Person did too. */
function whoElseDid(db: Db, routineId: string, on: string, personId: string): Row | undefined {
  const did = db
    .prepare(
      `SELECT routine_done.id, done_by, name FROM routine_done JOIN person ON person.id = done_by
       WHERE routine_id = ? AND on_date = ? AND undone_at IS NULL ORDER BY done_at DESC, routine_done.id DESC`,
    )
    .all(routineId, on);
  return did.some(({ done_by }) => done_by === personId) ? undefined : did[0];
}

/** Other parts are due than it says. The same reminder again, so the phone replaces it silently. */
async function correct(
  db: Db,
  row: Row,
  routine: Routine,
  all: Everything,
  now: Date,
  send: Send,
): Promise<void> {
  const [on, householdId] = [String(row.on_date), String(row.household_id)];
  const household = homeOf(row);
  const time = clockIn(household.timeZone, now);
  const message = aboutRoutine(row, remindedBy(db, row), routine, time, all);
  if (!message) return;
  const push = {
    title: message.title,
    body: message.body,
    tag: tagOf(row),
    reminderId: String(row.id),
    ...buttons(message, householdId, String(row.person_id)),
  };
  const keep = Math.max(60, (Date.parse(String(row.expires_at)) - now.getTime()) / 1000);
  if ((await send(phoneOf(row), push, keep)) === 'failed') return;
  db.prepare(
    'UPDATE reminder_device SET told_parts = ? WHERE reminder_id = ? AND device_id = ?',
  ).run(partsOn(routine, on), String(row.id), String(row.device_id));
}

/** When anyone last did or changed anything about it. */
function lastChanged(db: Db, routineId: string, routine: Routine | undefined, on: string): string {
  const row = db
    .prepare(
      `SELECT max(coalesce(removed_at, ''), coalesce((SELECT max(done_at) FROM routine_done
         WHERE routine_id = routine.id AND undone_at IS NULL), '')) AS at
       FROM routine WHERE id = ?`,
    )
    .get(routineId);
  const said = routine ? saidWho(db, routine, on) : '';
  return [String(row?.at ?? ''), lastSetUp(db, routineId), said].sort().at(-1) ?? '';
}

/** Unless it has since been turned on again, which gives it a new address. */
export function forgetPhone(db: Db, deviceId: string, endpoint: string): void {
  db.prepare('DELETE FROM push_device WHERE device_id = ? AND endpoint = ?').run(
    deviceId,
    endpoint,
  );
}

/**
 * Brings a reminder back in a while. Asking twice, or on two phones, still brings back one. False if
 * it stops mattering before then, and undefined if it isn't theirs.
 */
export function remindLater(
  db: Db,
  personId: string,
  reminderId: string,
  now: Date,
): boolean | undefined {
  return transaction(db, () => {
    const row = db
      .prepare(
        `SELECT reminder.*, time_zone FROM reminder JOIN household ON household.id = household_id
         JOIN household_person USING (household_id, person_id)
         WHERE reminder.id = ? AND person_id = ?`,
      )
      .get(reminderId, personId);
    if (!row) return undefined;
    const due = new Date(now.getTime() + LATER_MS);
    const household = homeOf(row);
    const routine = routinesOf(db, household, now).find(({ id }) => id === row.routine_id);
    const cutOff = routine && cutOffAt(routine, String(row.on_date), household.timeZone);
    if (row.put_off_at === null && cutOff && cutOff <= due) return false;
    const all = everythingOf(db, household, now);
    const item = all.items.find(({ id }) => id === row.item_id);
    // Someone else's now, so it wouldn't come.
    const person = remindedBy(db, row);
    const gone = routine
      ? someoneElse(routine, all, personId, String(row.on_date)) &&
        (row.kind === 'routine' || !person.hearsOthers)
      : item && !hearsOf(person, item, all);
    if (row.put_off_at === null && gone) return false;
    if (row.put_off_at === null && row.kind === 'summary') {
      const asking = db
        .prepare('SELECT order_id FROM arrival_question WHERE reminder_id = ?')
        .all(reminderId)
        .map(({ order_id }) => String(order_id));
      const says = (at: Date) => {
        const time = clockIn(household.timeZone, at);
        const { items, doing } = ownOf(all, personId, time, true);
        return summary(items, time.today, true, new Set(asking), doing, all.items);
      };
      if (says(now) && !says(due)) return false;
    }
    const asked = db
      .prepare('UPDATE reminder SET put_off_at = ? WHERE id = ? AND put_off_at IS NULL')
      .run(now.toISOString(), reminderId);
    if (asked.changes === 0) return true;
    const again = addReminder(db, {
      person: personId,
      household: household.id,
      kind: row.kind as ReminderKind,
      itemId: row.item_id as string | null,
      routineId: row.routine_id as string | null,
      on: row.on_date as string | null,
      due,
      expires: cutOff ?? new Date(due.getTime() + LATER_WINDOW_MS),
      askedFor: true,
    });
    db.prepare('UPDATE arrival_question SET reminder_id = ? WHERE reminder_id = ?').run(
      again,
      reminderId,
    );
    return true;
  });
}

/** Checks for due reminders until the returned function is called. */
export function startReminders(db: Db, clock: () => Date, send: Send, everyMs = 20_000) {
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      planReminders(db, clock());
      await sendReminders(db, clock, send);
      await clearReminders(db, clock, send);
    } catch (error) {
      console.error('Reminders could not be checked:', error);
    } finally {
      busy = false;
    }
  };
  check();
  const timer = setInterval(check, everyMs);
  return () => clearInterval(timer);
}
