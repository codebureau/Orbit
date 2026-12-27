import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { setUp } from '../src/people.ts';

let db: Db;
let app: FastifyInstance;
let clock: Date;
let cookie: string;
let home: string;

beforeEach(async () => {
  clock = new Date('2026-03-01T20:00:00Z'); // Already Monday 2 March in Sydney.
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const token = setUp(
    db,
    { personName: 'Alex', householdName: 'Sample House', timeZone: 'Australia/Sydney' },
    clock,
  );
  cookie = `orbit_device=${token}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
});

afterEach(async () => {
  await app.close();
  db.close();
});

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
const send = (method: Method, path: string, payload?: object, household = home) =>
  app.inject({ method, url: `/api/households/${household}${path}`, payload, headers: { cookie } });

async function add(name: string): Promise<string> {
  const id = randomUUID();
  expect((await send('POST', '/items', { id, name })).statusCode).toBe(200);
  return id;
}
const report = (item: string, id = randomUUID()) =>
  send('POST', `/items/${item}/running-low`, { id });
const only = (reply: { json: () => Item[] }) => {
  const [item, ...others] = reply.json();
  expect(others).toEqual([]);
  if (!item) throw new Error('no Item');
  return item;
};

test('an Item needs only a name', async () => {
  await add(' Cat litter ');
  expect(only(await send('GET', '/items'))).toMatchObject({
    name: 'Cat litter',
    leadDays: null,
    usualDays: 7,
    low: null,
  });
  expect((await send('POST', '/items', { id: randomUUID(), name: ' ' })).statusCode).toBe(400);
});

test('one tap reports it, dated in the Household’s time zone, with the usual timing', async () => {
  const item = await add('Cat litter');
  const first = only(await report(item));
  expect(first.low).toMatchObject({ noticedOn: '2026-03-02', lastsDays: 7 });
  await send('PUT', `/running-low/${first.low?.id}/lasts`, { days: 3 });
  await send('PUT', `/running-low/${first.low?.id}/got-it`);
  clock = new Date('2026-04-10T01:00:00Z');
  // What they said last time is now usual.
  expect(only(await report(item)).low).toMatchObject({ noticedOn: '2026-04-10', lastsDays: 3 });
});

test('undoing a report also forgets the timing it was given', async () => {
  const item = await add('Tea');
  const low = only(await report(item)).low?.id;
  await send('PUT', `/running-low/${low}/lasts`, { days: 14 });
  expect(only(await send('DELETE', `/running-low/${low}`))).toMatchObject({
    low: null,
    usualDays: 7,
  });
  expect(only(await report(item)).low?.lastsDays).toBe(7);
});

test('reporting twice, or by two people, is one report', async () => {
  const item = await add('Tea');
  const id = randomUUID();
  await report(item, id);
  expect((await report(item, id)).statusCode).toBe(200);
  expect(only(await report(item)).low?.id).toBe(id);
  expect(db.prepare('SELECT count(*) n FROM running_low').get()?.n).toBe(1);
  // A late repeat of an old request does not bring it back.
  await send('PUT', `/running-low/${id}/got-it`);
  expect(only(await report(item, id)).low).toBeNull();
});

test('Got it can be undone, unless it has been reported again', async () => {
  const item = await add('Tea');
  const first = randomUUID();
  await report(item, first);
  expect(only(await send('PUT', `/running-low/${first}/got-it`)).low).toBeNull();
  expect(only(await send('DELETE', `/running-low/${first}/got-it`)).low?.id).toBe(first);
  await send('PUT', `/running-low/${first}/got-it`);
  const second = randomUUID();
  await report(item, second);
  expect((await send('DELETE', `/running-low/${first}/got-it`)).statusCode).toBe(200);
  expect(only(await send('GET', '/items')).low?.id).toBe(second);
});

test('Lead time is kept once given, and removing an Item hides it', async () => {
  const item = await add('Cat litter');
  expect(only(await send('PUT', `/items/${item}/lead-time`, { days: 0 })).leadDays).toBe(0);
  for (const days of [-1, 366, 1.5]) {
    const reply = await send('PUT', `/items/${item}/lead-time`, { days });
    expect(reply.statusCode).toBe(400);
  }
  expect((await send('DELETE', `/items/${item}`)).json()).toEqual([]);
});

test('every action names the Person', async () => {
  const item = await add('Tea');
  const low = only(await report(item)).low?.id;
  await send('PUT', `/items/${item}/lead-time`, { days: 3 });
  await send('PUT', `/running-low/${low}/got-it`);
  const alex = db.prepare('SELECT id FROM person').get()?.id;
  expect(db.prepare('SELECT created_by, lead_set_by FROM item').get()).toEqual({
    created_by: alex,
    lead_set_by: alex,
  });
  expect(db.prepare('SELECT reported_by, lasts_set_by, got_by FROM running_low').get()).toEqual({
    reported_by: alex,
    lasts_set_by: alex,
    got_by: alex,
  });
});

test('nothing in another Household can be seen or changed', async () => {
  const [theirItem, theirLow] = [randomUUID(), randomUUID()];
  db.exec(`
    INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02');
    INSERT INTO household VALUES ('other', 'Other House', 'Europe/London', '2026-03-02');
    INSERT INTO household_person VALUES ('other', 'sam');
    INSERT INTO item (id, household_id, name, created_at, created_by)
      VALUES ('${theirItem}', 'other', 'Tea', '2026-03-02', 'sam');
    INSERT INTO running_low
      (id, item_id, noticed_on, lasts_days, lasts_set_by, reported_at, reported_by)
      VALUES ('${theirLow}', '${theirItem}', '2026-03-02', 7, 'sam', '2026-03-02', 'sam');
  `);
  const everything = () => [
    db.prepare('SELECT * FROM item').all(),
    db.prepare('SELECT * FROM running_low').all(),
  ];
  const before = everything();
  expect((await send('GET', '/items')).json()).toEqual([]);
  const tries: [Method, string, object?][] = [
    ['POST', '/items', { id: theirItem, name: 'Mine now' }],
    ['DELETE', `/items/${theirItem}`],
    ['PUT', `/items/${theirItem}/lead-time`, { days: 1 }],
    ['POST', `/items/${theirItem}/running-low`, { id: randomUUID() }],
    ['PUT', `/running-low/${theirLow}/lasts`, { days: 1 }],
    ['PUT', `/running-low/${theirLow}/got-it`],
    ['DELETE', `/running-low/${theirLow}/got-it`],
    ['DELETE', `/running-low/${theirLow}`],
  ];
  for (const [method, path, payload] of tries) {
    // Through their own Household, and by naming the other one.
    expect((await send(method, path, payload)).statusCode, path).toBe(404);
    expect((await send(method, path, payload, 'other')).statusCode, path).toBe(404);
  }
  expect(everything()).toEqual(before);
});
