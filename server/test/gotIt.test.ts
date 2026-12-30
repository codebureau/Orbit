import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything, Item } from '../../shared/src/api.ts';
import { applyTo, type Change } from '../../shared/src/changes.ts';
import { todayIn } from '../../shared/src/dates.ts';
import { type History, historyWords } from '../../shared/src/history.ts';
import { buildApp } from '../src/app.ts';
import { type Db, migrate, openDb } from '../src/db.ts';
import { migrations } from '../src/migrations.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

// Got it on something reported is kept the same way as with no report, so both can say where it was
// from and what it cost.

const zone = 'Australia/Sydney';
let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let sam: string;
let tea: string;
let low: string;

const later = (seconds: number) => {
  clock = new Date(clock.getTime() + seconds * 1000);
};

beforeEach(async () => {
  clock = new Date('2026-03-02T09:00:00+11:00');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = { personName: 'Alex', householdName: 'Sample House', timeZone: zone };
  alex = `orbit_device=${setUp(db, names, clock)}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES (?, 'sam')").run(home);
  sam = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, 'sam', clock).code, clock)}`;
  [tea, low] = [randomUUID(), randomUUID()];
  await send('POST', '/items', { id: tea, name: 'Tea', lowId: low, ago: 0 });
  await send('PUT', `/items/${tea}/answers/orderLasts`, { value: 35, ago: 0 });
  later(600);
});
afterEach(async () => {
  await app.close();
  db.close();
});

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
async function send(
  method: Method,
  path: string,
  payload?: object,
  cookie = alex,
): Promise<Everything> {
  const reply = await app.inject({
    method,
    url: `/api/households/${home}${path}`,
    payload,
    headers: { cookie, 'orbit-answer': 'everything' },
  });
  expect(reply.statusCode, reply.body).toBe(200);
  return reply.json();
}
const only = ({ items }: Everything): Item => {
  const [item, ...more] = items;
  if (!item || more.length > 0) throw new Error('Not one Item');
  return item;
};
const item = async () => only(await send('GET', '/items'));
/** Got it, as a phone of now says it. Answers with the order it is kept as. */
async function got({ cookie = alex, ago = 0, id = randomUUID() } = {}) {
  await send('PUT', `/running-low/${low}/got-it`, { id, ago }, cookie);
  return id;
}
const undo = (id: string, { cookie = alex, ago = 0 } = {}) =>
  send('DELETE', `/orders/${id}/got`, { ago }, cookie);
const say = (id: string, what: string, value: unknown, cookie = alex) =>
  send('PUT', `/orders/${id}/facts/${what}`, { value, ago: 0 }, cookie);
const told = async () => {
  const url = `/api/households/${home}/history?of=${tea}`;
  const reply = await app.inject({ url, headers: { cookie: alex } });
  return (reply.json() as History).happened.map((one) => {
    const { what, detail } = historyWords(one, todayIn(zone, clock));
    return `${what}. ${detail}`;
  });
};

test('where it was from and what it cost can be said straight after, or later', async () => {
  const id = await got();
  await say(id, 'supplier', 'Example Teas');
  expect(await item()).toMatchObject({
    low: null,
    order: null,
    past: [{ id, got: true, supplier: 'Example Teas', arrivedOn: '2026-03-02' }],
  });
  later(3 * 24 * 60 * 60);
  await say(id, 'price', 1250, sam);
  expect(await told()).toEqual([
    'Got it. Said by Alex. From Example Teas, 12.50 (said by Sam).',
    'Running low. Said by Alex.',
  ]);
});

test('it counts once, as much as it did before', async () => {
  await got();
  expect((await item()).supply).toMatchObject({ orders: 1, on: '2026-03-02' });
});

test('the phone shows the same as the server, and so does undoing it', async () => {
  const orderId = randomUUID();
  const before = await send('GET', '/items');
  const { low: was, supply } = only(before);
  if (!was) throw new Error('Not low');
  const at = { id: 'x', at: clock.getTime(), itemId: tea, lowId: low, orderId };
  const does = (all: Everything, change: Change) => only(applyTo(all, change, zone));
  await got({ id: orderId });
  const after = await send('GET', '/items');
  const { heldUp: _, shop: __, ...shown } = does(before, { ...at, kind: 'gotIt' });
  expect(shown).toEqual(only(after));
  await undo(orderId);
  const { heldUp: ___, ...back } = does(after, { ...at, kind: 'undoGotIt', low: was, supply });
  expect(back).toEqual(await item());
  expect(back.low?.id).toBe(low);
});

