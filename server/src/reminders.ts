import { randomUUID } from 'node:crypto';
import { clockIn, todayIn } from '../../shared/src/dates.ts';
import { askArrived } from '../../shared/src/onItsWay.ts';
import {
  cutOffAt,
  dueNow,
  LATER_HOURS,
  type Message,
  noLongerNeeded,
  notDue,
  nudge,
  ownReminders,
  type ReminderKind,
  routineReminder,
  routinesInSummary,
  summary,
} from '../../shared/src/reminders.ts';
import { type Db, transaction } from './db.ts';
import { itemsOf } from './itemsOf.ts';
import type { Push, Send } from './push.ts';
import { routinesOf } from './routinesOf.ts';

const LATER_MS = LATER_HOURS * 60 * 60 * 1000;
const LATER_WINDOW_MS = 4 * 60 * 60 * 1000;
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
      `SELECT person_id, household_id, time_zone FROM household_person
       JOIN household ON household.id = household_id`,
    )
    .all();
  for (const row of everyone) {
    const [person, household, zone] = [row.person_id, row.household_id, row.time_zone].map(String);
    if (!person || !household || !zone) continue;
    const today = todayIn(zone, now);
    for (const { kind, minutesLeft } of dueNow(zone, now)) {
      transaction(db, () => {
        if (!decide(db, person, household, kind, today)) return;
        const items = itemsOf(db, { id: household, timeZone: zone }, now);
        const about =
          kind === 'summary' ? [null] : items.map((item) => nudge(item, today) && item.id);
        const expires = new Date(now.getTime() + minutesLeft * 60_000);
        for (const itemId of about) {
          if (itemId === undefined) continue;
          const id = addReminder(db, { person, household, kind, itemId, due: now, expires });
          if (kind !== 'summary') continue;
          for (const { order } of items.filter((item) => askArrived(item, today))) {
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
    planRoutines(db, person, { id: household, timeZone: zone }, now);
  }
}

/** At the times chosen for Routines. Everyone in the Household is told, as anyone might do it. */
function planRoutines(
  db: Db,
  person: string,
  household: { id: string; timeZone: string },
  now: Date,
): void {
  for (const routine of routinesOf(db, household, now)) {
    for (const { on, due, expires } of ownReminders(routine, household.timeZone, now)) {
      // Whoever set it up after that time has just seen it.
      if (lastSetUp(db, routine.id) > due.toISOString()) continue;
      transaction(db, () => {
        // Even if it is done, so undoing that later doesn't set it off. A new time is a new decision.
        const kind = `routine ${routine.id} ${routine.remind?.at}`;
        if (!decide(db, person, household.id, kind, on)) return;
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

interface NewReminder {
  person: string;
  household: string;
  kind: ReminderKind;
  itemId?: string | null;
  routineId?: string | null;
  /** The day a Routine's is for. */
  on?: string | null;
  due: Date;
  expires: Date;
  askedFor?: boolean;
}

/** For the phones that have notifications on now. One turned on later waits for the next. */
function addReminder(db: Db, reminder: NewReminder): string {
  const { person, household, kind, itemId, routineId, on, due, expires, askedFor } = reminder;
  const id = randomUUID();
  db.prepare(
    `INSERT INTO reminder (id, person_id, household_id, kind, item_id, routine_id, on_date, due_at, expires_at, asked_for)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      const household = { id: String(row.household_id), timeZone: String(row.time_zone) };
      const time = clockIn(household.timeZone, now);
      const { today } = time;
      const items = itemsOf(db, household, now);
      const routines = routinesOf(db, household, now);
      const routine = routines.find(({ id }) => id === row.routine_id);
      const item = items.find(({ id }) => id === row.item_id);
      const askedFor = row.asked_for === 1;
      const asking = db
        .prepare('SELECT order_id FROM arrival_question WHERE reminder_id = ?')
        .all(String(row.id))
        .map(({ order_id }) => String(order_id));
      const message: Message | undefined = {
        summary: () => {
          const doing = routinesInSummary(routines, time, askedFor);
          return summary(items, today, askedFor, new Set(asking), doing);
        },
        nudge: () => item && nudge(item, today, askedFor),
        routine: () => routine && routineReminder(routine, String(row.on_date), time, items),
      }[row.kind as ReminderKind]();
      const [reminderId, deviceId] = [String(row.id), String(row.device_id)];
      let showing = false;
      if (message) {
        const keep = (Date.parse(String(row.expires_at)) - now.getTime()) / 1000;
        const outcome = await send(
          phoneOf(row),
          {
            title: message.title,
            body: message.body,
            tag: tagOf(row),
            reminderId,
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
      }
      db.prepare(
        'UPDATE reminder_device SET sent_at = ?, gone_at = ? WHERE reminder_id = ? AND device_id = ?',
      ).run(now.toISOString(), showing ? null : now.toISOString(), reminderId, deviceId);
    }),
  );
}

type Row = Record<string, unknown>;

const phoneOf = (row: Row) => ({
  endpoint: String(row.endpoint),
  keys: { p256dh: String(row.p256dh), auth: String(row.auth) },
});
const tagOf = (row: Row) => `${row.kind} ${row.item_id ?? row.routine_id ?? row.household_id}`;

/** What the phone sends for each. The ids are made here, so trying again records it once. */
function buttons(
  { canOrder, canDo }: Message,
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
 * passed. Browsers don't let a message show nothing, so something quiet takes its place (ADR-0007).
 */
export async function clearReminders(db: Db, clock: () => Date, send: Send): Promise<void> {
  const showing = db
    .prepare(
      `SELECT reminder.*, routine.name, time_zone, device_id, endpoint, p256dh, auth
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
      const household = { id: String(row.household_id), timeZone: String(row.time_zone) };
      const routine = routinesOf(db, household, now).find(({ id }) => id === row.routine_id);
      const message = routine
        ? noLongerNeeded(routine, String(row.on_date), clockIn(household.timeZone, now))
        : notDue(String(row.name));
      if (!message) return;
      const push = { ...message, tag: tagOf(row), over: true } as const;
      const outcome = await send(phoneOf(row), push, CLEAR_KEEP_SECONDS);
      if (outcome === 'failed') return;
      if (outcome === 'gone') forgetPhone(db, String(row.device_id), String(row.endpoint));
      isGone(db, String(row.id), String(row.device_id), now);
    }),
  );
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
         WHERE reminder.id = ? AND person_id = ?`,
      )
      .get(reminderId, personId);
    if (!row) return undefined;
    const due = new Date(now.getTime() + LATER_MS);
    const household = { id: String(row.household_id), timeZone: String(row.time_zone) };
    const routine = routinesOf(db, household, now).find(({ id }) => id === row.routine_id);
    const cutOff = routine && cutOffAt(routine, String(row.on_date), household.timeZone);
    if (row.put_off_at === null && cutOff && cutOff <= due) return false;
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
