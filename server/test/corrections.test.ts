import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything, Item } from '../../shared/src/api.ts';
import type { Fix } from '../../shared/src/changes.ts';
import { leftNow } from '../../shared/src/counting.ts';
import { todayIn } from '../../shared/src/dates.ts';
import { type History, historyWords } from '../../shared/src/history.ts';
import { buildApp } from '../src/app.ts';
import { backupState, listBackups, startBackups, takeBackup } from '../src/backups.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';
import { clearReminders, planReminders, sendReminders } from '../src/reminders.ts';

const zone = 'Australia/Sydney';
const DAY = 24 * 60 * 60;
let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let sam: string;
let litter: string;

const on = (day: string, time = '09:00') => {
  clock = new Date(`${day}T${time}:00+11:00`);
};
const today = () => todayIn(zone, clock);

beforeEach(async () => {
  on('2026-02-02');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = { personName: 'Alex', householdName: 'Sample House', timeZone: zone };
  alex = `orbit_device=${setUp(db, names, clock)}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-02-02')");
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES (?, 'sam')").run(home);
  sam = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, 'sam', clock).code, clock)}`;
  litter = randomUUID();
  await send('POST', '/tracked', { id: litter, name: 'Cat litter', ago: 0 });
  await send('PUT', `/items/${litter}/answers/orderLasts`, { value: 35, ago: 0 });
});
afterEach(async () => {
  await app.close();
  db.close();
});

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
async function send(
  method: Method,
  path: string,
  payload?: object,
  cookie = alex,
  status = 200,
): Promise<Everything> {
  const headers = { cookie, 'orbit-answer': 'everything' };
  const reply = await app.inject({
    method,
    url: `/api/households/${home}${path}`,
    payload,
    headers,
  });
  expect(reply.statusCode, reply.body).toBe(status);
  return reply.json();
}
/** Puts something right. Answers with its own id, for undoing. */
async function put(about: string, fix: Fix, { ago = 0, cookie = alex, status = 200 } = {}) {
  const id = randomUUID();
  await send('PUT', `/fixes/${id}`, { about, fix, ago }, cookie, status);
  return id;
}
const undo = (id: string, cookie = alex, status = 200) =>
  send('DELETE', `/fixes/${id}`, { ago: 0 }, cookie, status);
const told = async (of: string) => {
  const url = `/api/households/${home}/history?of=${of}`;
  const reply = await app.inject({ url, headers: { cookie: alex } });
  return (reply.json() as History).happened.map((one) => {
    const { what, detail } = historyWords(one, today());
    return `${one.day} ${what}. ${detail}`;
  });
};
const item = async (id = litter): Promise<Item> => {
  const found = (await send('GET', '/items')).items.find((one) => one.id === id);
  if (!found) throw new Error('Gone');
  return found;
};

async function order(days = 0) {
  const id = randomUUID();
  await send('POST', `/items/${litter}/orders`, { id, ago: days * DAY });
  return id;
}
const arrive = (id: string, daysAgo: number | null = 0) =>
  send('PUT', `/orders/${id}/arrived`, { daysAgo, ago: 0 });
async function low() {
  const id = randomUUID();
  await send('POST', `/items/${litter}/running-low`, { id, ago: 0 });
  return id;
}

const pattern = (startsOn: string, every = 1, unit = 'week') => ({
  version: randomUUID(),
  name: null,
  every,
  unit,
  startsOn,
  ago: 0,
});
/** 2 halves each Thursday from 5 February. */
async function treatment() {
  const [id, part] = [randomUUID(), randomUUID()];
  await send('POST', '/routines', { id, name: 'Cat treatment', ago: 0 });
  await send('PUT', `/routines/${id}/parts/${part}`, pattern('2026-02-05'));
  const portion = { version: randomUUID(), name: null, itemId: litter, halves: 2, ago: 0 };
  await send('PUT', `/routines/${id}/portions/${randomUUID()}`, portion);
  await send('POST', `/items/${litter}/count`, { id: randomUUID(), halves: 40, ago: 0 });
  return { id, part };
}
const left = async () => {
  const { supply, uses = [] } = await item();
  return supply?.count && leftNow(supply.count, uses, today());
};

