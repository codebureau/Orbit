import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { todayIn } from '../../shared/src/dates.ts';
import { type History, historyWords } from '../../shared/src/history.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

const zone = 'Australia/Sydney';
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

beforeEach(async () => {
  on('2026-03-02');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = { personName: 'Alex', householdName: 'Sample House', timeZone: zone };
  alex = `orbit_device=${setUp(db, names, clock)}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES (?, 'sam')").run(home);
  sam = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, 'sam', clock).code, clock)}`;
  litter = randomUUID();
  await send('POST', '/tracked', { id: litter, name: 'Cat litter', ago: 0 });
});
afterEach(async () => {
  await app.close();
  db.close();
});

async function send(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  payload?: object,
  cookie = alex,
) {
  const url = `/api/households/${home}${path}`;
  const reply = await app.inject({ method, url, payload, headers: { cookie } });
  expect(reply.statusCode, reply.body).toBe(200);
  return reply.json();
}
const history = (query = ''): Promise<History> => send('GET', `/history${query}`);
/** As it reads on the phone. */
const told = async (query = '') =>
  (await history(query)).happened.map((one) => {
    const { what, detail } = historyWords(one, todayIn(zone, clock));
    return [one.day, one.of.name, what, detail];
  });

test('an Item says what happened to it, newest first, and who said so', async () => {
  const [lowId, order, count, later] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await send('POST', `/items/${litter}/running-low`, { id: lowId, ago: 0 });
  await send('POST', `/items/${litter}/orders`, { id: order, ago: 0 }, sam);
  on('2026-03-06');
  await send('PUT', `/orders/${order}/arrived`, { daysAgo: 1, ago: 0 });
  await send('POST', `/items/${litter}/supply`, { id: count, days: 35, ago: 0 });
  on('2026-04-08');
  await send('POST', `/items/${litter}/orders`, { id: later, ago: 0 });
  const other = randomUUID();
  await send('POST', '/items', { id: other, name: 'Tea', lowId: randomUUID(), ago: 0 });
  expect(await told(`?of=${litter}`)).toEqual([
    ['2026-04-08', 'Cat litter', 'Ordered', 'By Alex. On its way.'],
    ['2026-03-06', 'Cat litter', 'Said to last until about Friday', 'By Alex.'],
    [
      '2026-03-05',
      'Cat litter',
      'Arrived',
      'Ordered Mon 2 Mar by Sam, 3 days before. Said by Alex.',
    ],
    ['2026-03-02', 'Cat litter', 'Running low', 'Said by Alex.'],
  ]);
});

test('a day nobody was sure of is never made up, and one bought there and then is only got', async () => {
  const [order, lowId] = [randomUUID(), randomUUID()];
  await send('POST', `/items/${litter}/orders`, { id: order, ago: 0 });
  on('2026-03-12');
  await send('PUT', `/orders/${order}/arrived`, { daysAgo: null, ago: 0 });
  on('2026-03-20');
  await send('POST', `/items/${litter}/running-low`, { id: lowId, ago: 0 });
  on('2026-03-21');
  await send('PUT', `/running-low/${lowId}/got-it`, { ago: 0 }, sam);
  on('2026-03-30');
  const got = { id: randomUUID(), since: '2026-03-21', orders: 0, ago: 0 };
  await send('POST', `/items/${litter}/got`, got);
  expect(await told(`?of=${litter}`)).toEqual([
    ['2026-03-30', 'Cat litter', 'Got it', 'Said by Alex.'],
    ['2026-03-21', 'Cat litter', 'Got it', 'Said by Sam.'],
    ['2026-03-20', 'Cat litter', 'Running low', 'Said by Alex.'],
    [
      '2026-03-12',
      'Cat litter',
      'Arrived, on a day nobody was sure of',
      'Ordered Mon 2 Mar by Alex.',
    ],
  ]);
});

const part = (name: string, startsOn: string, every = 1) => ({
  version: randomUUID(),
  name,
  every,
  unit: 'week',
  startsOn,
  ago: 0,
});
async function bins() {
  const [id, waste] = [randomUUID(), randomUUID()];
  await send('POST', '/routines', { id, name: 'Bins', ago: 0 });
  await send('PUT', `/routines/${id}/parts/${waste}`, part('general waste', '2026-03-05'));
  await send('PUT', `/routines/${id}/parts/${randomUUID()}`, part('recycling', '2026-03-12', 2));
  await send('PUT', `/routines/${id}/cut-off`, { value: '10:00', ago: 0 });
  return { id, waste };
}

