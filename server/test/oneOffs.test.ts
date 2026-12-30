import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import type { Happened } from '../../shared/src/history.ts';
import { nudge } from '../../shared/src/reminders.ts';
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
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES (?, 'sam')").run(home);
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
/** Done, as a phone says so. It says "arrived" if it knows it was booked. */
const finish = (id: string, { ago = 0, who = alex } = {}) =>
  items('POST', `/items/${latch}/got`, { id, since: '2026-03-02', orders: 0, ago }, who);
const undo = (id: string, { ago = 0, who = alex } = {}) =>
  items('DELETE', `/orders/${id}/got`, { ago }, who);
const arrive = (id: string, { daysAgo = 0 as number | null, ago = 0, who = alex } = {}) =>
  items('PUT', `/orders/${id}/arrived`, { daysAgo, ago }, who);
const unarrive = (id: string, who = alex) =>
  items('DELETE', `/orders/${id}/arrived`, { ago: 0 }, who);
const book = (id: string, { who = alex, ago = 0 } = {}) =>
  items('POST', `/items/${latch}/orders`, { id, ago }, who);
const say = (question: string, value: unknown, { ago = 0, who = alex } = {}) =>
  items('PUT', `/items/${latch}/answers/${question}`, { value, ago }, who);
const wrong = (about: string, id = randomUUID()) =>
  items('PUT', `/fixes/${id}`, { about, fix: { kind: 'notSo', what: 'order' }, ago: 0 });
const happened = async (): Promise<Happened[]> =>
  (await send('GET', `/history?of=${latch}`)).json().happened;

test('it is kept with the day it needs doing by', async () => {
  expect(await items('GET', '/items')).toMatchObject([
    { name: 'Fix the gate latch', kind: 'service', oneOff: 1, by: '2026-03-13' },
  ]);
});