const arriveAs = (id: string, daysAgo: number | null, cookie: string, ago = 0) =>
  send('PUT', `/orders/${id}/arrived`, { daysAgo, ago }, cookie);
const count = (halves: number) =>
  send('POST', `/items/${litter}/count`, { id: randomUUID(), halves, ago: 0 });
const remove = (id: string) => send('PUT', `/routines/${id}/removed`, { ago: 0 });
const markDone = (id: string, day: string, cookie = alex, ago = 0, doneId = randomUUID()) =>
  send('POST', `/routines/${id}/done`, { id: doneId, on: day, ago }, cookie);
const once = (id: string, day: string, to: string) =>
  send('PUT', `/routines/${id}/once/${day}`, { to, parts: null, ago: 0 });

test('correcting the day it was ordered keeps an arrival someone else recorded meanwhile', async () => {
  const id = await order();
  on('2026-02-09');
  await arriveAs(id, 2, sam);
  // Alex's sheet still says On its way, so it sends no arrival.
  await put(id, { kind: 'dates', orderedOn: '2026-02-01' });
  expect((await told(litter))[0]).toContain('2026-02-07 Arrived. Ordered Sun 1 Feb');
});

test('the same, corrected offline before it arrived and sent afterwards', async () => {
  const id = await order();
  on('2026-02-09');
  await arriveAs(id, 0, sam);
  await put(id, { kind: 'dates', orderedOn: '2026-02-01' }, { ago: DAY });
  expect((await told(litter))[0]).toContain('2026-02-09 Arrived.');
});

test('a late "it never happened" doesn’t take away a newer arrival', async () => {
  const id = await order();
  on('2026-02-09');
  await arriveAs(id, 0, sam);
  await put(id, { kind: 'notSo', what: 'order' }, { ago: DAY });
  expect((await told(litter))[0]).toContain('Arrived');
});

test('late corrections of two different days of a Routine both count', async () => {
  const { id } = await treatment();
  on('2026-02-05');
  await markDone(id, '2026-02-05');
  on('2026-02-12');
  await markDone(id, '2026-02-12');
  on('2026-02-14');
  await put(id, { kind: 'notDone', on: '2026-02-12' }, { cookie: sam });
  await put(id, { kind: 'notDone', on: '2026-02-05' }, { ago: DAY });
  expect((await told(id)).at(-1)).toBe('2026-02-05 Not confirmed. ');
});

test('a Done from before it was said not to be done doesn’t come back late', async () => {
  const { id } = await treatment();
  on('2026-02-05');
  await markDone(id, '2026-02-05');
  on('2026-02-07');
  await put(id, { kind: 'notDone', on: '2026-02-05' });
  await markDone(id, '2026-02-05', sam, 2 * DAY);
  expect((await send('GET', '/items')).routines[0]?.done).toEqual([]);
});

test('undoing a changed order day never leaves it arriving before it was ordered', async () => {
  on('2026-02-06');
  const id = await order();
  const fixed = await put(id, { kind: 'dates', orderedOn: '2026-02-02' });
  await arriveAs(id, 3, sam);
  await undo(fixed, alex, 400);
  expect((await told(litter))[0]).not.toMatch(/-\d+ days/);
});

test('when two corrections are undone oldest first, it is as it was', async () => {
  const id = await order();
  on('2026-02-09');
  await arrive(id);
  const before = await told(litter);
  const first = await put(id, { kind: 'dates', orderedOn: '2026-02-02', arrivedOn: '2026-02-04' });
  const second = await put(
    id,
    { kind: 'dates', orderedOn: '2026-02-02', arrivedOn: '2026-02-05' },
    { cookie: sam },
  );
  await undo(first);
  await undo(second, sam);
  expect(await told(litter)).toEqual(before);
});

test('undoing doesn’t take away the same correction made since by someone else', async () => {
  const id = await order();
  on('2026-02-09');
  await arrive(id);
  const fix: Fix = { kind: 'dates', orderedOn: '2026-02-02', arrivedOn: '2026-02-04' };
  const first = await put(id, fix);
  await put(id, fix, { cookie: sam });
  await undo(first);
  expect((await told(litter))[0]).toBe(
    '2026-02-04 Arrived. Ordered Mon 2 Feb by Alex, 2 days before. Corrected by Sam.',
  );
});

