import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import { applyTo, type Change } from '../../shared/src/changes.ts';
import { addDays, todayIn } from '../../shared/src/dates.ts';
import { type History, historyWords } from '../../shared/src/history.ts';
import type { Bought } from '../../shared/src/lookingBack.ts';
import { attention } from '../../shared/src/supply.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

const zone = 'Australia/Sydney';
let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let sam: string;
let tea: string;
let low: string;
/** What the phone shows before the server has answered. */
let phone: Item[];

beforeEach(async () => {
  clock = new Date('2026-03-02T09:00:00+11:00');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = { personName: 'Alex', householdName: 'Sample House', timeZone: zone };
  alex = `orbit_device=${setUp(db, names, clock)}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  // Sam can use things, but not change them.
  db.prepare(
    "INSERT INTO household_person (household_id, person_id, can_change) VALUES (?, 'sam', 0)",
  ).run(home);
  sam = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, 'sam', clock).code, clock)}`;
  [tea, low] = [randomUUID(), randomUUID()];
  await send('POST', '/tracked', { id: tea, name: 'Tea', ago: 0 });
  await send('PUT', `/items/${tea}/answers/kind`, { value: 'buy', ago: 0 });
  await send('PUT', `/items/${tea}/lead-time`, { days: 3, ago: 0 });
  phone = await send('GET', '/items');
  days(0);
});
afterEach(async () => {
  await app.close();
  db.close();
});

/** Some days on, and always a minute, so no two things are at once. */
function days(count: number) {
  clock = new Date(clock.getTime() + count * 86_400_000 + 60_000);
}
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
type Doing = Change extends infer C ? (C extends Change ? Omit<C, 'id' | 'at'> : never) : never;
/** Done on the phone and sent, and the two agree about everything that matters here. */
async function act(
  change: Doing,
  path: [method: 'POST' | 'PUT' | 'DELETE', to: string, body?: object],
) {
  const made = { ...change, id: randomUUID(), at: clock.getTime() } as Change;
  phone = applyTo({ items: phone, routines: [] }, made, zone).items;
  const [method, to, body] = path;
  const items: Item[] = await send(method, to, { ago: 0, ...body });
  const seen = (all: Item[]) =>
    all.map(({ low, order, ranOut, supply, past }) => ({
      low,
      order: order?.id,
      ranOut,
      supply,
      timing: past?.map(({ timing }) => timing),
    }));
  expect(seen(phone)).toEqual(seen(items));
  phone = items;
  return items[0] as Item;
}
const report = () =>
  act({ kind: 'report', itemId: tea, lowId: low }, [
    'POST',
    `/items/${tea}/running-low`,
    { id: low },
  ]);
const runOut = (checkId: string = randomUUID()) =>
  act({ kind: 'left', itemId: tea, checkId, days: 0 }, [
    'POST',
    `/items/${tea}/supply`,
    { id: checkId, days: 0 },
  ]);
const order = (orderId: string) =>
  act({ kind: 'ordered', itemId: tea, orderId }, ['POST', `/items/${tea}/orders`, { id: orderId }]);
const arrives = (orderId: string, daysAgo: number | null = 0) =>
  act({ kind: 'arrived', itemId: tea, orderId, daysAgo }, [
    'PUT',
    `/orders/${orderId}/arrived`,
    { daysAgo },
  ]);
const takeBack = (about: string, back: Pick<Item, 'supply' | 'ranOut'>) => {
  const [fixId, fix] = [randomUUID(), { kind: 'notSo', what: 'left' } as const];
  return act({ kind: 'fix', fixId, about, fix, back }, ['PUT', `/fixes/${fixId}`, { about, fix }]);
};
const today = () => todayIn(zone, clock);
const bought = async (id: string) =>
  (await send('GET', '/bought')).find((one: Bought) => one.id === id) as Bought;

test('said of something Running low, it says since when, and answers how its order went', async () => {
  await report();
  days(3);
  const check = randomUUID();
  const gone = await runOut(check);
  expect(gone.ranOut).toEqual({ id: check, on: '2026-03-05' });
  expect(attention(gone, today())?.headline).toBe('ran out today');
  days(1);
  const id = randomUUID();
  expect((await order(id)).ranOut?.on).toBe('2026-03-05');
  days(1);
  const came = await arrives(id);
  expect(came.ranOut).toBeUndefined();
  expect(came.past?.[0]?.timing).toBe('ranOut');
  // None was left, though it had been noticed as having a week.
  expect(came.supply).toMatchObject({ left: 0, orders: 1 });
  expect((await bought(id)).timing).toBe('ranOut');
});

test('with nobody having noticed it, it needs ordering too', async () => {
  const gone = await runOut();
  expect(gone.low).toBeNull();
  expect(attention(gone, today())).toMatchObject({ headline: 'ran out today', soon: true });
  days(2);
  expect(attention(gone, today())?.headline).toBe('ran out Mon 2 Mar');
});

test('undone, it is as it was, and sent twice it is only said once', async () => {
  const before = await report();
  days(1);
  const check = randomUUID();
  await runOut(check);
  await runOut(check);
  const back = await takeBack(check, { supply: before.supply, ranOut: undefined });
  expect(back).toEqual(before);
});

test('two People saying so is once, from the first day, and either can be wrong', async () => {
  const [mine, theirs] = [randomUUID(), randomUUID()];
  await runOut(mine);
  days(2);
  phone = await send('POST', `/items/${tea}/supply`, { id: theirs, days: 0, ago: 0 }, sam);
  expect(phone[0]?.ranOut).toEqual({ id: mine, on: '2026-03-02' });
  const [fixId, fix] = [randomUUID(), { kind: 'notSo', what: 'left' }];
  phone = await send('PUT', `/fixes/${fixId}`, { about: mine, fix, ago: 0 });
  expect(phone[0]?.ranOut).toEqual({ id: theirs, on: '2026-03-04' });
});