test('a Routine says each day it came round, as it was then, and never that one was missed', async () => {
  const { id, waste } = await bins();
  const done = (day: string, cookie = alex) =>
    send('POST', `/routines/${id}/done`, { id: randomUUID(), on: day, ago: 0 }, cookie);
  on('2026-03-04', '20:00');
  await done('2026-03-05');
  await done('2026-03-05', sam);
  await send('PUT', `/routines/${id}/once/2026-03-12`, { to: '2026-03-13', parts: null, ago: 0 });
  on('2026-03-19', '09:59');
  const before = await told(`?of=${id}`);
  expect(before).toEqual([
    ['2026-03-13', 'Bins', 'Not confirmed', 'General waste and recycling. Moved from Thu 12 Mar.'],
    ['2026-03-05', 'Bins', 'Done', 'General waste. Said by Alex and Sam.'],
  ]);
  on('2026-03-19', '10:00');
  const after = await told(`?of=${id}`);
  expect(after).toEqual([['2026-03-19', 'Bins', 'Not confirmed', 'General waste.'], ...before]);
  // Changing the days later changes nothing before.
  on('2026-03-20');
  await send('PUT', `/routines/${id}/parts/${waste}`, part('general waste', '2026-03-24'));
  on('2026-03-23');
  expect(await told(`?of=${id}`)).toEqual(after);
});

test('one that stays a few days is not history until it has stopped waiting', async () => {
  const { id } = await bins();
  await send('PUT', `/routines/${id}/cut-off`, { value: 'never', ago: 0 });
  on('2026-03-07');
  expect(await told(`?of=${id}`)).toEqual([]);
  on('2026-03-09');
  expect(await told(`?of=${id}`)).toEqual([
    ['2026-03-05', 'Bins', 'Not confirmed', 'General waste.'],
  ]);
});

test('the Household’s is what people did, with what was removed but not what was undone', async () => {
  const { id } = await bins();
  const mistake = randomUUID();
  await send('POST', '/items', { id: randomUUID(), name: 'Tea', lowId: mistake, ago: 0 });
  await send('DELETE', `/running-low/${mistake}`);
  on('2026-03-05');
  await send('POST', `/routines/${id}/done`, { id: randomUUID(), on: '2026-03-05', ago: 0 }, sam);
  on('2026-03-20');
  await send('PUT', `/items/${litter}/removed`, { ago: 0 });
  await send('PUT', `/routines/${id}/removed`, { ago: 0 }, sam);
  on('2026-04-20');
  expect((await told()).sort()).toEqual([
    ['2026-03-05', 'Bins', 'Done', 'General waste. Said by Sam.'],
    ['2026-03-20', 'Bins', 'Removed', 'By Sam.'],
    ['2026-03-20', 'Cat litter', 'Removed', 'By Alex.'],
  ]);
  // One removed did not come round afterwards.
  expect((await told(`?of=${id}`)).map(([day]) => day)).toEqual([
    '2026-03-20',
    '2026-03-19',
    '2026-03-12',
    '2026-03-05',
  ]);
});

test('older things are asked for, and nobody else’s are ever shown', async () => {
  for (let count = 0; count < 4; count += 1) {
    await send('POST', `/items/${litter}/count`, { id: randomUUID(), halves: count, ago: 0 });
  }
  expect(await history('?most=3')).toMatchObject({ happened: { length: 3 }, more: true });
  expect(await history('?most=4')).toMatchObject({ happened: { length: 4 }, more: false });
  expect((await history('?most=1')).happened[0]).toMatchObject({ kind: 'count', halves: 3 });
  db.exec("INSERT INTO household VALUES ('other', 'Other House', 'Europe/London', '2026-02-02')");
  db.exec(
    "INSERT INTO item (id, household_id, name, created_at, created_by) VALUES ('theirs', 'other', 'Theirs', '2026', 'sam')",
  );
  const get = (path: string) =>
    app.inject({ url: `/api/households/${path}`, headers: { cookie: alex } });
  expect((await get(`${home}/history?of=theirs`)).statusCode).toBe(404);
  expect((await get('other/history')).statusCode).toBe(404);
  expect((await get(`${home}/history?most=-1`)).statusCode).toBe(400);
});
