import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything, Item } from '../../shared/src/api.ts';
import { applyTo, type Change } from '../../shared/src/changes.ts';
import { runsOutOn } from '../../shared/src/supply.ts';
import { newUsual } from '../../shared/src/usual.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

// What came when it wasn't the usual, and when that is the usual from now on.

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
    product: 'Example Clumping',
    barcode: '2000000000015',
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
const say = (order: string, what: string, body: object, cookie = alex, status = 200) =>
  send('PUT', `/orders/${order}/facts/${what}`, { ago: 0, ...body }, cookie, status);
const change = (one: object) =>
  ({ id: randomUUID(), at: clock.getTime(), itemId: litter, ...one }) as Change;
const read = async (path: string) =>
  (
    await app.inject({
      method: 'GET',
      url: `/api/households/${home}${path}`,
      headers: { cookie: alex },
    })
  ).json();
const crystals = { value: 'Example Crystals', code: '2000000000022' };

test('which product came is kept with its barcode, and the phone shows the same', async () => {
  const id = await got();
  const before = await all();
  const body = { ...crystals, was: null, wasCode: null };
  const after = await say(id, 'product', body);
  expect(item(after).past?.[0]).toMatchObject({ product: 'Example Crystals', code: crystals.code });
  expect(item(after)).toMatchObject({ product: 'Example Clumping', barcode: '2000000000015' });
  const one = { kind: 'fact', orderId: id, what: 'product' };
  expect(applyTo(before, change({ ...one, ...body }), zone).items).toEqual(after.items);
  // Another product never keeps the barcode of the one before.
  const other = await say(id, 'product', { value: 'Example Pine' });
  expect(item(other).past?.[0]).not.toHaveProperty('code');
  const back = await say(id, 'product', { value: null });
  expect(back.items).toEqual(before.items);
  await say(id, 'product', { value: 'x'.repeat(61) }, alex, 400);
  await say(id, 'product', { value: 'Example Pine', code: 'abc' }, alex, 400);
  await say(id, 'again', { value: 'maybe' }, alex, 400);
});

test('whoever said which it was first stands, and sent twice it is one', async () => {
  const id = await got();
  const body = { ...crystals, was: null, wasCode: null };
  const first = await say(id, 'product', body);
  const twice = await say(id, 'product', body);
  expect(twice.items).toEqual(first.items);
  const late = { value: 'Example Pine', was: null, wasCode: null };
  await say(id, 'product', late, sam, 400);
  expect(item(await all()).past?.[0]).toMatchObject({
    product: 'Example Crystals',
    code: crystals.code,
  });
});

test('from now on: what was left is as it was, and the next lasts as long as the new usual', async () => {
  const id = await got();
  await say(id, 'product', crystals);
  await say(id, 'much', { value: '33 5 kg' });
  const before = await all();
  expect(await ends()).toBe('2026-03-30');
  const one = item(before).past?.[0];
  if (!one) throw new Error('Nothing came');
  const to = newUsual(item(before), one);
  expect(to.orderLasts).toBe(20);
  const doing = [
    change({ kind: 'fact', orderId: id, what: 'again', value: 'yes', was: null }),
    ...Object.entries(to).map(([question, value]) => change({ kind: 'answer', question, value })),
  ];
  clock = new Date(clock.getTime() + 1000);
  await say(id, 'again', { value: 'yes', was: null });
  for (const [question, value] of Object.entries(to))
    await send('PUT', `/items/${litter}/answers/${question}`, { value, ago: 0 });
  const after = await all();
  // Twenty days, and not a third of that.
  expect(await ends()).toBe('2026-03-30');
  const phone = doing.reduce((now, done) => applyTo(now, done, zone), before);
  expect(runsOutOn(item(phone))).toBe('2026-03-30');
  expect(item(after)).toMatchObject({
    product: 'Example Crystals',
    barcode: crystals.code,
    pack: '5 kg',
    orderLasts: 20,
  });
  clock = new Date(clock.getTime() + 20 * DAY * 1000);
  await got(0, alex, '2026-03-20');
  expect(await ends()).toBe('2026-04-19');
});

test('Looking back knows which was usual then, and where that changed', async () => {
  const first = await got(40 * DAY);
  const second = await got(0, alex, '2026-02-01');
  await say(second, 'product', crystals);
  await say(second, 'again', { value: 'yes' });
  clock = new Date(clock.getTime() + 1000);
  await send('PUT', `/items/${litter}/answers/product`, { value: crystals.value, ago: 0 });
  const all = await read('/bought');
  const of = (id: string) => all.find((one: { id: string }) => one.id === id);
  expect(of(second)).toMatchObject({ product: 'Example Crystals', kept: true });
  expect(of(first)).toMatchObject({ product: 'Example Clumping', before: true });
  expect(of(first)).not.toHaveProperty('kept');
  const { happened } = await read('/history');
  expect(happened.find((one: { id: string }) => one.id === second)).toMatchObject({
    product: 'Example Crystals',
  });
});

test('one that had no name isn’t taken for what took its place', async () => {
  await send('PUT', `/items/${litter}/answers/product`, { value: null, ago: 0 });
  db.exec("DELETE FROM past_answer WHERE question = 'product'");
  const first = await got(40 * DAY);
  const second = await got(0, alex, '2026-02-01');
  await say(second, 'product', crystals);
  const named = async () => {
    await send('PUT', `/items/${litter}/answers/product`, { value: crystals.value, ago: 0 });
    return (await read('/bought')).find((one: { id: string }) => one.id === first).product;
  };
  clock = new Date(clock.getTime() + 1000);
  // Only named since, it was the same one all along.
  expect(await named()).toBe('Example Crystals');
  await say(second, 'again', { value: 'yes' });
  expect(await named()).toBeUndefined();
});

test('someone who can only use things says what came, but not what is usual', async () => {
  const id = await got();
  db.prepare("UPDATE household_person SET can_change = 0 WHERE person_id = 'sam'").run();
  await say(id, 'product', crystals, sam);
  await send('PUT', `/items/${litter}/answers/product`, { value: 'x', ago: 0 }, sam, 403);
});