test('sent twice, it is one, and is not done again once undone', async () => {
  const id = await got();
  await got({ id });
  expect((await item()).past).toHaveLength(1);
  await undo(id);
  await got({ id });
  expect(await item()).toMatchObject({ low: { id: low } });
  expect((await item()).past).toBeUndefined();
});

test('said by two People it is one, and stands until both take it back', async () => {
  const mine = await got();
  const theirs = await got({ cookie: sam });
  // What Sam says of theirs is about the same one.
  await say(theirs, 'supplier', 'Example Teas', sam);
  expect((await item()).past).toMatchObject([{ id: mine, supplier: 'Example Teas' }]);
  await undo(mine);
  expect((await item()).low).toBeNull();
  await undo(theirs, { cookie: sam });
  expect((await item()).low?.id).toBe(low);
});

test('one said late, of something someone else had ordered and got, is the same one', async () => {
  const order = randomUUID();
  await send('POST', `/items/${tea}/orders`, { id: order, ago: 0 });
  later(60);
  await send('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago: 0 });
  later(60);
  const theirs = await got({ cookie: sam, ago: 90 });
  expect((await item()).past).toMatchObject([{ id: order }]);
  // Sam's to take back, but not what Alex said.
  await undo(theirs, { cookie: sam });
  expect(await item()).toMatchObject({ low: null, past: [{ id: order }] });
});

test('undone too late to matter, a newer report stands', async () => {
  const id = await got();
  later(60);
  const again = randomUUID();
  await send('POST', `/items/${tea}/running-low`, { id: again, ago: 0 }, sam);
  await undo(id);
  expect((await item()).low?.id).toBe(again);
});

test('a phone from before this still works, and what it got can be told of too', async () => {
  await send('PUT', `/running-low/${low}/got-it`, { ago: 0 });
  const [one] = (await item()).past ?? [];
  expect(one).toMatchObject({ got: true });
  await say(String(one?.id), 'price', 990);
  // Alex's own, whoever added to it. Nobody else's.
  await send('DELETE', `/running-low/${low}/got-it`, { ago: 0 }, sam);
  expect((await item()).low).toBeNull();
  await send('DELETE', `/running-low/${low}/got-it`, { ago: 0 });
  expect((await item()).low?.id).toBe(low);
  expect((await item()).past).toBeUndefined();
});

test('a phone from before this can say it twice, and still undo it', async () => {
  const path = `/running-low/${low}/got-it`;
  await send('PUT', path, { ago: 0 });
  await send('PUT', path, { ago: 0 });
  await send('PUT', path, { ago: 0 }, sam);
  await send('DELETE', path, { ago: 0 });
  expect((await item()).low?.id).toBe(low);
});

test('an order sent late is still On its way after someone got it elsewhere', async () => {
  later(60);
  await got({ cookie: sam });
  const said = { supplier: 'Example Teas', price: 4200 };
  await send('POST', `/items/${tea}/orders`, { id: randomUUID(), said, ago: 50 });
  const now = await item();
  expect(now.order).toMatchObject(said);
  expect(now.past?.[0]).not.toHaveProperty('supplier');
});

test('Arrived can be undone though some was got elsewhere since it was ordered', async () => {
  const order = randomUUID();
  await send('POST', `/items/${tea}/orders`, { id: order, ago: 0 });
  later(60);
  await got({ cookie: sam });
  later(60);
  await send('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago: 0 });
  await send('DELETE', `/orders/${order}/arrived`, { ago: 0 });
  expect((await item()).order?.id).toBe(order);
});

test('one report is dealt with once, even by an order that turns out to have happened', async () => {
  const order = randomUUID();
  await send('POST', `/items/${tea}/orders`, { id: order, ago: 0 });
  later(60);
  await send('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago: 0 });
  const { supply } = await item();
  const fix = `/fixes/${randomUUID()}`;
  await send('PUT', fix, { about: order, fix: { kind: 'notSo', what: 'order' }, ago: 0 });
  later(60);
  await got();
  await send('DELETE', fix, { ago: 0 });
  expect((await item()).supply).toEqual(supply);
});

test('many got locally don’t hide how those ordered went', async () => {
  const order = randomUUID();
  await send('POST', `/items/${tea}/orders`, { id: order, ago: 0 });
  later(60);
  await send('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago: 0 });
  for (let at = 0; at < 8; at++) {
    later(24 * 60 * 60);
    low = randomUUID();
    await send('POST', `/items/${tea}/running-low`, { id: low, ago: 0 });
    later(60);
    await got();
  }
  const { past = [] } = await item();
  expect(past).toHaveLength(7);
  expect(past.at(-1)?.id).toBe(order);
  // As many as the phone knows of can be told to the server.
  later(24 * 60 * 60);
  const knew = [...past, ...Array(5).fill(past[0])].map(({ id }) => id);
  const more = { id: randomUUID(), since: '2026-03-10', orders: 9, knew, ago: 0 };
  await send('POST', `/items/${tea}/got`, more);
  expect((await item()).past?.[0]?.id).toBe(more.id);
});

test('something On its way still is', async () => {
  const order = randomUUID();
  await send('POST', `/items/${tea}/orders`, { id: order, ago: 0 }, sam);
  const id = await got({ ago: 60 });
  expect(await item()).toMatchObject({ low: null, order: { id: order }, past: [{ id }] });
});

test('saying it never happened has it Running low again', async () => {
  const about = await got();
  const fix = { kind: 'notSo', what: 'order' };
  await send('PUT', `/fixes/${randomUUID()}`, { about, fix, ago: 0 });
  expect(await item()).toMatchObject({ low: { id: low } });
});

test('what was got before this can be told of too, on the day it was there', () => {
  const old = new DatabaseSync(':memory:');
  migrate(old, migrations.slice(0, 25));
  const lows = [
    // Just after midnight in Sydney, but still the day before by the clock of the server.
    ['got', '2026-01-10T13:30:00.000Z', 'p', null, 0],
    ['undone', '2026-01-12T01:00:00.000Z', 'p', '2026-01-12', 0],
    ['notGot', '2026-01-13T01:00:00.000Z', 'p', null, 1],
    ['ordered', '2026-01-14T01:00:00.000Z', 'p', null, 0],
    ['open', null, null, null, 0],
  ];
  old.exec(`INSERT INTO person (id, name, created_at) VALUES ('p', 'Alex', '2026-01-01');
    INSERT INTO household VALUES ('h', 'Sample House', '${zone}', '2026-01-01');
    INSERT INTO item (id, household_id, name, created_at, created_by)
      VALUES ('tea', 'h', 'Tea', '2026-01-01', 'p');`);
  for (const [id, ...rest] of lows) {
    old
      .prepare(
        `INSERT INTO running_low (id, item_id, noticed_on, lasts_days, lasts_set_by, reported_at, reported_by, added_item,
           got_at, got_by, undone_at, not_got)
         VALUES (?, 'tea', '2026-01-09', 7, 'p', '2026-01-09T01:00:00.000Z', 'p', 0, ?, ?, ?, ?)`,
      )
      .run(String(id), ...rest);
  }
  old.exec(`INSERT INTO item_order (id, item_id, ordered_on, ordered_at, ordered_by, low_id)
    VALUES ('o', 'tea', '2026-01-12', '2026-01-12T01:00:00.000Z', 'p', 'ordered')`);
  migrate(old);
  expect(old.prepare("SELECT * FROM item_order WHERE id <> 'o'").all()).toMatchObject([
    {
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      item_id: 'tea',
      low_id: 'got',
      got: 1,
      ordered_on: '2026-01-11',
      arrived_on: '2026-01-11',
      arrived_at: '2026-01-10T13:30:00.000Z',
      arrived_by: 'p',
      ordered_by: 'p',
    },
  ]);
  old.close();
});