test('some being left after all ends it, and counts from when it was noticed', async () => {
  await report();
  days(2);
  await runOut();
  days(1);
  const back = await act({ kind: 'lasts', itemId: tea, lowId: low, days: 14 }, [
    'PUT',
    `/running-low/${low}/lasts`,
    { days: 14 },
  ]);
  expect(back.ranOut).toBeUndefined();
  const id = randomUUID();
  await order(id);
  days(1);
  const came = await arrives(id);
  expect(came.past?.[0]?.timing).toBeUndefined();
  expect(came.supply?.left).toBe(10);
});

test('a day it is needed by doesn’t say there is any left, and nor does noticing it late', async () => {
  await runOut();
  days(1);
  await report();
  const on = addDays(today(), 5);
  const gone = await act({ kind: 'lasts', itemId: tea, lowId: low, days: 5, on }, [
    'PUT',
    `/running-low/${low}/lasts`,
    { on },
  ]);
  expect(gone.ranOut?.on).toBe('2026-03-02');
  expect(attention(gone, today())?.detail).toMatch(/^Ran out yesterday\. /);
});

test('noticed only once it had run out, none is carried over, even if it came that same day', async () => {
  await runOut();
  await report();
  const id = randomUUID();
  await order(id);
  const came = await arrives(id);
  expect(came.supply?.left).toBe(0);
  expect(came.past?.[0]?.timing).toBe('ranOut');
});

test('what someone answered about it stands, and it can be answered again', async () => {
  await runOut();
  const id = randomUUID();
  await order(id);
  days(3);
  await arrives(id);
  const say = async (value: string | null) =>
    (await send('PUT', `/orders/${id}/facts/timing`, { value, ago: 0 }))[0].past[0].timing;
  expect(await say('inTime')).toBe('inTime');
  expect((await bought(id)).timing).toBe('inTime');
  expect(await say(null)).toBe('ranOut');
});

test('one that came before it ran out is what ran out, and nobody said it was late', async () => {
  await report();
  const id = randomUUID();
  await order(id);
  days(5);
  await runOut();
  // It had been in the cupboard since yesterday.
  const came = await arrives(id, 1);
  expect(came.past?.[0]?.timing).toBeUndefined();
  expect(came).toMatchObject({ order: null, ranOut: { on: '2026-03-07' } });
  const next = randomUUID();
  await order(next);
  days(2);
  expect((await arrives(next)).past?.[0]?.timing).toBe('ranOut');
});

test('taking the arrival back brings it back, and the next time starts again', async () => {
  const gone = await runOut();
  const [id, next] = [randomUUID(), randomUUID()];
  const waiting = await order(id);
  days(3);
  await arrives(id);
  const undone = await act(
    {
      kind: 'undoArrived',
      itemId: tea,
      orderId: id,
      order: waiting.order as NonNullable<Item['order']>,
      low: null,
      supply: gone.supply,
      ranOut: gone.ranOut,
    },
    ['DELETE', `/orders/${id}/arrived`],
  );
  expect(undone.ranOut?.on).toBe('2026-03-02');
  days(0);
  await arrives(id);
  days(30);
  await order(next);
  days(3);
  const came = await arrives(next);
  expect(came.past?.map(({ timing }) => timing)).toEqual([undefined, 'ranOut']);
});

test('said late from a phone with no connection, it still answers how an order went', async () => {
  const id = randomUUID();
  await order(id);
  days(4);
  await send('PUT', `/orders/${id}/arrived`, { daysAgo: 0, ago: 0 });
  // Said the day before it came, and only sent now.
  const check = { id: randomUUID(), days: 0, ago: 86_400 };
  const [item] = await send('POST', `/items/${tea}/supply`, check, sam);
  expect(item.ranOut).toBeUndefined();
  expect(item.past[0].timing).toBe('ranOut');
});

test('how long one lasted is until the day it ran out, not the next one', async () => {
  const [first, second] = [randomUUID(), randomUUID()];
  await order(first);
  await arrives(first);
  days(20);
  await runOut();
  days(1);
  // Said again, which is no longer than the first time.
  await runOut();
  await order(second);
  days(9);
  await arrives(second);
  expect((await bought(first)).lasted).toBe(20);
});

test('nobody runs out of a service, and how many are left can say it too', async () => {
  await send('PUT', `/items/${tea}/answers/kind`, { value: 'service', ago: 0 });
  phone = await send('GET', '/items');
  days(0);
  expect((await runOut()).ranOut).toBeUndefined();
  await send('PUT', `/items/${tea}/answers/kind`, { value: 'buy', ago: 0 });
  phone = await send('GET', '/items');
  days(1);
  const count = (halves: number) => {
    const checkId = randomUUID();
    return act({ kind: 'count', itemId: tea, checkId, halves }, [
      'POST',
      `/items/${tea}/count`,
      { id: checkId, halves },
    ]);
  };
  expect((await count(4)).ranOut).toBeUndefined();
  days(1);
  expect((await count(0)).ranOut?.on).toBe('2026-03-04');
});

test('what has happened says so, and who said it', async () => {
  phone = await send('POST', `/items/${tea}/supply`, { id: randomUUID(), days: 0, ago: 0 }, sam);
  const { happened }: History = await send('GET', `/history?of=${tea}`);
  expect(happened.map((one) => historyWords(one, today()))).toEqual([
    { what: 'Ran out', detail: 'Said by Sam.' },
  ]);
});