test('Done takes it away and says who did it, however often it is sent', async () => {
  later(3 * DAY);
  const id = randomUUID();
  expect(await finish(id, { ago: 2 * DAY })).toEqual([]);
  later(60);
  expect(await finish(id, { ago: 2 * DAY + 60 })).toEqual([]);
  expect(await happened()).toMatchObject([
    { kind: 'order', id, got: true, arrivedOn: '2026-03-03', by: 'Alex', of: { removed: false } },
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
  expect(await finish(randomUUID())).toEqual([]);
});

test('a booking is what was done, on the day it was, and undoing leaves it booked', async () => {
  const id = randomUUID();
  await book(id);
  later(4 * DAY);
  expect(await arrive(id, { daysAgo: 1 })).toEqual([]);
  expect(await happened()).toMatchObject([
    { id, got: false, orderedOn: '2026-03-02', arrivedOn: '2026-03-05' },
  ]);
  expect(await unarrive(id)).toMatchObject([{ order: { id, orderedOn: '2026-03-02' } }]);
  expect(await arrive(id, { daysAgo: null })).toEqual([]);
  expect(await happened()).toMatchObject([{ id, arrived: true, arrivedOn: null }]);
});

test('done by someone who had not heard it was booked keeps the day they did it', async () => {
  later(2 * DAY);
  const [theirs, mine] = [randomUUID(), randomUUID()];
  await book(theirs, { who: sam });
  expect(await finish(mine, { ago: DAY })).toEqual([]);
  const all = await happened();
  expect(all.find(({ id }) => id === mine)).toMatchObject({ arrivedOn: '2026-03-03' });
  expect(await undo(mine)).toMatchObject([{ order: { id: theirs } }]);
});

test('two people saying so is one Done, which stands until both take it back', async () => {
  const [mine, theirs] = [randomUUID(), randomUUID()];
  await finish(mine);
  later(60);
  expect(await finish(theirs, { who: sam })).toEqual([]);
  expect(await happened()).toMatchObject([{ id: mine, by: 'Alex' }]);
  expect(await undo(mine)).toEqual([]);
  expect(await happened()).toHaveLength(1);
  expect(await undo(theirs, { who: sam })).toHaveLength(1);
  expect(await happened()).toEqual([]);
});

test('removing it and doing it are both kept, and each is undone by itself', async () => {
  const id = randomUUID();
  await finish(id);
  await items('PUT', `/items/${latch}/removed`, { ago: 0 }, sam);
  expect((await happened()).map(({ kind }) => kind).sort()).toEqual(['order', 'removed']);
  expect(await undo(id)).toEqual([]);
  expect(await happened()).toMatchObject([{ kind: 'removed', by: 'Sam' }]);
  expect(await items('DELETE', `/items/${latch}/removed`, undefined, sam)).toHaveLength(1);
  // The other way round.
  const again = randomUUID();
  await finish(again);
  await items('PUT', `/items/${latch}/removed`, { ago: 0 }, sam);
  expect(await items('DELETE', `/items/${latch}/removed`, undefined, sam)).toEqual([]);
  expect(await undo(again)).toHaveLength(1);
});

test('someone who says it needs doing every so often keeps it, whichever comes first', async () => {
  later(100);
  await say('oneOff', null, { who: sam });
  const id = randomUUID();
  expect(await finish(id)).toHaveLength(1);
  expect(await happened()).toHaveLength(1);
  expect(await undo(id)).toHaveLength(1);
  expect(await happened()).toEqual([]);
  // To be done once again. What was done before that doesn't count.
  await finish(randomUUID());
  later(60);
  expect(await say('oneOff', 1)).toHaveLength(1);
  later(60);
  expect(await finish(randomUUID())).toEqual([]);
  expect(await say('oneOff', null, { ago: 90, who: sam })).toEqual([]);
  expect(await say('oneOff', null, { who: sam })).toHaveLength(1);
  expect(await happened()).toHaveLength(2);
});

test('one done earlier the same day, before it was only once, is not mistaken for this one', async () => {
  await say('oneOff', null);
  await finish(randomUUID());
  later(60);
  expect(await say('oneOff', 1)).toHaveLength(1);
  later(60);
  const id = randomUUID();
  const news = { id, since: '2026-03-01', orders: 0, ago: 0 };
  expect(await items('POST', `/items/${latch}/got`, news)).toEqual([]);
  expect(await happened()).toHaveLength(2);
});

test('said to be only once again by someone else, it stays done', async () => {
  later(60);
  await finish(randomUUID());
  later(60);
  expect(await say('oneOff', 1, { who: sam })).toEqual([]);
});

test('its name is free once done, and undoing never makes two of one name', async () => {
  const id = randomUUID();
  await finish(id);
  later(60);
  const again = await oneOff('fix the gate latch', 'any');
  expect(await undo(id)).toMatchObject([{ id: again }]);
  expect(await happened()).toHaveLength(1);
});

test('the same is so of a booking', async () => {
  const id = randomUUID();
  await book(id);
  await arrive(id);
  later(60);
  const again = await oneOff('Fix the gate latch', 'any');
  expect(await unarrive(id)).toMatchObject([{ id: again }]);
  expect(await happened()).toMatchObject([{ id, arrived: true }]);
});

test('this didn’t happen brings it back, and undoing that takes it away', async () => {
  const id = randomUUID();
  await finish(id);
  later(DAY);
  const fix = randomUUID();
  expect(await wrong(id, fix)).toMatchObject([{ id: latch, by: '2026-03-13' }]);
  expect(await happened()).toEqual([]);
  expect(await items('DELETE', `/fixes/${fix}`, { ago: 0 })).toEqual([]);
  expect(await happened()).toMatchObject([{ id }]);
  // Not while something else has its name.
  await oneOff('Fix the gate latch', 'any');
  const refused = await send('PUT', `/fixes/${randomUUID()}`, {
    about: id,
    fix: { kind: 'notSo', what: 'order' },
    ago: 0,
  });
  expect(refused.json()).toEqual({ error: 'name_used' });
  expect(await happened()).toMatchObject([{ id }]);
});

test('undoing a correction keeps something that now needs doing every so often', async () => {
  const id = randomUUID();
  await finish(id);
  const fix = randomUUID();
  await wrong(id, fix);
  later(60);
  await say('oneOff', null, { who: sam });
  expect(await items('DELETE', `/fixes/${fix}`, { ago: 0 })).toHaveLength(1);
  expect(await happened()).toMatchObject([{ id }]);
});

test('one reported Running low is dealt with, and is again if that is undone', async () => {
  const lowId = randomUUID();
  await items('POST', `/items/${latch}/running-low`, { id: lowId, ago: 0 });
  later(60);
  const id = randomUUID();
  expect(await finish(id)).toEqual([]);
  expect((await undo(id))[0]?.low).toMatchObject({ id: lowId });
  // As an older phone would say it.
  expect(await items('PUT', `/running-low/${lowId}/got-it`, { ago: 0 })).toEqual([]);
  expect(await items('DELETE', `/running-low/${lowId}/got-it`, { ago: 0 })).toHaveLength(1);
});

test('its reminder’s Done button is accepted, and it is said to be done today', async () => {
  later(5 * DAY);
  const [item] = await items('GET', '/items');
  const { canFinish } = (item && nudge(item, '2026-03-13')) ?? {};
  const id = randomUUID();
  const since = canFinish?.on;
  expect(await items('POST', `/items/${latch}/got`, { id, since, orders: 0, ago: 0 })).toEqual([]);
  expect(await happened()).toMatchObject([{ id, arrivedOn: '2026-03-07' }]);
});

test('nothing in another Household can be done or undone', async () => {
  db.exec("INSERT INTO household VALUES ('other', 'Other House', 'Europe/London', '2026-03-02')");
  const id = randomUUID();
  await finish(id);
  db.exec("UPDATE item SET household_id = 'other'");
  const body = { id: randomUUID(), since: '2026-03-02', orders: 0, ago: 0 };
  expect((await send('POST', `/items/${latch}/got`, body)).statusCode).toBe(404);
  await undo(id);
  expect(db.prepare('SELECT undone_at FROM item_order').get()?.undone_at).toBeNull();
});

test('something bought while it was thought to be bought is not its Done', async () => {
  later(60);
  // From a phone that doesn't know it was only once.
  await say('kind', 'buy', { who: sam });
  later(60);
  expect(await finish(randomUUID(), { who: sam })).toHaveLength(1);
  later(60);
  expect(await say('kind', 'service')).toHaveLength(1);
  expect(await say('oneOff', 1)).toHaveLength(1);
  later(60);
  expect(await finish(randomUUID())).toEqual([]);
});

test('booked by someone who had not heard it was done, it is still done, and can be undone', async () => {
  const [first, late] = [randomUUID(), randomUUID()];
  await book(first);
  await arrive(first);
  later(60);
  expect(await book(late, { who: sam })).toEqual([]);
  expect(await unarrive(first)).toMatchObject([{ order: { id: first } }]);
  const mine = randomUUID();
  await arrive(first);
  await wrong(first);
  await finish(mine);
  await book(randomUUID(), { who: sam, ago: 30 });
  expect(await undo(mine)).toMatchObject([{ order: null }]);
});

test('no way of bringing it back makes two of one name', async () => {
  const lowId = randomUUID();
  await items('POST', `/items/${latch}/running-low`, { id: lowId, ago: 0 });
  await items('PUT', `/running-low/${lowId}/got-it`, { ago: 0 });
  // Its name is free, even for something being renamed.
  later(60);
  const other = await oneOff('Mend the gate', 'any');
  const rename = { about: other, fix: { kind: 'rename', name: 'Fix the gate latch' }, ago: 0 };
  expect(await items('PUT', `/fixes/${randomUUID()}`, rename)).toMatchObject([{ id: other }]);
  later(60);
  for (const [question, value] of [
    ['oneOff', null],
    ['kind', 'buy'],
  ]) {
    const reply = await send('PUT', `/items/${latch}/answers/${question}`, { value, ago: 0 });
    expect(reply.json()).toEqual({ error: 'name_used' });
  }
  expect(await items('DELETE', `/running-low/${lowId}/got-it`, { ago: 0 })).toHaveLength(1);
});

test('one whose Done was wrong comes back even if more is known since than that it was low', async () => {
  await items('POST', `/items/${latch}/running-low`, { id: randomUUID(), ago: 0 });
  later(60);
  const id = randomUUID();
  await finish(id);
  later(60);
  await items('POST', `/items/${latch}/supply`, { id: randomUUID(), days: 5, ago: 0 });
  expect(await wrong(id)).toMatchObject([{ id: latch, low: null }]);
});

test('what it is to do with is kept, even as nothing in particular, and a late one doesn’t replace it', async () => {
  const topic = async () => (await items('GET', '/items'))[0]?.topic;
  expect(await topic()).toBeUndefined();
  await say('topic', ' garden ');
  expect(await topic()).toBe('Garden');
  later(60);
  await say('topic', '', { who: sam });
  expect(await topic()).toBe('');
  await say('topic', 'Home', { ago: 50 });
  expect(await topic()).toBe('');
  later(60);
  await say('topic', null);
  expect(await topic()).toBeUndefined();
});
