import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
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
/** The Item everyone acts on, and the report that added it. */
let tea: string;
let low: string;

beforeEach(async () => {
  clock = new Date('2026-03-01T20:00:00Z'); // Already Monday 2 March in Sydney.
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const token = setUp(
    db,
    { personName: 'Alex', householdName: 'Sample House', timeZone: 'Australia/Sydney' },
    clock,
  );
  alex = `orbit_device=${token}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  db.prepare("INSERT INTO household_person VALUES (?, 'sam')").run(home);
  sam = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, 'sam', clock).code, clock)}`;
  [tea, low] = [randomUUID(), randomUUID()];
  await send('POST', '/items', { id: tea, name: 'Tea', lowId: low, ago: 0 });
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
/** Does it, and answers with the only Item. */
async function after(...args: Parameters<typeof send>): Promise<Item> {
  const reply = await send(...args);
  expect(reply.statusCode).toBe(200);
  const [item, ...others] = reply.json();
  expect(others).toEqual([]);
  return item;
}
const order = (id: string, ago = 0, who = alex) =>
  after('POST', `/items/${tea}/orders`, { id, ago }, who);
const arrive = (id: string, daysAgo: number | null = 0, ago = 0, who = alex) =>
  after('PUT', `/orders/${id}/arrived`, { daysAgo, ago }, who);
const undoArrive = (id: string, ago = 0, who = alex) =>
  after('DELETE', `/orders/${id}/arrived`, { ago }, who);
const row = (id: string) => db.prepare('SELECT * FROM item_order WHERE id = ?').get(id);
const orders = () => db.prepare('SELECT count(*) n FROM item_order').get()?.n;

test('Ordered puts it On its way, and Arrived deals with it, each naming the Person', async () => {
  const id = randomUUID();
  expect(await order(id)).toMatchObject({
    low: { id: low },
    order: { id, orderedOn: '2026-03-02' },
  });
  later(3 * DAY);
  expect(await arrive(id, 1, 0, sam)).toMatchObject({ low: null, order: null });
  const person = String(db.prepare("SELECT id FROM person WHERE name = 'Alex'").get()?.id);
  expect(row(id)).toMatchObject({
    ordered_by: person,
    arrived_by: 'sam',
    arrived_on: '2026-03-04',
    arrived_at: '2026-03-04T20:00:00.000Z',
  });
  expect(db.prepare('SELECT got_by FROM running_low').get()?.got_by).toBe('sam');
});

test('not being sure when it arrived is kept as not known', async () => {
  const id = randomUUID();
  await order(id);
  later(9 * DAY);
  expect((await arrive(id, null)).order).toBeNull();
  expect(row(id)).toMatchObject({ arrived_on: null, arrived_at: clock.toISOString() });
});

test('sending any of them again changes nothing', async () => {
  const id = randomUUID();
  const twice = async <T>(work: () => Promise<T>) => {
    const first = await work();
    const before = row(id);
    later(60);
    expect(await work()).toEqual(first);
    expect(row(id)).toEqual(before);
  };
  await twice(() => order(id));
  await twice(() => arrive(id));
  await twice(() => order(id));
  expect(orders()).toBe(1);
  await undoArrive(id);
  expect(await undoArrive(id)).toMatchObject({ low: { id: low }, order: { id } });
  await twice(() => after('DELETE', `/orders/${id}`));
  // A late repeat does not bring it back.
  expect((await order(id)).order).toBeNull();
});

test('two people ordering the same thing make one order', async () => {
  const [mine, theirs] = [randomUUID(), randomUUID()];
  await order(theirs, 0, sam);
  expect((await order(mine)).order?.id).toBe(theirs);
  // Undoing mine leaves Sam's.
  expect((await after('DELETE', `/orders/${mine}`)).order?.id).toBe(theirs);
  expect((await arrive(mine)).order).toBeNull();
  expect((await undoArrive(mine)).order?.id).toBe(theirs);
  expect(orders()).toBe(1);
});

test('an order sent late counts from its day, and does not undo what has happened since', async () => {
  later(5 * DAY);
  const id = randomUUID();
  expect((await order(id, 2 * DAY)).order?.orderedOn).toBe('2026-03-05');
  await arrive(id, 0, DAY);
  // Sam also ordered it, before that arrived.
  expect((await order(randomUUID(), 3 * DAY, sam)).order).toBeNull();
  const next = randomUUID();
  expect((await order(next, 60)).order?.id).toBe(next);
});

test('a slow Arrived does not swallow the next order', async () => {
  const [first, next] = [randomUUID(), randomUUID()];
  await order(first);
  await arrive(first);
  expect((await order(next, 4)).order?.id).toBe(next);
});

test('an order still counts if someone else has got one meanwhile', async () => {
  await after('PUT', `/running-low/${low}/got-it`, { ago: 0 }, sam);
  later(DAY);
  const id = randomUUID();
  expect(await order(id)).toMatchObject({ low: null, order: { id } });
  expect(await arrive(id)).toMatchObject({ low: null, order: null });
  // Nothing was dealt with, so nothing comes back.
  expect(await undoArrive(id)).toMatchObject({ low: null, order: { id } });
});

test('an arrival leaves alone what was noticed after it', async () => {
  const id = randomUUID();
  await order(id);
  await after('PUT', `/running-low/${low}/got-it`, { ago: 0 }, sam);
  later(4 * DAY);
  const again = randomUUID();
  await after('POST', `/items/${tea}/running-low`, { id: again, ago: 0 });
  expect(await arrive(id, 1)).toMatchObject({ low: { id: again }, order: null });
  await undoArrive(id);
  // And one sent late, from before the report, whether or not they were sure of the day.
  expect(await arrive(id, null, DAY)).toMatchObject({ low: { id: again }, order: null });
  await undoArrive(id);
  expect(await arrive(id, 0, DAY)).toMatchObject({ low: { id: again }, order: null });
});

test('only your own Arrived can be undone, and not once it is ordered or low again', async () => {
  const id = randomUUID();
  await order(id);
  await arrive(id);
  expect((await undoArrive(id, 0, sam)).order).toBeNull();
  later(DAY);
  expect((await undoArrive(id, 2 * DAY)).order).toBeNull();
  const next = randomUUID();
  await order(next);
  expect(await undoArrive(id)).toMatchObject({ low: null, order: { id: next } });
  await after('DELETE', `/orders/${next}`);
  const again = randomUUID();
  await after('POST', `/items/${tea}/running-low`, { id: again, ago: 0 });
  expect(await undoArrive(id)).toMatchObject({ low: { id: again }, order: { id } });
});

test('not ordered after all can be taken back, keeping the day it was ordered', async () => {
  const id = randomUUID();
  await order(id);
  later(2 * DAY);
  expect(await after('DELETE', `/orders/${id}`, undefined, sam)).toMatchObject({
    low: { id: low },
    order: null,
  });
  expect((await after('PUT', `/orders/${id}/kept`)).order).toBeNull(); // Sam said it, not Alex.
  const kept = await after('PUT', `/orders/${id}/kept`, undefined, sam);
  expect(kept.order).toEqual({ id, orderedOn: '2026-03-02' });
  await after('DELETE', `/orders/${id}`);
  const next = randomUUID();
  await order(next);
  expect((await after('PUT', `/orders/${id}/kept`)).order?.id).toBe(next);
  // Once it has arrived, a late "not ordered" is ignored.
  await arrive(next);
  await after('DELETE', `/orders/${next}`);
  expect(row(next)).toMatchObject({ undone_at: null });
});

test('undoing the report that added something leaves it if it has been ordered', async () => {
  const id = randomUUID();
  await order(id);
  expect(await after('DELETE', `/running-low/${low}`)).toMatchObject({ low: null, order: { id } });
});

test('something that has been removed cannot be ordered', async () => {
  await send('DELETE', `/running-low/${low}`);
  const reply = await send('POST', `/items/${tea}/orders`, { id: randomUUID(), ago: 0 });
  expect(reply.statusCode).toBe(404);
  expect(orders()).toBe(0);
});

test('nothing is made up from a request that makes no sense', async () => {
  const id = randomUUID();
  await order(id);
  for (const daysAgo of [-1, 366, 1.5, '1', undefined]) {
    const reply = await send('PUT', `/orders/${id}/arrived`, { daysAgo, ago: 0 });
    expect(reply.statusCode, String(daysAgo)).toBe(400);
  }
  expect((await arrive(id, 30)).order).toBeNull();
  expect(row(id)?.arrived_on).toBe('2026-03-02');
  for (const path of [`/orders/${randomUUID()}/arrived`, `/orders/${low}/arrived`]) {
    expect((await send('PUT', path, { daysAgo: 0, ago: 0 })).statusCode).toBe(404);
  }
});