test('both said it never happened, and one takes that back', async () => {
  const id = await order();
  await arrive(id);
  const first = await put(id, { kind: 'notSo', what: 'order' });
  await put(id, { kind: 'notSo', what: 'order' }, { cookie: sam });
  await undo(first);
  expect(await told(litter)).toEqual([]);
});

test('what two People got once can be put right by either, and is Running low again', async () => {
  await count(40);
  on('2026-02-10');
  const lowId = await low();
  await send('PUT', `/running-low/${lowId}/got-it`, { ago: 0 }, sam);
  // Alex, offline, got it too, by the estimate. It is the same one.
  const got = randomUUID();
  await send('POST', `/items/${litter}/got`, { id: got, since: '2026-02-02', orders: 0, ago: 0 });
  await put(got, { kind: 'notSo', what: 'order' });
  expect((await item()).low?.id).toBe(lowId);
});

test('an arrival corrected to after it was noticed Running low deals with it', async () => {
  const id = await order();
  on('2026-02-05');
  await low();
  on('2026-02-06');
  await arrive(id, 3);
  expect((await item()).low).not.toBeNull();
  await put(id, { kind: 'dates', orderedOn: '2026-02-02', arrivedOn: '2026-02-06' });
  expect((await item()).low).toBeNull();
});

test('an arrival corrected to before it was noticed Running low doesn’t deal with it', async () => {
  const id = await order();
  on('2026-02-05');
  await low();
  on('2026-02-06');
  await arrive(id, 0);
  await put(id, { kind: 'dates', orderedOn: '2026-02-02', arrivedOn: '2026-02-03' });
  expect((await item()).low).not.toBeNull();
});

test('undoing a rename never leaves two Items with one name', async () => {
  const fixed = await put(litter, { kind: 'rename', name: 'Clumping litter' });
  await send('POST', '/tracked', { id: randomUUID(), name: 'Cat litter', ago: 0 }, sam);
  await undo(fixed, alex, 400);
  const names = (await send('GET', '/items')).items.map(({ name }) => name);
  expect(new Set(names).size).toBe(names.length);
});

test('a name is the same one with an emoji or without, and one can be taken out of it', async () => {
  const names = async () =>
    (await send('GET', '/items')).items.map((one: Item) => `${one.emoji ?? '-'} ${one.name}`);
  const add = (name: string) => send('POST', '/tracked', { id: randomUUID(), name, ago: 0 });
  const emoji = (value: unknown, ago = 0) =>
    send('PUT', `/items/${litter}/answers/emoji`, { value, ago });
  await add('🐈 cat litter');
  expect(await names()).toEqual(['- Cat litter']);
  await put(litter, { kind: 'rename', name: '🐈 Cat litter' });
  await add('Cat litter');
  expect(await names()).toEqual(['- 🐈 Cat litter']);

  await put(litter, { kind: 'rename', name: 'Cat litter' });
  await emoji('🐈');
  expect(await names()).toEqual(['🐈 Cat litter']);
  on('2026-02-03');
  await emoji(null);
  await emoji('🐾', DAY / 2);
  expect(await names()).toEqual(['- Cat litter']);

  // Told apart only by it, so neither can lose it.
  const [cat, dog] = [randomUUID(), randomUUID()];
  await send('POST', '/tracked', { id: cat, name: '🐈 Treatment', ago: 0 });
  await send('POST', '/tracked', { id: dog, name: '🐕 Treatment', ago: 0 });
  expect(await names()).toHaveLength(3);
  await put(dog, { kind: 'rename', name: 'Treatment' }, { status: 400 });
});

test('a late Bring it back doesn’t undo a newer removal', async () => {
  const { id } = await treatment();
  on('2026-02-03');
  await remove(id);
  on('2026-02-06');
  await put(id, { kind: 'bringBack' }, { cookie: sam });
  on('2026-02-09');
  await send('PUT', `/routines/${id}/removed`, { ago: 0 }, sam);
  await put(id, { kind: 'bringBack' }, { ago: 2 * DAY });
  expect((await send('GET', '/items')).routines).toEqual([]);
});

