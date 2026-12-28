import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import { applyChange, type Change } from '../../shared/src/changes.ts';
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
  db.prepare("INSERT INTO household_person VALUES (?, 'sam')").run(home);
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
