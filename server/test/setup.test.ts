import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import { applyChange, type ItemChange as Change } from '../../shared/src/changes.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

const DAY = 24 * 60 * 60;
const zone = 'Australia/Sydney';
let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let sam: string;
let litter: string;

beforeEach(async () => {
  clock = new Date('2026-03-01T20:00:00Z'); // Already Monday 2 March in Sydney.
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

const later = (days: number) => {
  clock = new Date(clock.getTime() + days * DAY * 1000);
};
const send = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  payload?: object,
  cookie = alex,
) => app.inject({ method, url: `/api/households/${home}${path}`, payload, headers: { cookie } });
async function after(...args: Parameters<typeof send>): Promise<Item> {
  const reply = await send(...args);
  expect(reply.statusCode).toBe(200);
  const [item, ...others] = reply.json();
  expect(others).toEqual([]);
  return item;
}
const answer = (question: string, value: unknown, ago = 0, who = alex) =>
  after('PUT', `/items/${litter}/answers/${question}`, { value, ago }, who);
const left = (days: number, ago = 0, id = randomUUID()) =>
  after('POST', `/items/${litter}/supply`, { id, days, ago });

test('something can be kept track of without it running low, once', async () => {
  const item = await after('GET', '/items');
  expect(item).toMatchObject({
    id: litter,
    low: null,
    order: null,
    orderLasts: null,
    supply: null,
  });
  await after('POST', '/tracked', { id: litter, name: 'Cat litter', ago: 0 });
  // The same name typed on another phone means the same Item, whatever it goes on to say.
  const typed = randomUUID();
  await after('POST', '/tracked', { id: typed, name: 'cat LITTER', ago: 0 }, sam);
  await after('PUT', `/items/${typed}/answers/packs`, { value: 2, ago: 0 }, sam);
  expect((await after('GET', '/items')).packs).toBe(2);
  // Once it is removed, a late repeat from that phone does not add it again.
  await send('PUT', `/items/${litter}/removed`, { ago: 0 });
  const repeat = await send('POST', '/tracked', { id: typed, name: 'cat LITTER', ago: 0 }, sam);
  expect(repeat.json()).toEqual([]);
  expect((await send('POST', '/tracked', { id: randomUUID(), name: ' ', ago: 0 })).statusCode).toBe(
    400,
  );
});

test('answers are kept as given, can be taken back, and a late one does not replace a newer one', async () => {
  await answer('orderLasts', 35);
  await answer('pack', ' 15 kg bag ');
  expect(await answer('packs', 2)).toMatchObject({ orderLasts: 35, pack: '15 kg bag', packs: 2 });
  later(2);
  await answer('orderLasts', 42, 0, sam);
  expect((await answer('orderLasts', 28, DAY)).orderLasts).toBe(42);
  expect((await answer('orderLasts', null)).orderLasts).toBeNull();
  for (const [question, value] of [
    ['orderLasts', 0],
    ['orderLasts', '35'],
    ['pack', ''],
    ['colour', 'red'],
  ]) {
    const path = `/items/${litter}/answers/${question}`;
    expect((await send('PUT', path, { value, ago: 0 })).statusCode).toBe(400);
  }
  expect((await send('PUT', `/items/${litter}/answers/packs`, { ago: 0 })).statusCode).toBe(400);
});

test('Supply is estimated from what was recorded, and each kind of record counts once', async () => {
  await answer('orderLasts', 35);
  const id = randomUUID();
  await left(10, 0, id);
  later(3);
  // Sent again after a lost answer, it is still about the day it was said.
  expect((await left(10, 3 * DAY, id)).supply).toEqual({ on: '2026-03-02', left: 10, orders: 0 });

  // Ordered, then arrived a day before anyone said so.
  const order = randomUUID();
  await after('POST', `/items/${litter}/orders`, { id: order, ago: 0 });
  later(3);
  await after('PUT', `/orders/${order}/arrived`, { daysAgo: 1, ago: 0 });
  expect((await after('GET', '/items')).supply).toEqual({ on: '2026-03-07', left: 5, orders: 1 });

  // Noticed Running low, then got from a shop.
  later(20);
  const low = randomUUID();
  await after('POST', `/items/${litter}/running-low`, { id: low, ago: 0 });
  await after('PUT', `/running-low/${low}/lasts`, { days: 3, ago: 0 });
  later(1);
  await after('PUT', `/running-low/${low}/got-it`, { ago: 0 });
  expect((await after('GET', '/items')).supply).toEqual({ on: '2026-03-29', left: 2, orders: 1 });
  expect((await after('DELETE', `/running-low/${low}/got-it`, { ago: 0 })).supply).toEqual({
    on: '2026-03-07',
    left: 5,
    orders: 1,
  });
});

test('an order that dealt with a report is counted once, even if nobody is sure when it came', async () => {
  await answer('orderLasts', 35);
  const [low, order] = [randomUUID(), randomUUID()];
  await after('POST', `/items/${litter}/orders`, { id: order, ago: 0 });
  later(2);
  await after('POST', `/items/${litter}/running-low`, { id: low, ago: 0 });
  later(5);
  await after('PUT', `/orders/${order}/arrived`, { daysAgo: null, ago: 0 });
  // Not before it was noticed, or the report would seem to come later and win.
  expect((await after('GET', '/items')).supply).toEqual({ on: '2026-03-04', left: 7, orders: 1 });
});

test('the phone works out the same as the server', async () => {
  const [low, order] = [randomUUID(), randomUUID()];
  const known = await after('GET', '/items');
  let phone = [known];
  const both = async (change: object, ...request: Parameters<typeof send>) => {
    const full = { id: 'c', at: clock.getTime(), itemId: litter, ...change } as Change;
    phone = applyChange(phone, full, zone);
    expect((await send(...request)).json()).toEqual(phone);
  };
  const item = `/items/${litter}`;
  await both(
    { kind: 'answer', question: 'orderLasts', value: 35 },
    'PUT',
    `${item}/answers/orderLasts`,
    { value: 35, ago: 0 },
  );
  await both(
    { kind: 'answer', question: 'note', value: 'Unscented\nTwo bags' },
    'PUT',
    `${item}/answers/note`,
    { value: 'Unscented\nTwo bags', ago: 0 },
  );
  await both({ kind: 'lead', days: 3 }, 'PUT', `${item}/lead-time`, { days: 3, ago: 0 });
  await both({ kind: 'left', checkId: 'c', days: 17 }, 'POST', `${item}/supply`, {
    id: randomUUID(),
    days: 17,
    ago: 0,
  });
  later(10);
  await both({ kind: 'report', lowId: low }, 'POST', `${item}/running-low`, { id: low, ago: 0 });
  await both({ kind: 'ordered', orderId: order }, 'POST', `${item}/orders`, { id: order, ago: 0 });
  later(6);
  const before = phone[0];
  await both(
    { kind: 'arrived', orderId: order, daysAgo: null },
    'PUT',
    `/orders/${order}/arrived`,
    { daysAgo: null, ago: 0 },
  );
  await both(
    {
      kind: 'undoArrived',
      orderId: order,
      order: before?.order,
      low: before?.low,
      supply: before?.supply,
    },
    'DELETE',
    `/orders/${order}/arrived`,
    { ago: 0 },
  );
  await both({ kind: 'arrived', orderId: order, daysAgo: 2 }, 'PUT', `/orders/${order}/arrived`, {
    daysAgo: 2,
    ago: 0,
  });
  later(30);
  const mine = randomUUID();
  const { supply } = phone[0] ?? {};
  const since = supply?.on ?? '';
  await both({ kind: 'got', orderId: mine, since, orders: 1 }, 'POST', `${item}/got`, {
    id: mine,
    since,
    orders: 1,
    ago: 0,
  });
  await both({ kind: 'undoGot', orderId: mine, supply }, 'DELETE', `/orders/${mine}/got`, {
    ago: 0,
  });
  await both(
    { kind: 'answer', question: 'orderLasts', value: 90 },
    'PUT',
    `${item}/answers/orderLasts`,
    { value: 90, ago: 0 },
  );
  await both({ kind: 'remove' }, 'PUT', `${item}/removed`, { ago: 0 });
});

test('removing keeps the records, can be undone, and gives way to anything newer', async () => {
  await left(10);
  const remove = (ago = 0, who = alex) => send('PUT', `/items/${litter}/removed`, { ago }, who);
  const restore = (who = alex) => send('DELETE', `/items/${litter}/removed`, undefined, who);
  expect((await remove()).json()).toEqual([]);
  expect((await remove()).statusCode).toBe(200);
  expect(
    (await send('PUT', `/items/${litter}/answers/packs`, { value: 2, ago: 0 })).statusCode,
  ).toBe(404);
  // A late repeat of adding it does not bring it back.
  expect(
    (await send('POST', '/tracked', { id: litter, name: 'Cat litter', ago: 0 })).json(),
  ).toEqual([]);
  expect((await restore(sam)).json()).toEqual([]);
  expect((await restore()).json()).toMatchObject([{ id: litter, supply: { left: 10 } }]);

  later(2);
  await after('POST', `/items/${litter}/running-low`, { id: randomUUID(), ago: 0 }, sam);
  expect((await remove(DAY)).json()).toHaveLength(1);
  await remove();
  const again = randomUUID();
  await after('POST', '/tracked', { id: again, name: 'cat litter', ago: 0 });
  expect((await restore()).json()).toMatchObject([{ id: again }]);
});

test('every answer names the Person', async () => {
  await answer('packs', 2, 0, sam);
  await left(10);
  await send('PUT', `/items/${litter}/removed`, { ago: 0 }, sam);
  const person = db.prepare("SELECT id FROM person WHERE name = 'Alex'").get()?.id;
  expect(db.prepare('SELECT set_by FROM item_answer').get()?.set_by).toBe('sam');
  expect(db.prepare('SELECT said_by FROM supply_check').get()?.said_by).toBe(person);
  expect(db.prepare('SELECT removed_by FROM item').get()?.removed_by).toBe('sam');
});

test('a service is next due a full time after it was done, even if done early', async () => {
  await answer('kind', 'service');
  await answer('orderLasts', 84);
  await left(20);
  const order = randomUUID();
  await after('POST', `/items/${litter}/orders`, { id: order, ago: 0 });
  later(5);
  expect((await after('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago: 0 })).supply).toEqual({
    on: '2026-03-07',
    left: 0,
    orders: 1,
  });
});

const got = (id: string, since: string, who = alex, ago = 0, orders = 1) =>
  after('POST', `/items/${litter}/got`, { id, since, orders, ago }, who);
const undoGot = (id: string, who = alex) => after('DELETE', `/orders/${id}/got`, { ago: 0 }, who);
const supplyOn = (item: Item) => item.supply?.on ?? '';

test('changing how long an order lasts leaves the past alone', async () => {
  await answer('orderLasts', 14);
  let item = await got(randomUUID(), '2026-03-02');
  for (let cycle = 0; cycle < 3; cycle += 1) {
    later(12);
    item = await got(randomUUID(), supplyOn(item));
  }
  expect(item.supply).toEqual({ on: '2026-04-07', left: 6, orders: 1 });
  later(1);
  expect((await answer('orderLasts', 90)).supply).toEqual(item.supply);
});

test('a new Lead time does not move an arrival nobody was sure of', async () => {
  await after('PUT', `/items/${litter}/lead-time`, { days: 3, ago: 0 });
  const order = randomUUID();
  await after('POST', `/items/${litter}/orders`, { id: order, ago: 0 });
  later(9);
  await after('PUT', `/orders/${order}/arrived`, { daysAgo: null, ago: 0 });
  later(1);
  const item = await after('PUT', `/items/${litter}/lead-time`, { days: 7, ago: 0 });
  expect(item.supply?.on).toBe('2026-03-05');
});

test('two people getting the same estimated Item get it once', async () => {
  await answer('orderLasts', 30);
  const { supply } = await left(7);
  later(2);
  const [first, second] = [randomUUID(), randomUUID()];
  const item = await got(first, supply?.on ?? '');
  expect(item.supply).toEqual({ on: '2026-03-04', left: 5, orders: 1 });
  expect((await got(second, supply?.on ?? '', sam)).supply).toEqual(item.supply);
  // It stays while either stands, whoever goes first, and goes with the last.
  expect((await undoGot(first)).supply).toEqual(item.supply);
  expect((await undoGot(second, sam)).supply).toEqual(supply);
  await got(randomUUID(), supply?.on ?? '');
  // Knowing about that one, it is another.
  later(1);
  expect((await got(randomUUID(), '2026-03-04')).supply?.left).toBe(34);
});

test('it is got once if it was reported and got meanwhile', async () => {
  await answer('orderLasts', 30);
  const { supply } = await left(7);
  later(2);
  const low = randomUUID();
  await after('POST', `/items/${litter}/running-low`, { id: low, ago: 0 });
  const item = await after('PUT', `/running-low/${low}/got-it`, { ago: 0 });
  const mine = randomUUID();
  expect((await got(mine, supply?.on ?? '', sam)).supply).toEqual(item.supply);
  expect((await undoGot(mine, sam)).supply).toEqual(item.supply);
});

test('getting some leaves someone else’s order On its way, and undoing it does too', async () => {
  const { supply } = await left(7);
  const [order, mine] = [randomUUID(), randomUUID()];
  await after('POST', `/items/${litter}/orders`, { id: order, ago: 0 }, sam);
  later(1);
  for (let sent = 0; sent < 2; sent += 1) {
    expect((await got(mine, supply?.on ?? '')).order?.id).toBe(order);
  }
  expect(db.prepare('SELECT count(*) n FROM item_order').get()?.n).toBe(2);
  expect(await undoGot(mine)).toMatchObject({ supply, order: { id: order } });
  expect(
    (await send('POST', `/items/${litter}/got`, { id: mine, since: 'x', orders: 1, ago: 0 }))
      .statusCode,
  ).toBe(400);
});

test('getting some deals with a report this phone had not heard of, until undone', async () => {
  const { supply } = await left(7);
  later(1);
  const [low, mine] = [randomUUID(), randomUUID()];
  await after('POST', `/items/${litter}/running-low`, { id: low, ago: 0 }, sam);
  expect((await got(mine, supply?.on ?? '')).low).toBeNull();
  expect((await undoGot(mine)).low?.id).toBe(low);
});

test('a slow answer does not beat the correction made after it', async () => {
  await left(6); // Said five seconds ago, but it only got here now.
  expect((await left(30, 2)).supply?.left).toBe(30);
});

test('undoing the report that added something keeps it if someone else has set it up', async () => {
  const [tea, low] = [randomUUID(), randomUUID()];
  await send('POST', '/items', { id: tea, name: 'Tea', lowId: low, ago: 0 });
  await send('PUT', `/items/${tea}/answers/packs`, { value: 2, ago: 0 }, sam);
  await send('DELETE', `/running-low/${low}`, { ago: 0 });
  const items: Item[] = (await send('GET', '/items')).json();
  expect(items.find(({ id }) => id === tea)).toMatchObject({ packs: 2, low: null });
});

test('two people getting the same thing get it once even on the day it was checked', async () => {
  await answer('orderLasts', 30);
  const { supply } = await left(5);
  later(0.01);
  await got(randomUUID(), supply?.on ?? '', alex, 0, 0);
  const item = await got(randomUUID(), supply?.on ?? '', sam, 0, 0);
  expect(item.supply).toEqual({ on: '2026-03-02', left: 5, orders: 1 });
  // Someone who knew of that one has got another.
  expect((await got(randomUUID(), supply?.on ?? '', sam, 0, 1)).supply?.left).toBe(35);
});

test('undoing a Got it leaves someone else’s of the same thing', async () => {
  await answer('orderLasts', 30);
  const { supply } = await left(7);
  later(2);
  const [low, sams] = [randomUUID(), randomUUID()];
  await after('POST', `/items/${litter}/running-low`, { id: low, ago: 0 });
  const item = await after('PUT', `/running-low/${low}/got-it`, { ago: 0 });
  await got(sams, supply?.on ?? '', sam, 0, 0);
  const undone = await after('DELETE', `/running-low/${low}/got-it`, { ago: 0 });
  expect(undone).toMatchObject({ low: null, supply: item.supply });
});

test('a slow report does not hide the Got it made just after it', async () => {
  await answer('orderLasts', 30);
  later(1);
  const low = randomUUID();
  await after('POST', `/items/${litter}/running-low`, { id: low, ago: 0 });
  const { supply } = await after('PUT', `/running-low/${low}/got-it`, { ago: 2 });
  expect(supply).toEqual({ on: '2026-03-03', left: 7, orders: 1 });
});

test('a barcode keeps the noughts it starts with, and a wrong one is refused', async () => {
  const path = `/items/${litter}/answers/barcode`;
  expect((await send('PUT', path, { value: '012345678905', ago: 0 })).statusCode).toBe(200);
  const [item] = (await send('GET', '/items')).json();
  expect(item.barcode).toBe('0012345678905');
  expect((await send('PUT', path, { value: '012345678906', ago: 0 })).statusCode).toBe(400);
  expect((await send('PUT', path, { value: null, ago: 0 })).json()[0]).not.toHaveProperty(
    'barcode',
  );
});