test('an occurrence moved into the time it was away isn’t used or Not confirmed', async () => {
  const { id } = await treatment();
  await once(id, '2026-02-05', '2026-02-09');
  on('2026-02-07');
  await remove(id);
  on('2026-03-10');
  await put(id, { kind: 'bringBack' });
  expect.soft((await told(id)).join()).not.toContain('2026-02-09');
  expect.soft(await left()).toBe(40);
});

test('one from after it came back, moved to while it was away', async () => {
  const { id } = await treatment();
  await once(id, '2026-02-26', '2026-02-20');
  on('2026-02-07');
  await remove(id);
  on('2026-02-24');
  await put(id, { kind: 'bringBack' });
  expect.soft((await told(id)).join()).not.toContain('2026-02-20');
  expect.soft(await left()).toBe(38);
});

test('one from while it was away, moved to after it came back', async () => {
  const { id } = await treatment();
  await once(id, '2026-02-19', '2026-02-21');
  on('2026-02-18');
  await remove(id);
  on('2026-02-20');
  await put(id, { kind: 'bringBack' });
  on('2026-02-27');
  expect((await told(id)).join()).toContain('2026-02-21');
});

test('one done before it was removed, moved from a day while it was away', async () => {
  const { id } = await treatment();
  await once(id, '2026-02-12', '2026-02-10');
  on('2026-02-11');
  expect(await left()).toBe(36);
  await remove(id);
  on('2026-03-10');
  await put(id, { kind: 'bringBack' });
  expect(await left()).toBe(36);
  expect(await told(id)).toEqual([
    '2026-02-10 Not confirmed. Moved from Thu 12 Feb.',
    '2026-02-05 Not confirmed. ',
  ]);
});

test('the first time, moved earlier, is in the history', async () => {
  const { id } = await treatment();
  await once(id, '2026-02-05', '2026-02-03');
  on('2026-02-08');
  expect(await told(id)).toEqual(['2026-02-03 Not confirmed. Moved from Thu 5 Feb.']);
});

test.each([true, false])(
  'orders that never happened leave the same, oldest first: %s',
  async (oldestFirst) => {
    const lowId = await low();
    const one = await order();
    await arrive(one);
    on('2026-02-05');
    const two = await order();
    await arrive(two);
    on('2026-02-06');
    for (const id of oldestFirst ? [one, two] : [two, one]) {
      await put(id, { kind: 'notSo', what: 'order' });
      clock = new Date(clock.getTime() + 60_000);
    }
    expect((await item()).low?.id).toBe(lowId);
  },
);

test('everything can be reached with Show earlier', async () => {
  const [id, part] = [randomUUID(), randomUUID()];
  await send('POST', '/routines', { id, name: 'Cat feeding', ago: 0 });
  await send('PUT', `/routines/${id}/parts/${part}`, pattern('2026-02-02', 1, 'day'));
  on('2027-08-01');
  let more = true;
  let most = 30;
  let shown = 0;
  while (more) {
    const url = `/api/households/${home}/history?of=${id}&most=${most}`;
    const reply = await app.inject({ url, headers: { cookie: alex } });
    expect(reply.statusCode, `${most}: ${shown}`).toBe(200);
    const next = reply.json() as History;
    more = next.more;
    if (more) expect(next.happened.length, `asked for ${most}`).toBeGreaterThan(shown);
    shown = next.happened.length;
    most += 30;
  }
});

test('a pattern changed offline before it was removed and brought back still counts', async () => {
  const { id, part } = await treatment();
  on('2026-02-06');
  await remove(id);
  on('2026-02-10');
  await put(id, { kind: 'bringBack' });
  await send(
    'PUT',
    `/routines/${id}/parts/${part}`,
    { ...pattern('2026-02-05', 2), ago: 5 * DAY },
    sam,
  );
  const [routine] = (await send('GET', '/items')).routines;
  expect(routine?.parts.at(-1)?.every).toBe(2);
});

