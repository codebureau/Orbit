import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import type { Happened } from '../../shared/src/history.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

const DAY = 24 * 60 * 60;
let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let sam: string;
let latch: string;

beforeEach(async () => {
  clock = new Date('2026-03-01T20:00:00Z'); // Already Monday 2 March in Sydney.
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = {
    personName: 'Alex',
    householdName: 'Sample House',
    timeZone: 'Australia/Sydney',
  };
  alex = `orbit_device=${setUp(db, names, clock)}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  db.prepare("INSERT INTO household_person VALUES (?, 'sam')").run(home);
  sam = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, 'sam', clock).code, clock)}`;
  latch = await oneOff('Fix the gate latch', '2026-03-13');
});

afterEach(async () => {
  await app.close();
  db.close();
});

const later = (seconds: number) => {
  clock = new Date(clock.getTime() + seconds * 1000);
};
const send = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  payload?: object,
  cookie = alex,
) => app.inject({ method, url: `/api/households/${home}${path}`, payload, headers: { cookie } });
async function items(...args: Parameters<typeof send>): Promise<Item[]> {
  const reply = await send(...args);
  expect(reply.statusCode, reply.body).toBe(200);
  return reply.json();
}
async function oneOff(name: string, by: string) {
  const id = randomUUID();
  await items('POST', '/tracked', { id, name, ago: 0 });
  await items('PUT', `/items/${id}/answers/kind`, { value: 'service', ago: 0 });
  await items('PUT', `/items/${id}/answers/oneOff`, { value: 1, ago: 0 });
  await items('PUT', `/items/${id}/answers/by`, { value: by, ago: 0 });
  return id;
}
const finish = (
  id: string,
  { ago = 0, daysAgo = 0 as number | null, who = alex, item = latch } = {},
) => items('POST', `/items/${item}/finished`, { id, daysAgo, ago }, who);
const undo = (id: string, { ago = 0, who = alex } = {}) =>
  items('DELETE', `/orders/${id}/finished`, { ago }, who);
const happened = async (): Promise<Happened[]> =>
  (await send('GET', `/history?of=${latch}`)).json().happened;
const book = (id: string, who = alex) =>
  items('POST', `/items/${latch}/orders`, { id, ago: 0 }, who);

test('it is kept with the day it needs doing by', async () => {
  expect(await items('GET', '/items')).toMatchObject([
    { name: 'Fix the gate latch', kind: 'service', oneOff: 1, by: '2026-03-13' },
  ]);
});

test('Done takes it away and says who did it, however often it is sent', async () => {
  const id = randomUUID();
  expect(await finish(id, { ago: 2 * DAY })).toEqual([]);
  later(60);
  expect(await finish(id, { ago: 2 * DAY + 60 })).toEqual([]);
  expect(await happened()).toMatchObject([
    { kind: 'order', id, got: true, arrivedOn: '2026-02-28', by: 'Alex', of: { removed: false } },
  ]);
});

test('undoing brings it back as it was, and a late repeat of Done does not finish it again', async () => {
  const before = await items('GET', '/items');
  const id = randomUUID();
  await finish(id);
  later(5);
  expect(await undo(id)).toEqual(before);
  expect(await undo(id)).toEqual(before);
  expect(await finish(id)).toEqual(before);
  expect(await happened()).toEqual([]);
  // Done again is a new one.
  expect(await finish(randomUUID())).toEqual([]);
});

test('a booking is what was done, on the day it was, and undoing leaves it booked', async () => {
  const id = randomUUID();
  await book(id);
  later(4 * DAY);
  expect(await finish(id, { daysAgo: 1 })).toEqual([]);
  expect(await happened()).toMatchObject([
    { id, got: false, orderedOn: '2026-03-02', arrivedOn: '2026-03-05' },
  ]);
  expect(await undo(id)).toMatchObject([{ order: { id, orderedOn: '2026-03-02' } }]);
  expect(await finish(id, { daysAgo: null })).toEqual([]);
  expect(await happened()).toMatchObject([{ id, arrived: true, arrivedOn: null }]);
});

