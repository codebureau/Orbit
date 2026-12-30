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
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES (?, 'sam')").run(home);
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
const undo = (id: string, everyone = false, ago = 0, who = alex) =>
  after('DELETE', `/orders/${id}`, { everyone, ago }, who);
const keep = (id: string, ago = 0, who = alex) => after('PUT', `/orders/${id}/kept`, { ago }, who);
const row = (id: string) => db.prepare('SELECT * FROM item_order WHERE id = ?').get(id);
const orders = () => db.prepare('SELECT count(*) n FROM item_order').get()?.n;

test('Ordered puts it On its way, and Arrived deals with it, each naming the Person', async () => {
  const id = randomUUID();
  expect(await order(id)).toMatchObject({
    low: { id: low },
    order: { id, orderedOn: '2026-03-02', expectedOn: null },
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
  await twice(() => undo(id));
  // A late repeat does not bring it back.
  expect((await order(id)).order).toBeNull();
});

test('two people ordering the same thing make one order', async () => {
  const [mine, theirs] = [randomUUID(), randomUUID()];
  await order(theirs, 0, sam);
  expect((await order(mine)).order?.id).toBe(theirs);
  // Undoing mine leaves Sam's.
  expect((await undo(mine)).order?.id).toBe(theirs);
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
  await undo(next);
  const again = randomUUID();
  await after('POST', `/items/${tea}/running-low`, { id: again, ago: 0 });
  expect(await undoArrive(id)).toMatchObject({ low: { id: again }, order: { id } });
});

test('not ordered after all can be taken back, keeping the day it was ordered', async () => {
  const id = randomUUID();
  await order(id);
  later(2 * DAY);
  expect(await undo(id, true, 0, sam)).toMatchObject({
    low: { id: low },
    order: null,
  });
  expect((await keep(id)).order).toBeNull(); // Sam said it, not Alex.
  const kept = await keep(id, 0, sam);
  expect(kept.order).toEqual({ id, orderedOn: '2026-03-02', expectedOn: null });
  await undo(id);
  const next = randomUUID();
  await order(next);
  expect((await keep(id)).order?.id).toBe(next);
  // Once it has arrived, a late "not ordered" is ignored.
  await arrive(next);
  await undo(next);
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

test('undoing your own order leaves someone else’s, but saying nobody ordered it does not', async () => {
  const [mine, theirs] = [randomUUID(), randomUUID()];
  await order(mine);
  await order(theirs, 0, sam);
  expect((await undo(mine)).order?.id).toBe(mine);
  expect((await arrive(theirs, 0, 0, sam)).order).toBeNull();
  await undoArrive(theirs, 0, sam);
  expect((await undo(theirs, true, 0, sam)).order).toBeNull();
});

test('an undo sent late does not bring back an order older than one that has come and gone', async () => {
  const [old, taken, next] = [randomUUID(), randomUUID(), randomUUID()];
  await order(old);
  await arrive(old);
  later(DAY);
  await order(taken);
  await undo(taken, true);
  later(DAY);
  await order(next, 0, sam);
  await arrive(next, 0, 0, sam);
  later(DAY);
  expect(await undoArrive(old, 2.5 * DAY)).toMatchObject({ low: null, order: null });
  expect(await keep(taken, 1.5 * DAY)).toMatchObject({ low: null, order: null });
});

test('a late Got it undo does not bring back a report older than one since dealt with', async () => {
  await after('PUT', `/running-low/${low}/got-it`, { ago: 0 });
  later(DAY);
  const again = randomUUID();
  await after('POST', `/items/${tea}/running-low`, { id: again, ago: 0 }, sam);
  await after('PUT', `/running-low/${again}/got-it`, { ago: 0 }, sam);
  expect((await after('DELETE', `/running-low/${low}/got-it`, { ago: DAY / 2 })).low).toBeNull();
});

test('an old "not ordered" does not replace a newer decision to keep it', async () => {
  const id = randomUUID();
  await order(id);
  later(DAY);
  await undo(id, true);
  await keep(id);
  expect((await undo(id, true, DAY / 2, sam)).order?.id).toBe(id);
  expect((await undo(id, true, 0, sam)).order).toBeNull();
});

test('a day given for it is kept, can be changed, and a late change does not replace a newer one', async () => {
  const id = randomUUID();
  await order(id);
  const give = (on: string | null, ago = 0, who = alex) =>
    after('PUT', `/orders/${id}/expected`, { on, ago }, who);
  expect((await give('2026-03-12')).order?.expectedOn).toBe('2026-03-12');
  later(2 * DAY);
  await give('2026-03-14', 0, sam);
  expect((await give('2026-03-10', DAY)).order?.expectedOn).toBe('2026-03-14');
  expect(row(id)?.expected_set_by).toBe('sam');
  expect((await give(null)).order?.expectedOn).toBeNull();
  for (const on of ['2026-02-30', '12 March', '2026-3-1', '', 5]) {
    const reply = await send('PUT', `/orders/${id}/expected`, { on, ago: 0 });
    expect(reply.statusCode, String(on)).toBe(400);
  }
  await give('2026-03-12');
  later(20 * DAY);
  await arrive(id, null);
  // Not sure when, so the estimate counts from the day given.
  expect((await after('GET', '/items')).supply?.on).toBe('2026-03-12');
  expect(row(id)?.arrived_on).toBeNull();
});

test('it is no longer On its way once everyone who ordered it has undone that', async () => {
  for (const mineFirst of [true, false]) {
    const [mine, theirs] = [randomUUID(), randomUUID()];
    await order(mine);
    await order(theirs, 0, sam);
    const both = [() => undo(mine), () => undo(theirs, false, 0, sam)];
    if (!mineFirst) both.reverse();
    expect((await both[0]?.())?.order?.id).toBe(mine);
    expect((await both[1]?.())?.order).toBeNull();
  }
});

const SAID = {
  orderedOn: '2026-02-27',
  expectedOn: '2026-03-06',
  supplier: 'Example Teas',
  link: 'https://teas.example.com/box?size=2',
  price: 0,
};
const orderSaying = (id: string, said: object, who = alex, ago = 0) =>
  send('POST', `/items/${tea}/orders`, { id, said, ago }, who);

test('an order can say all that its email did, once', async () => {
  const id = randomUUID();
  const first = await orderSaying(id, SAID);
  expect(first.json()[0].order).toEqual({ id, ...SAID });
  // Changed since, then sent again because the answer was lost.
  later(60);
  await send('PUT', `/orders/${id}/expected`, { on: '2026-03-09', ago: 0 }, sam);
  expect((await orderSaying(id, SAID)).json()[0].order).toMatchObject({ expectedOn: '2026-03-09' });
  expect(orders()).toBe(1);
  expect((await undo(id)).order).toBeNull();
});

test('what an email says changes nothing about an order someone else made first', async () => {
  const [mine, theirs] = [randomUUID(), randomUUID()];
  const before = (await order(theirs, 0, sam)).order;
  expect((await orderSaying(mine, SAID)).json()[0].order).toEqual(before);
  expect((await undo(mine)).order).toEqual(before);
});

test.each([
  [{ orderedOn: '2026-03-03' }, 'not_a_date'],
  [{ orderedOn: '2026-02-30' }, 'not_a_date'],
  [{ orderedOn: null }, 'not_a_date'],
  [{ expectedOn: 'Friday' }, 'not_a_date'],
  [{ orderedOn: '2026-03-01', expectedOn: '2026-02-28' }, 'not_a_date'],
  [{ price: -1 }, 'not_an_answer'],
  [{ price: '24' }, 'not_an_answer'],
  [{ supplier: 'x'.repeat(500) }, 'not_an_answer'],
  [{ supplier: 'Example Teas', link: 'javascript:alert(1)' }, 'not_an_answer'],
  [{ link: 'https://teas.example.com/' }, 'not_an_answer'],
])('an order saying %j is refused, and nothing is recorded', async (said, error) => {
  const reply = await orderSaying(randomUUID(), said);
  expect([reply.statusCode, reply.json()]).toEqual([400, { error }]);
  expect(orders()).toBe(0);
});