test('undone, and brought back again, twice, on one day and later', async () => {
  const { id } = await treatment();
  on('2026-02-10');
  await remove(id);
  await put(id, { kind: 'bringBack' });
  await remove(id);
  on('2026-02-20');
  const back = await put(id, { kind: 'bringBack' });
  on('2026-02-27');
  await markDone(id, '2026-02-26');
  expect(await left()).toBe(36);
  await undo(back);
  expect(await left()).toBe(36);
  on('2026-03-10');
  await put(id, { kind: 'bringBack' });
  expect(await left()).toBe(36);
  on('2026-03-17');
  expect(await left()).toBe(34);
  expect(await told(id)).toEqual([
    '2026-03-12 Not confirmed. ',
    '2026-02-26 Done. Said by Alex.',
    '2026-02-05 Not confirmed. ',
  ]);
});

test('a correction’s name is not put to days someone else said later', async () => {
  const id = await order();
  on('2026-02-04');
  await arrive(id);
  await put(id, { kind: 'dates', orderedOn: '2026-02-02', arrivedOn: '2026-02-03' });
  await send('DELETE', `/orders/${id}/arrived`, { ago: 0 });
  on('2026-02-09');
  await arriveAs(id, 0, sam);
  expect((await told(litter))[0]).not.toContain('Corrected by Alex');
});

test('a pattern whose next day is set doesn’t add days it never came round', async () => {
  const { id, part } = await treatment();
  on('2026-02-20');
  await send('PUT', `/routines/${id}/parts/${part}`, pattern('2026-02-23', 1));
  on('2026-02-25');
  expect((await told(id)).map((line) => line.slice(0, 10))).toEqual([
    '2026-02-19',
    '2026-02-12',
    '2026-02-05',
  ]);
});

test.each([
  'Australia/Sydney',
  'America/New_York',
  'Australia/Lord_Howe',
  'Pacific/Kiritimati',
  'Europe/London',
])(
  'what is left is right through any removing, bringing back and doing: %s',
  async (timeZone) => {
    db.prepare('UPDATE household SET time_zone = ?').run(timeZone);
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    for (let round = 0; round < 4; round += 1) {
      clock = new Date(Date.UTC(2026, random(12), 1 + random(28), random(24), random(60)));
      const day = () => todayIn(timeZone, clock);
      const start = day();
      const [id, part, tablets] = [randomUUID(), randomUUID(), randomUUID()];
      const every = 1 + random(3);
      const item = async () =>
        (await send('GET', '/items')).items.find((one) => one.id === tablets);
      await send('POST', '/tracked', { id: tablets, name: `Tablets ${round}`, ago: 0 });
      await send('POST', '/routines', { id, name: `Cat treatment ${round}`, ago: 0 });
      await send('PUT', `/routines/${id}/parts/${part}`, pattern(start, every, 'day'));
      await send('PUT', `/routines/${id}/portions/${randomUUID()}`, {
        version: randomUUID(),
        name: null,
        itemId: tablets,
        halves: 1,
        ago: 0,
      });
      await send('POST', `/items/${tablets}/count`, { id: randomUUID(), halves: 200, ago: 0 });
      const comes = (d: string) =>
        Math.round((Date.parse(d) - Date.parse(start)) / 864e5) % every === 0;
      let away = false;
      let used = 0;
      const log: string[] = [];
      const done = new Set<string>();
      for (let step = 0; step < 40; step += 1) {
        const today = day();
        for (let n = random(4); n > 0; n -= 1) {
          clock = new Date(clock.getTime() + 60_000);
          if (day() !== today) break;
          const what = random(3);
          if (what === 0 && !away) {
            await remove(id);
            away = true;
            log.push(`${today} removed`);
          } else if (what === 1 && away) {
            await put(id, { kind: 'bringBack' });
            away = false;
            log.push(`${today} back`);
          } else if (what === 2 && !away && comes(today)) {
            await markDone(id, today);
            done.add(today);
            log.push(`${today} done`);
          }
        }
        const { supply, uses = [] } = (await item()) ?? {};
        const now = supply?.count && leftNow(supply.count, uses, day());
        if (day() === today) {
          expect(now, `${timeZone} ${round} every ${every} on ${today}: ${log.join(', ')}`).toBe(
            200 - used - (done.has(today) ? 1 : 0),
          );
        }
        if (comes(today) && (!away || done.has(today))) used += 1;
        while (day() === today) clock = new Date(clock.getTime() + (1 + random(23)) * 3_600_000);
        // Never skip a day.
      }
    }
  },
  30_000,
);