test('done by someone who had not heard it was booked is that same one', async () => {
  const [theirs, mine] = [randomUUID(), randomUUID()];
  await book(theirs, sam);
  expect(await finish(mine)).toEqual([]);
  expect(await happened()).toMatchObject([{ id: theirs, by: 'Sam', arrivedBy: 'Alex' }]);
  expect(await undo(mine)).toMatchObject([{ order: { id: theirs } }]);
});

test('two people saying so is one Done, which only the first can undo', async () => {
  const [mine, theirs] = [randomUUID(), randomUUID()];
  await finish(mine);
  later(60);
  expect(await finish(theirs, { who: sam })).toEqual([]);
  expect(await happened()).toMatchObject([{ id: mine, by: 'Alex' }]);
  expect(await undo(theirs, { who: sam })).toEqual([]);
  expect(await undo(mine)).toHaveLength(1);
});

test('done and removed at once says Done, and undoing either leaves the other', async () => {
  await items('PUT', `/items/${latch}/removed`, { ago: 0 }, sam);
  later(60);
  const id = randomUUID();
  expect(await finish(id, { ago: 120 })).toEqual([]);
  expect(await happened()).toMatchObject([{ kind: 'order', id }]);
  expect(await items('DELETE', `/items/${latch}/removed`, undefined, sam)).toEqual([]);
  expect(await undo(id)).toEqual([]);
  expect(await happened()).toMatchObject([{ kind: 'removed', by: 'Sam' }]);
  expect(await items('DELETE', `/items/${latch}/removed`, undefined, sam)).toHaveLength(1);
});

test('someone who has since said it needs doing every so often keeps it', async () => {
  await items('PUT', `/items/${latch}/answers/oneOff`, { value: null, ago: 0 }, sam);
  expect(await finish(randomUUID())).toMatchObject([{ name: 'Fix the gate latch' }]);
  expect(await happened()).toHaveLength(1);
});

test('its name is free once done, and undoing never makes two of one name', async () => {
  const id = randomUUID();
  await finish(id);
  const again = await oneOff('fix the gate latch', 'any');
  expect(await undo(id)).toMatchObject([{ id: again }]);
  expect(await happened()).toHaveLength(1);
});

test('this didn’t happen brings it back, and undoing that takes it away', async () => {
  const id = randomUUID();
  await finish(id);
  later(DAY);
  const fix = `/fixes/${randomUUID()}`;
  const wrong = { about: id, fix: { kind: 'notSo', what: 'order' }, ago: 0 };
  expect(await items('PUT', fix, wrong)).toMatchObject([{ id: latch, by: '2026-03-13' }]);
  expect(await happened()).toEqual([]);
  expect(await items('DELETE', fix, { ago: 0 })).toEqual([]);
  expect(await happened()).toMatchObject([{ id }]);
  // Not while something else has its name.
  await oneOff('Fix the gate latch', 'any');
  const refused = await send('PUT', `/fixes/${randomUUID()}`, wrong);
  expect(refused.json()).toEqual({ error: 'name_used' });
  expect(await happened()).toMatchObject([{ id }]);
});

test('one reported Running low is dealt with, and is again if that is undone', async () => {
  await items('POST', `/items/${latch}/running-low`, { id: randomUUID(), ago: 0 });
  later(60);
  const id = randomUUID();
  await finish(id);
  expect(db.prepare('SELECT count(*) n FROM running_low WHERE got_at IS NULL').get()?.n).toBe(0);
  expect((await undo(id))[0]?.low).not.toBeNull();
});

test('nothing in another Household can be finished', async () => {
  db.exec("INSERT INTO household VALUES ('other', 'Other House', 'Europe/London', '2026-03-02')");
  const id = randomUUID();
  await finish(id);
  db.exec("UPDATE item SET household_id = 'other'");
  const body = { id: randomUUID(), daysAgo: 0, ago: 0 };
  expect((await send('POST', `/items/${latch}/finished`, body)).statusCode).toBe(404);
  await undo(id);
  expect(db.prepare('SELECT finished FROM item').get()?.finished).toBe(id);
});
