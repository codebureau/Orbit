import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything, Item } from '../../shared/src/api.ts';
import { applyTo, type Change } from '../../shared/src/changes.ts';
import { thisTime } from '../../shared/src/past.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { setUp } from '../src/people.ts';

// What an email said of something due: what it costs and who it is with, until it is done.

const zone = 'Australia/Sydney';
let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let rego: string;
let lowId: string;

beforeEach(async () => {
  clock = new Date('2026-02-02T09:00:00+11:00');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = { personName: 'Alex', householdName: 'Sample House', timeZone: zone };
  alex = `orbit_device=${setUp(db, names, clock)}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  rego = randomUUID();
  lowId = randomUUID();
  await send('POST', '/items', { id: rego, name: 'Car rego', lowId, ago: 0 });
  await send('PUT', `/items/${rego}/answers/kind`, { value: 'service', ago: 0 });
});
afterEach(async () => {
  await app.close();
  db.close();
});

async function send(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object) {
  const reply = await app.inject({
    method,
    url: `/api/households/${home}${path}`,
    payload,
    headers: { cookie: alex, 'orbit-answer': 'everything' },
  });
  return { status: reply.statusCode, all: reply.json() as Everything };
}
const lasts = (body: object, ago = 0) =>
  send('PUT', `/running-low/${lowId}/lasts`, { ...body, ago });
const now = async (): Promise<Item | undefined> =>
  (await send('GET', '/items')).all.items.find(({ id }) => id === rego);
const says = { supplier: 'Example Roads', price: 22050 };

test('what it says is kept with its day, and the phone shows the same', async () => {
  const before = (await send('GET', '/items')).all;
  const change: Change = {
    id: randomUUID(),
    at: clock.getTime(),
    itemId: rego,
    kind: 'lasts',
    lowId,
    days: 40,
    on: '2026-03-14',
    says,
  };
  const { all } = await lasts({ on: '2026-03-14', says });
  expect(all.items[0]?.low).toMatchObject({ neededOn: '2026-03-14', says });
  expect(applyTo(before, change, zone).items).toEqual(all.items);
  expect(thisTime(all.items[0] as Item)).toBe('220.50 this time. With Example Roads.');
});

test('moving the day keeps it, a newer email replaces it, and no day drops it', async () => {
  await lasts({ on: '2026-03-14', says });
  await lasts({ on: '2026-03-16' });
  expect((await now())?.low).toMatchObject({ neededOn: '2026-03-16', says });
  await lasts({ on: '2026-03-16', says: { price: 23000 } });
  expect((await now())?.low?.says).toEqual({ price: 23000 });
  await lasts({ on: '2026-03-16', says: {} });
  expect((await now())?.low).not.toHaveProperty('says');
  await lasts({ on: '2026-03-16', says });
  await lasts({ days: 14 });
  expect((await now())?.low).not.toHaveProperty('says');
});

test('one sent late doesn’t replace something newer', async () => {
  await lasts({ on: '2026-03-16', says });
  await lasts({ on: '2026-03-14', says: { price: 1 } }, 3600);
  expect((await now())?.low).toMatchObject({ neededOn: '2026-03-16', says });
});

test.each([
  [{ price: -1 }],
  [{ price: 'lots' }],
  [{ price: 1.5 }],
  [{ supplier: 'x'.repeat(41) }],
  [{ supplier: 7 }],
])('%o is refused', async (wrong) => {
  expect((await lasts({ on: '2026-03-14', says: wrong })).status).toBe(400);
  expect((await now())?.low).not.toHaveProperty('neededOn');
});

test('once done, the next time has none of it', async () => {
  await lasts({ on: '2026-03-14', says });
  const orderId = randomUUID();
  await send('PUT', `/running-low/${lowId}/got-it`, { id: orderId, knew: [], knewOn: [], ago: 0 });
  for (const [what, value] of Object.entries(says)) {
    await send('PUT', `/orders/${orderId}/facts/${what}`, { value, was: null, ago: 0 });
  }
  const done = await now();
  expect(done?.low).toBeNull();
  expect(done?.past?.[0]).toMatchObject(says);
  clock = new Date('2026-05-20T09:00:00+10:00');
  lowId = randomUUID();
  await send('POST', `/items/${rego}/running-low`, { id: lowId, ago: 0 });
  expect((await now())?.low).not.toHaveProperty('says');
});