const phones: string[] = [];
async function reminders(day: string, time: string) {
  on(day, time);
  const push = async (_: unknown, { title }: { title: string }) => {
    phones.push(title);
    return 'sent' as const;
  };
  const from = phones.length;
  planReminders(db, clock);
  await sendReminders(db, () => clock, push);
  await clearReminders(db, () => clock, push);
  return phones.slice(from);
}
const turnOn = () =>
  app.inject({
    method: 'PUT',
    url: '/api/push',
    payload: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/phone',
      p256dh: 'k'.repeat(87),
      auth: 'a'.repeat(22),
    },
    headers: { cookie: alex },
  });
const at9 = (id: string) =>
  send('PUT', `/routines/${id}/reminder`, { daysBefore: 0, at: '09:00', ago: 0 });

test('reminders at its own time, after being away', async () => {
  await turnOn();
  const { id } = await treatment();
  await at9(id);
  on('2026-02-04');
  await remove(id);
  expect(await reminders('2026-02-05', '09:00')).toEqual([]);
  on('2026-02-10');
  await put(id, { kind: 'bringBack' });
  expect(await reminders('2026-02-10', '09:01')).toEqual([]);
  expect(await reminders('2026-02-12', '08:59')).toEqual([]);
  expect(await reminders('2026-02-12', '09:00')).toEqual(['Cat treatment: today']);
  expect(await reminders('2026-02-12', '09:01')).toEqual([]);
});

test('the summary and the nudge follow a correction made before them', async () => {
  await turnOn();
  await send('PUT', `/items/${litter}/lead-time`, { days: 3, ago: 0 });
  const lowId = await low();
  const id = await order();
  on('2026-02-03');
  await arrive(id);
  expect(await reminders('2026-02-04', '08:00')).toEqual([]);
  on('2026-02-04', '10:00');
  await put(id, { kind: 'notSo', what: 'order' });
  expect((await item()).low?.id).toBe(lowId);
  expect(await reminders('2026-02-05', '08:00')).toEqual(['Cat litter: order by tomorrow']);
  expect(await reminders('2026-02-06', '08:00')).toHaveLength(1);
  expect(await reminders('2026-02-06', '18:00')).toEqual(['Last day for Cat litter']);
  expect(await reminders('2026-02-06', '18:01')).toEqual([]);
});

