import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import { addDays, todayIn } from '../../shared/src/dates.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let sam: string;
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
  // Sam can use things, but not change them.
  db.prepare(
    "INSERT INTO household_person (household_id, person_id, can_change) VALUES (?, 'sam', 0)",
  ).run(home);
  sam = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, 'sam', clock).code, clock)}`;
  [tea, low] = [randomUUID(), randomUUID()];
  await send('POST', '/items', { id: tea, name: 'Tea', lowId: low, ago: 0 });
  later(60);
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
async function after(...args: Parameters<typeof send>): Promise<Item> {
  const reply = await send(...args);
  expect(reply.statusCode, reply.body).toBe(200);
  return reply.json()[0];
}
const day = (ahead: number) => addDays(todayIn('Australia/Sydney', clock), ahead);
const hold = (id: string, until: string | null, more = {}, who = alex) =>
  after('POST', `/items/${tea}/held-up`, { id, until, ago: 0, ...more }, who);
const rows = () => db.prepare('SELECT count(*) AS n FROM held_up').get()?.n;

test('it says until when, why and who, and nothing else about it changes', async () => {
  const before = await after('GET', '/items');
  const id = randomUUID();
  await hold(id, day(8), {}, sam);
  const held = await after('PUT', `/held-up/${id}/why`, { why: ' Out  of stock ', ago: 0 }, sam);
  expect(held).toEqual({
    ...before,
    heldUp: { id, until: '2026-03-10', why: 'Out of stock', by: { id: 'sam', name: 'Sam' } },
  });
});

test('sent twice it is kept once, and stays undone', async () => {
  const id = randomUUID();
  await hold(id, day(3));
  await hold(id, day(3));
  expect(rows()).toBe(1);
  expect((await after('DELETE', `/held-up/${id}`)).heldUp).toBeUndefined();
  expect((await hold(id, day(3))).heldUp).toBeUndefined();
  expect((await after('DELETE', `/held-up/${id}`)).heldUp).toBeUndefined();
});

test('the latest counts, whichever is sent last, and undoing it brings back the one before', async () => {
  const [first, second] = [randomUUID(), randomUUID()];
  later(600);
  await hold(second, day(9), { unsure: true });
  expect((await hold(first, day(3), { ago: 300 })).heldUp?.id).toBe(second);
  expect((await after('DELETE', `/held-up/${second}`)).heldUp?.id).toBe(first);
  // It can be ordered after all, and that can be undone too.
  const now = randomUUID();
  later(60);
  expect((await hold(now, null)).heldUp).toBeUndefined();
  expect((await after('DELETE', `/held-up/${now}`)).heldUp?.id).toBe(first);
});

test('why is not replaced by an older one', async () => {
  const id = randomUUID();
  await hold(id, day(3));
  later(600);
  await after('PUT', `/held-up/${id}/why`, { why: 'Out of stock', ago: 0 });
  const stale = await after('PUT', `/held-up/${id}/why`, { why: 'Closed', ago: 300 });
  expect(stale.heldUp?.why).toBe('Out of stock');
  expect((await after('PUT', `/held-up/${id}/why`, { why: null, ago: 0 })).heldUp?.why).toBe(
    undefined,
  );
});

test('Got it ends it, undoing that brings it back, and one said before then is over', async () => {
  const id = randomUUID();
  await hold(id, day(8));
  await after('PUT', `/running-low/${low}/got-it`, { ago: 0 });
  expect((await after('GET', '/items')).heldUp).toBeUndefined();
  expect((await after('DELETE', `/running-low/${low}/got-it`, { ago: 0 })).heldUp?.id).toBe(id);
  later(600);
  await after('PUT', `/running-low/${low}/got-it`, { ago: 0 });
  later(600);
  // Said on a phone that has only just been able to send it.
  await hold(randomUUID(), day(8), { ago: 900 });
  const again = await after('POST', `/items/${tea}/running-low`, { id: randomUUID(), ago: 0 });
  expect(again.low).not.toBeNull();
  expect(again.heldUp).toBeUndefined();
});

test('it ends with the report it is about, and is back with it', async () => {
  const id = randomUUID();
  await hold(id, day(60), { lowId: low });
  later(60);
  await after('PUT', `/running-low/${low}/got-it`, { ago: 0 });
  expect((await after('GET', '/items')).heldUp).toBeUndefined();
  const back = await after('DELETE', `/running-low/${low}/got-it`, { ago: 0 });
  expect(back.heldUp).toMatchObject({ id, lowId: low });
  // Reported by mistake. The next report is about another time.
  db.prepare('UPDATE running_low SET undone_at = ? WHERE id = ?').run(clock.toISOString(), low);
  later(600);
  const again = await after('POST', `/items/${tea}/running-low`, { id: randomUUID(), ago: 0 });
  expect(again.low).not.toBeNull();
  expect(again.heldUp).toBeUndefined();
});

test('said of a report someone else had already dealt with, it changes nothing', async () => {
  later(600);
  await after('PUT', `/running-low/${low}/got-it`, { ago: 300 }, sam);
  expect((await hold(randomUUID(), day(7), { lowId: low, ago: 200 })).heldUp).toBeUndefined();
  later(600);
  const order = randomUUID();
  await after('POST', `/items/${tea}/orders`, { id: order, ago: 0 });
  later(60);
  const { past = [] } = await after('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago: 0 });
  expect(past[0]).toMatchObject({ id: order });
  expect(past[0]).not.toHaveProperty('heldUp');
});

test('with no report, an order long after that day has nothing to do with it', async () => {
  await after('PUT', `/running-low/${low}/got-it`, { ago: 0 });
  later(60);
  await hold(randomUUID(), day(3));
  const ordered = async (days: number) => {
    later(days * 24 * 60 * 60);
    const order = randomUUID();
    await after('POST', `/items/${tea}/orders`, { id: order, ago: 0 });
    later(60);
    const { past } = await after('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago: 0 });
    await after('DELETE', `/orders/${order}/arrived`, { ago: 0 });
    await after('DELETE', `/orders/${order}`, { everyone: true, ago: 0 });
    return past?.[0]?.heldUp;
  };
  expect(await ordered(9)).toBe(true);
  expect(await ordered(3)).toBeUndefined();
});

test('why is only for whoever said it', async () => {
  const id = randomUUID();
  await hold(id, day(3));
  const reply = await send('PUT', `/held-up/${id}/why`, { why: 'Closed', ago: 0 }, sam);
  expect([reply.statusCode, reply.json()]).toEqual([403, { error: 'cannot_change' }]);
});

test('said just before midnight, it still means the next day', async () => {
  clock = new Date('2026-03-02T13:00:03Z'); // Midnight in Sydney was three seconds ago.
  expect((await hold(randomUUID(), '2026-03-03')).heldUp?.until).toBe('2026-03-03');
});

test('an order ends it once it comes, and remembers that it was held up', async () => {
  await hold(randomUUID(), day(1));
  later(2 * 24 * 60 * 60);
  const order = randomUUID();
  await after('POST', `/items/${tea}/orders`, { id: order, ago: 0 });
  later(60);
  const came = await after('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago: 0 });
  expect(came.heldUp).toBeUndefined();
  expect(came.past?.[0]).toMatchObject({ id: order, heldUp: true });
  // The next has nothing to do with it.
  later(60);
  const next = randomUUID();
  await after('POST', `/items/${tea}/orders`, { id: next, ago: 0 });
  later(60);
  const { past = [] } = await after('PUT', `/orders/${next}/arrived`, { daysAgo: 0, ago: 0 });
  expect(past.map(({ heldUp }) => heldUp)).toEqual([undefined, true]);
});

test('an impossible day is refused, judged by when it was said', async () => {
  const said = async (until: unknown, ago = 0) =>
    (await send('POST', `/items/${tea}/held-up`, { id: randomUUID(), until, ago })).statusCode;
  expect(await said(day(0))).toBe(400);
  expect(await said(day(-1))).toBe(400);
  expect(await said(day(366))).toBe(400);
  expect(await said('soon')).toBe(400);
  expect(await said(day(365))).toBe(200);
  // Yesterday, today was still to come.
  expect(await said(day(0), 24 * 60 * 60)).toBe(200);
  expect(rows()).toBe(2);
});

test('only this Household’s, and only what this Person said, can be changed or undone', async () => {
  const id = randomUUID();
  await hold(id, day(3));
  expect((await after('DELETE', `/held-up/${id}`, undefined, sam)).heldUp?.id).toBe(id);
  db.exec(`INSERT INTO household (id, name, time_zone, created_at)
    VALUES ('other', 'Other House', 'UTC', '2026-03-01')`);
  db.prepare('UPDATE item SET household_id = ? WHERE id = ?').run('other', tea);
  const mine = { id: randomUUID(), until: day(3), ago: 0 };
  expect((await send('POST', `/items/${tea}/held-up`, mine)).statusCode).toBe(404);
  expect((await send('PUT', `/held-up/${id}/why`, { why: 'No', ago: 0 })).statusCode).toBe(404);
  expect((await send('DELETE', `/held-up/${id}`)).statusCode).toBe(404);
});

test('what has happened tells it', async () => {
  await hold(randomUUID(), day(3), {}, sam);
  later(60);
  await hold(randomUUID(), null);
  const { happened } = (await send('GET', '/history')).json();
  const told = happened.filter(({ kind }: { kind: string }) => kind === 'heldUp');
  expect(told).toHaveLength(1);
  expect(told[0]).toMatchObject({ by: 'Sam', until: '2026-03-05', unsure: false, why: null });
});
