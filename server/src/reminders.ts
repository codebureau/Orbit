import { randomUUID } from 'node:crypto';
import { todayIn } from '../../shared/src/dates.ts';
import { askArrived } from '../../shared/src/onItsWay.ts';
import {
  dueNow,
  LATER_HOURS,
  type Message,
  nudge,
  type ReminderKind,
  summary,
} from '../../shared/src/reminders.ts';
import { type Db, transaction } from './db.ts';
import { itemsOf } from './itemsOf.ts';
import type { Send } from './push.ts';

const LATER_MS = LATER_HOURS * 60 * 60 * 1000;
const LATER_WINDOW_MS = 4 * 60 * 60 * 1000;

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
        const first = db
          .prepare(
            `INSERT INTO reminder_day (person_id, household_id, kind, day) VALUES (?, ?, ?, ?)
             ON CONFLICT DO NOTHING`,
          )
          .run(person, household, kind, today);
        if (first.changes === 0) return;
        const items = itemsOf(db, household);
        const about =
          kind === 'summary' ? [null] : items.map((item) => nudge(item, today) && item.id);
        const expires = new Date(now.getTime() + minutesLeft * 60_000);
        for (const itemId of about) {
          if (itemId === undefined) continue;
          const id = addReminder(db, person, household, kind, itemId, now, expires);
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
  }
}

/** For the phones that have notifications on now. One turned on later waits for the next. */
function addReminder(
  db: Db,
  person: string,
  household: string,
  kind: ReminderKind,
  itemId: string | null,
  due: Date,
  expires: Date,
  askedFor = false,
): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO reminder (id, person_id, household_id, kind, item_id, due_at, expires_at, asked_for)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    person,
    household,
    kind,
    itemId,
    due.toISOString(),
    expires.toISOString(),
    Number(askedFor),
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
      const today = todayIn(String(row.time_zone), now);
      const items = itemsOf(db, String(row.household_id));
      const item = items.find(({ id }) => id === row.item_id);
      const askedFor = row.asked_for === 1;
      const asking = db
        .prepare('SELECT order_id FROM arrival_question WHERE reminder_id = ?')
        .all(String(row.id))
        .map(({ order_id }) => String(order_id));
      const message: Message | undefined =
        row.kind === 'summary'
          ? summary(items, today, askedFor, new Set(asking))
          : item && nudge(item, today, askedFor);
      const [reminderId, deviceId] = [String(row.id), String(row.device_id)];
      if (message) {
        const keep = (Date.parse(String(row.expires_at)) - now.getTime()) / 1000;
        const outcome = await send(
          {
            endpoint: String(row.endpoint),
            keys: { p256dh: String(row.p256dh), auth: String(row.auth) },
          },
          {
            title: message.title,
            body: message.body,
            tag: `${row.kind} ${row.item_id ?? row.household_id}`,
            reminderId,
            ...(message.canOrder && {
              order: {
                url: `/api/households/${row.household_id}/items/${message.canOrder.itemId}/orders`,
                id: randomUUID(),
                personId: String(row.person_id),
                label: message.canOrder.label,
              },
            }),
          },
          keep,
        );
        if (outcome === 'failed') return;
        if (outcome === 'gone') {
          // Not ticked off, so it still arrives if notifications are turned on again in time.
          forgetPhone(db, deviceId, String(row.endpoint));
          return;
        }
      }
      db.prepare(
        'UPDATE reminder_device SET sent_at = ? WHERE reminder_id = ? AND device_id = ?',
      ).run(clock().toISOString(), reminderId, deviceId);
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

/** Brings a reminder back in a while. Asking twice, or on two phones, still brings back one. */
export function remindLater(db: Db, personId: string, reminderId: string, now: Date): boolean {
  return transaction(db, () => {
    const row = db
      .prepare('SELECT * FROM reminder WHERE id = ? AND person_id = ?')
      .get(reminderId, personId);
    if (!row) return false;
    const asked = db
      .prepare('UPDATE reminder SET put_off_at = ? WHERE id = ? AND put_off_at IS NULL')
      .run(now.toISOString(), reminderId);
    if (asked.changes === 0) return true;
    const due = new Date(now.getTime() + LATER_MS);
    const again = addReminder(
      db,
      personId,
      String(row.household_id),
      row.kind as ReminderKind,
      row.item_id === null ? null : String(row.item_id),
      due,
      new Date(due.getTime() + LATER_WINDOW_MS),
      true,
    );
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