test('nothing can be read, changed or undone from another Household', async () => {
  const id = await order();
  const { id: bins } = await treatment();
  const fixed = await put(litter, { kind: 'rename', name: 'Clumping litter' });
  db.exec("INSERT INTO household VALUES ('other', 'Other House', 'Europe/London', '2026-02-02')");
  db.exec("INSERT INTO person VALUES ('pat', 'Pat', '2026-02-02')");
  db.exec("INSERT INTO household_person (household_id, person_id) VALUES ('other', 'pat')");
  // Sam is in both.
  db.exec("INSERT INTO household_person (household_id, person_id) VALUES ('other', 'sam')");
  const pat = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, 'pat', clock).code, clock)}`;
  const ask = async (
    house: string,
    method: Method,
    path: string,
    cookie: string,
    payload?: object,
  ) =>
    app.inject({
      method,
      url: `/api/households/${house}${path}`,
      payload,
      headers: { cookie, 'orbit-answer': 'everything' },
    });
  for (const [method, path, payload] of [
    ['GET', `/history?of=${litter}`],
    ['GET', '/history'],
    ['PUT', `/fixes/${randomUUID()}`, { about: id, fix: { kind: 'notSo', what: 'order' }, ago: 0 }],
    ['DELETE', `/fixes/${fixed}`, { ago: 0 }],
  ] as [Method, string, object?][]) {
    expect((await ask(home, method, path, pat, payload)).statusCode).toBeGreaterThanOrEqual(403);
  }
  for (const cookie of [pat, sam]) {
    expect((await ask('other', 'GET', `/history?of=${litter}`, cookie)).statusCode).toBe(404);
    expect((await ask('other', 'GET', '/history', cookie)).json()).toEqual({
      happened: [],
      more: false,
    });
    await ask('other', 'DELETE', `/fixes/${fixed}`, cookie, { ago: 0 });
    for (const [about, fix] of [
      [id, { kind: 'notSo', what: 'order' }],
      [bins, { kind: 'notDone', on: '2026-02-05' }],
      [bins, { kind: 'rename', name: 'x' }],
    ]) {
      const reply = await ask('other', 'PUT', `/fixes/${randomUUID()}`, cookie, {
        about,
        fix,
        ago: 0,
      });
      expect(reply.statusCode).toBe(404);
    }
  }
  expect((await item()).name).toBe('Clumping litter');
  expect((await item()).order?.id).toBe(id);
});

test('a correction about something whose id became another’s, sent twice and undone', async () => {
  await send('POST', '/tracked', { id: randomUUID(), name: 'Tea', ago: 0 }, sam);
  const mine = randomUUID();
  await send('POST', '/tracked', { id: mine, name: 'tea', ago: 0 });
  const fixId = randomUUID();
  const change = { about: mine, fix: { kind: 'rename', name: 'Green tea' }, ago: 0 };
  await send('PUT', `/fixes/${fixId}`, change);
  await send('PUT', `/fixes/${fixId}`, change);
  const names = async () => (await send('GET', '/items')).items.map(({ name }) => name);
  expect(await names()).toEqual(['Cat litter', 'Green tea']);
  await undo(fixId);
  await send('PUT', `/fixes/${fixId}`, change); // Late, and already taken back.
  await undo(fixId);
  expect(await names()).toEqual(['Cat litter', 'Tea']);
  await undo(randomUUID()); // Without its correction.
});

test('a backup dated later than now doesn’t stop them, or hide that they stopped', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-tester-'));
  try {
    openDb(dir).close();
    takeBackup(dir, new Date('2036-01-01T00:00:00Z')); // The server's clock was wrong.
    const now = new Date('2026-06-01T00:00:00Z');
    const stop = startBackups(dir, () => now, 1e8);
    stop();
    expect.soft(listBackups(dir)).toHaveLength(2);
    expect.soft(backupState(dir, new Date('2026-07-01T00:00:00Z')).late).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Orbit still opens when the backups can’t be read', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-tester-'));
  writeFileSync(join(dir, 'backups'), '');
  const other = await buildApp({ db, now: () => clock, backup: () => backupState(dir, clock) });
  const reply = await other.inject({ url: '/api/session', headers: { cookie: alex } });
  await other.close();
  rmSync(dir, { recursive: true, force: true });
  expect(reply.statusCode).toBe(200);
});

test('brought back by two People, it stays until both take that back', async () => {
  const { id } = await treatment();
  on('2026-02-10');
  await remove(id);
  on('2026-02-20');
  const first = await put(id, { kind: 'bringBack' });
  const second = await put(id, { kind: 'bringBack' }, { cookie: sam });
  await undo(first);
  on('2026-02-28');
  expect(await left()).toBe(36); // The 5th and the 26th.
  await undo(second, sam);
  expect((await send('GET', '/items')).routines).toEqual([]);
});

test('undoing a bringing back after it was removed again changes nothing', async () => {
  const { id } = await treatment();
  on('2026-02-10');
  await remove(id);
  on('2026-02-20');
  const back = await put(id, { kind: 'bringBack' });
  on('2026-02-27');
  await remove(id);
  await undo(back, alex, 400);
  on('2026-03-04');
  await put(id, { kind: 'bringBack' });
  expect(await left()).toBe(36);
});

test('said by two People not to be done, it takes both to take it back', async () => {
  const { id } = await treatment();
  on('2026-02-05');
  await markDone(id, '2026-02-05');
  const first = await put(id, { kind: 'notDone', on: '2026-02-05' });
  const second = await put(id, { kind: 'notDone', on: '2026-02-05' }, { cookie: sam });
  const done = async () => (await send('GET', '/items')).routines[0]?.done;
  await undo(first);
  expect(await done()).toEqual([]);
  await undo(second, sam);
  expect(await done()).toEqual(['2026-02-05']);
});

test('undoing a corrected arrival gives back the report it dealt with, and the other way', async () => {
  const id = await order();
  on('2026-02-05');
  await low();
  on('2026-02-06');
  await arrive(id, 0);
  const fixed = await put(id, { kind: 'dates', arrivedOn: '2026-02-03' });
  expect((await item()).low).not.toBeNull();
  await undo(fixed);
  expect((await item()).low).toBeNull();
});

test('both said it never happened, and both take that back, so all is as it was', async () => {
  await low();
  const id = await order();
  await arrive(id);
  const before = [await item(), await told(litter)];
  const first = await put(id, { kind: 'notSo', what: 'order' });
  const second = await put(id, { kind: 'notSo', what: 'order' }, { cookie: sam });
  await undo(first);
  expect((await item()).low).not.toBeNull();
  await undo(second, sam);
  expect([await item(), await told(litter)]).toEqual(before);
});

test('a day that can’t be put back yet says so, and can be once nothing is in the way', async () => {
  const id = await order();
  on('2026-02-09');
  await arrive(id);
  const before = await told(litter);
  const ordered = await put(id, { kind: 'dates', orderedOn: '2026-01-29' });
  const arrived = await put(id, { kind: 'dates', arrivedOn: '2026-01-31' }, { cookie: sam });
  await undo(ordered, alex, 400);
  expect((await told(litter))[0]).toContain('Ordered Thu 29 Jan');
  await undo(arrived, sam);
  expect((await told(litter))[0]).toContain('Corrected by Alex.');
  await undo(ordered);
  expect(await told(litter)).toEqual(before);
});

test('undoing never brings back an arrival older than one said since', async () => {
  const id = await order();
  on('2026-02-04');
  await arrive(id);
  const first = await put(id, { kind: 'dates', arrivedOn: '2026-02-03' });
  await send('DELETE', `/orders/${id}/arrived`, { ago: 0 });
  on('2026-02-10');
  await arriveAs(id, 0, sam);
  const second = await put(id, { kind: 'dates', arrivedOn: '2026-02-09' }, { cookie: sam });
  await undo(first, alex, 400);
  await undo(second, sam);
  expect((await told(litter))[0]).toContain('2026-02-10 Arrived');
});

test('undoing two bringings back leaves it removed when it was last removed', async () => {
  const { id } = await treatment();
  on('2026-02-06');
  await remove(id);
  on('2026-02-10');
  const first = await put(id, { kind: 'bringBack' });
  on('2026-02-20');
  await send('PUT', `/routines/${id}/removed`, { ago: 0 }, sam);
  const before = await told(id);
  const second = await put(id, { kind: 'bringBack' }, { cookie: sam });
  await undo(first, alex, 400);
  await undo(second, sam);
  expect(await told(id)).toEqual(before);
});

test.each([true, false])(
  'a Done sent while it was said not to be done counts once nobody says so, first undone first: %s',
  async (inOrder) => {
    const { id } = await treatment();
    on('2026-02-05');
    await markDone(id, '2026-02-05');
    on('2026-02-07');
    const wrong = await put(id, { kind: 'notDone', on: '2026-02-05' });
    const also = await put(id, { kind: 'notDone', on: '2026-02-05' }, { cookie: sam });
    await markDone(id, '2026-02-05', sam, 2 * DAY);
    await (inOrder ? undo(wrong) : undo(also, sam));
    expect((await send('GET', '/items')).routines[0]?.done).toEqual([]);
    await (inOrder ? undo(also, sam) : undo(wrong));
    expect((await told(id))[0]).toContain('Said by Alex and Sam');
  },
);

test('an open report comes back in place of the one that took its place', async () => {
  await low();
  const id = await order();
  on('2026-02-05');
  await arrive(id);
  on('2026-02-20');
  const lowId = await low();
  const report = await put(lowId, { kind: 'notSo', what: 'low' });
  const never = await put(id, { kind: 'notSo', what: 'order' }, { cookie: sam });
  expect((await item()).low?.noticedOn).toBe('2026-02-02');
  await undo(report);
  expect((await item()).low?.id).toBe(lowId);
  await undo(never, sam);
  expect((await item()).low?.id).toBe(lowId);
});
