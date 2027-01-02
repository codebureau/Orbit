import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything, Item } from '../../shared/src/api.ts';
import { applyTo, type Change } from '../../shared/src/changes.ts';
import { runsOutOn } from '../../shared/src/supply.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

// How much came, when it wasn't the usual amount.

const zone = 'Australia/Sydney';
const DAY = 86_400;
let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let sam: string;
let litter: string;

beforeEach(async () => {
  clock = new Date('2026-03-10T12:00:00+11:00');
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
  for (const [question, value] of Object.entries({
    kind: 'buy',
    orderLasts: 60,
    pack: '15 kg bag',
  }))
    await send('PUT', `/items/${litter}/answers/${question}`, { value, ago: 0 });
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
  status = 200,
) {
  const reply = await app.inject({
    method,
    url: `/api/households/${home}${path}`,
    payload,
    headers: { cookie, 'orbit-answer': 'everything' },
  });
  expect(reply.statusCode, reply.body).toBe(status);
  return reply.json() as Everything;
}
const all = () => send('GET', '/items');
const item = (from: Everything) => from.items.find(({ id }) => id === litter) as Item;
const ends = async () => runsOutOn(item(await all()));
async function got(ago = 0, cookie = alex, since = '2026-01-01') {
  const id = randomUUID();
  await send('POST', `/items/${litter}/got`, { id, since, orders: 0, knew: [], ago }, cookie);
  return id;
}
const much = (orderId: string, value: string | null, more: object = {}, cookie = alex) =>
  send('PUT', `/orders/${orderId}/facts/much`, { value, ago: 0, ...more }, cookie);
const change = (one: object) =>
  ({ id: randomUUID(), at: clock.getTime(), itemId: litter, ...one }) as Change;
const fact = (orderId: string, value: string | null, more = {}) =>
  change({ kind: 'fact', orderId, what: 'much', value, ...more });

test('a small bag lasts less, the phone shows the same, and the usual stays', async () => {
  const id = await got();
  expect(await ends()).toBe('2026-05-09');
  const before = await all();
  const after = await much(id, '33 5 kg', { was: null });
  expect(runsOutOn(item(after))).toBe('2026-03-30');
  expect(applyTo(before, fact(id, '33 5 kg', { was: null }), zone).items).toEqual(after.items);
  expect(item(after)).toMatchObject({ orderLasts: 60, pack: '15 kg bag' });
  expect(item(after).past?.[0]).toMatchObject({ id, much: '33 5 kg' });
  // Taken back, it is as if nobody had said.
  const back = await much(id, null, { was: '33 5 kg' });
  expect(back.items).toEqual(before.items);
  expect(applyTo(after, fact(id, null, { was: '33 5 kg' }), zone).items).toEqual(before.items);
  await send('PUT', `/orders/${id}/facts/much`, { value: 'lots', ago: 0 }, alex, 400);
});

test('reported Running low first, it counts from what was left', async () => {
  const [lowId, orderId] = [randomUUID(), randomUUID()];
  await send('POST', `/items/${litter}/running-low`, { id: lowId, ago: 0 });
  await send('PUT', `/running-low/${lowId}/lasts`, { days: 3, ago: 0 });
  const before = await all();
  await send('PUT', `/running-low/${lowId}/got-it`, { id: orderId, knew: [], ago: 0 });
  const after = await much(orderId, '50');
  expect(runsOutOn(item(after))).toBe('2026-04-12');
  const shown = [change({ kind: 'gotIt', lowId, orderId, knew: [] }), fact(orderId, '50')];
  const phone = shown.reduce((now, one) => applyTo(now, one, zone), before);
  expect(item(phone).supply).toEqual(item(after).supply);
});

test('said while it is On its way, it counts once it arrives', async () => {
  const id = randomUUID();
  await send('POST', `/items/${litter}/orders`, { id, ago: 2 * DAY });
  const before = await much(id, '200');
  expect(item(before).order).toMatchObject({ id, much: '200' });
  expect(item(before).supply).toBeNull();
  const after = await send('PUT', `/orders/${id}/arrived`, { daysAgo: 0, ago: 0 });
  expect(runsOutOn(item(after))).toBe('2026-07-08');
  const phone = applyTo(before, change({ kind: 'arrived', orderId: id, daysAgo: 0 }), zone);
  expect(item(phone)).toEqual(item(after));
});

test('an older one changes what was left when the next came', async () => {
  const first = await got(40 * DAY);
  const second = await got(0, alex, '2026-02-01');
  // Twenty days were left of the first.
  expect(await ends()).toBe('2026-05-29');
  await much(first, '50');
  expect(await ends()).toBe('2026-05-09');
  await much(second, '50');
  expect(await ends()).toBe('2026-04-09');
  // What someone says is left since then stands.
  clock = new Date(clock.getTime() + DAY * 1000);
  await send('POST', `/items/${litter}/supply`, { id: randomUUID(), days: 10, ago: 0 });
  const stands = await ends();
  await much(second, '200');
  expect(await ends()).toBe(stands);
});

test('two People who got the same one: whoever said first stands, and it counts once', async () => {
  const [mine, theirs] = [await got(60), await got(0, sam)];
  await much(mine, '50', { was: null, ago: 30 });
  const url = `/orders/${theirs}/facts/much`;
  await send('PUT', url, { value: '200', was: null, ago: 0 }, sam, 400);
  expect(item(await all()).past).toHaveLength(1);
  expect(await ends()).toBe('2026-04-09');
  // Sent late, what was said before doesn't replace it either.
  await much(mine, '25', { ago: 50 });
  expect(await ends()).toBe('2026-04-09');
});

test('the phone leaves alone what is there now if the latest recorded came before another', async () => {
  const id = randomUUID();
  await send('POST', `/items/${litter}/orders`, { id, ago: 5 * DAY });
  await got();
  const before = await send('PUT', `/orders/${id}/arrived`, { daysAgo: 3, ago: 0 });
  expect(item(before).past?.[0]?.id).toBe(id);
  expect(item(applyTo(before, fact(id, '25'), zone)).supply).toEqual(item(before).supply);
});

test('what has happened and Looking back both say so', async () => {
  const id = await got();
  await much(id, '33 5 kg');
  const read = async (path: string) => {
    const url = `/api/households/${home}${path}`;
    return (await app.inject({ method: 'GET', url, headers: { cookie: alex } })).json();
  };
  expect((await read('/bought'))[0]).toMatchObject({ id, much: '33 5 kg' });
  expect((await read('/history')).happened[0]).toMatchObject({ id, much: '33 5 kg' });
  await much(id, '100');
  expect((await read('/bought'))[0]).not.toHaveProperty('much');
});
