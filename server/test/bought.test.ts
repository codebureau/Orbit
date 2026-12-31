import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Bought } from '../../shared/src/lookingBack.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

const zone = 'Australia/Sydney';
const DAY = 86_400;
let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let sam: string;

beforeEach(async () => {
  // Already the 10th there, though not in UTC.
  clock = new Date('2026-03-10T00:30:00+11:00');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = { personName: 'Alex', householdName: 'Sample House', timeZone: zone };
  alex = `orbit_device=${setUp(db, names, clock)}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES (?, 'sam')").run(home);
  sam = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, 'sam', clock).code, clock)}`;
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
  expect(reply.statusCode, `${path} ${reply.body}`).toBe(200);
  return reply.json();
}
const bought = (cookie = alex): Promise<Bought[]> => send('GET', '/bought', undefined, cookie);
async function item(name: string, answers: Record<string, string | number> = {}, cookie = alex) {
  const id = randomUUID();
  await send('POST', '/tracked', { id, name, ago: 0 }, cookie);
  for (const [question, value] of Object.entries({ kind: 'buy', ...answers })) {
    await send('PUT', `/items/${id}/answers/${question}`, { value, ago: 0 }, cookie);
  }
  return id;
}
async function ordered(itemId: string, price?: number, supplier?: string, ago = 0, cookie = alex) {
  const id = randomUUID();
  await send('POST', `/items/${itemId}/orders`, { id, ago }, cookie);
  for (const [what, value] of Object.entries({ price, supplier })) {
    if (value !== undefined)
      await send('PUT', `/orders/${id}/facts/${what}`, { value, ago: 0 }, cookie);
  }
  return id;
}

test('an order counts from the day it was ordered there, with only what was said of it', async () => {
  const litter = await item('Cat litter', { topic: 'Pets' });
  const first = await ordered(litter, 4250, 'Example Pets', 5 * DAY);
  await send('PUT', `/orders/${first}/arrived`, { daysAgo: 1, ago: 0 });
  const next = await ordered(litter);
  const of = { id: litter, name: 'Cat litter', service: false, topic: 'Pets' };
  const all = await bought();
  expect(all).toHaveLength(2);
  expect(all).toContainEqual({
    id: first,
    of,
    day: '2026-03-05',
    price: 4250,
    supplier: 'Example Pets',
  });
  expect(all).toContainEqual({ id: next, of, day: '2026-03-10', price: null, supplier: null });

  await send('DELETE', `/orders/${next}`, { everyone: false, ago: 0 });
  expect(await bought()).toHaveLength(1);
  // Still spent, though it is no longer kept track of.
  await send('PUT', `/items/${litter}/removed`, { ago: 0 });
  expect(await bought()).toMatchObject([{ price: 4250 }]);
});

test('a service counts once it is done, and a one-off only if it cost something', async () => {
  const windows = await item('Window clean', { kind: 'service' });
  const booked = await ordered(windows, 6000, undefined, 3 * DAY);
  const latch = await item('Fix the gate latch', { kind: 'service', oneOff: 1 });
  const fixed = await ordered(latch);
  await send('PUT', `/orders/${fixed}/arrived`, { daysAgo: 0, ago: 0 });
  expect(await bought()).toEqual([]);
  await send('PUT', `/orders/${booked}/arrived`, { daysAgo: 1, ago: 0 });
  await send('PUT', `/orders/${fixed}/facts/price`, { value: 900, ago: 0 });
  const all = await bought();
  expect(all.map(({ of, day, price }) => [of.name, day, price]).sort()).toEqual([
    ['Fix the gate latch', '2026-03-10', 900],
    ['Window clean', '2026-03-09', 6000],
  ]);
});

test('nobody is shown what others keep to themselves, or what isn’t shared with them', async () => {
  const present = randomUUID();
  await send('POST', '/tracked', { id: present, name: 'Ribbon', justMe: true, ago: 0 });
  await ordered(present, 1500);
  await ordered(await item('Tea', { topic: 'Kitchen' }), 700);
  await ordered(await item('Cat litter'), 4250);
  await ordered(await item('Twine', {}, sam), 300, undefined, 0, sam);
  const prices = async (cookie: string) => (await bought(cookie)).map(({ price }) => price).sort();
  expect(await prices(alex)).toEqual([1500, 300, 4250, 700]);
  expect(await prices(sam)).toEqual([300, 4250, 700]);
  db.prepare("UPDATE household_person SET sees_all = 0 WHERE person_id = 'sam'").run();
  expect(await prices(sam)).toEqual([300]);
  db.prepare(
    "INSERT INTO topic_shared (household_id, person_id, topic, set_by) VALUES (?, 'sam', 'Kitchen', 'sam')",
  ).run(home);
  expect(await prices(sam)).toEqual([300, 700]);
});
