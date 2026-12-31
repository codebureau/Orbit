import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import { daysFrom, todayIn } from '../../shared/src/dates.ts';
import { type Bought, goBy, usuallyLasts } from '../../shared/src/lookingBack.ts';
import { runsOutOn } from '../../shared/src/supply.ts';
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
async function item(
  name: string,
  answers: Record<string, string | number | null> = {},
  cookie = alex,
) {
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
    took: 4,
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

test('how long each lasted comes from when it ran low, and starts again with a bigger pack', async () => {
  // Midday, as the clocks change on the way.
  const start = new Date('2026-03-10T12:00:00+11:00');
  clock = start;
  const later = (days: number) => {
    clock = new Date(start.getTime() + days * DAY * 1000);
  };
  const litter = await item('Cat litter', { pack: '10 kg bag', orderLasts: 49 });
  const comes = async () => {
    const id = await ordered(litter);
    await send('PUT', `/orders/${id}/arrived`, { daysAgo: 0, ago: 0 });
    return id;
  };
  const low = async (days: number) => {
    const id = randomUUID();
    await send('POST', `/items/${litter}/running-low`, { id, ago: 0 });
    await send('PUT', `/running-low/${id}/lasts`, { days, ago: 0 });
    return id;
  };
  const first = await comes();
  later(30);
  await low(5);
  later(33);
  const second = await comes();
  const each = async () =>
    new Map((await bought()).map(({ id, lasted, before }) => [id, [lasted, before]]));
  expect([...(await each())]).toEqual(
    expect.arrayContaining([
      [first, [35, undefined]],
      [second, [undefined, undefined]],
    ]),
  );
  later(68);
  // What it is set to says nothing about how long they lasted, nor does first saying how many.
  await send('PUT', `/items/${litter}/answers/packs`, { value: 1, ago: 0 });
  await send('PUT', `/items/${litter}/answers/orderLasts`, { value: 35, ago: 0 });
  const lowId = await low(2);
  expect((await each()).get(second)).toEqual([35, undefined]);
  // The day it is Needed by isn't when it runs out.
  await send('PUT', `/running-low/${lowId}/lasts`, { on: '2026-05-30', ago: 0 });
  expect((await each()).get(second)).toEqual([undefined, undefined]);
  await send('PUT', `/running-low/${lowId}/lasts`, { days: 2, ago: 0 });
  // One that hasn't come yet isn't the next.
  const taken = await ordered(litter);
  expect((await each()).get(second)).toEqual([35, undefined]);
  await send('DELETE', `/orders/${taken}`, { everyone: false, ago: 0 });
  later(69);
  await send('PUT', `/items/${litter}/answers/pack`, { value: '15 kg bag', ago: 0 });
  const third = await comes();
  expect((await each()).get(second)).toEqual([35, true]);
  expect((await each()).get(third)).toEqual([undefined, undefined]);
});

test('one that never came says nothing about how long the last one lasted', async () => {
  const tea = await item('Tea');
  const start = clock;
  const ids: string[] = [];
  for (const days of [0, 20]) {
    clock = new Date(start.getTime() + days * DAY * 1000);
    const id = await ordered(tea);
    await send('PUT', `/orders/${id}/arrived`, { daysAgo: 0, ago: 0 });
    ids.push(id);
  }
  const first = async () => (await bought()).find(({ id }) => id === ids[0])?.lasted;
  expect(await first()).toBe(20);
  await send('PUT', `/fixes/${randomUUID()}`, {
    about: ids[1],
    fix: { kind: 'notSo', what: 'order' },
    ago: 0,
  });
  expect(await first()).toBeUndefined();
});

const runsOut = async (id: string) => {
  const items: Item[] = await send('GET', '/items');
  const it = items.find((one) => one.id === id);
  return it && { days: daysFrom(todayIn(zone, clock), runsOutOn(it) ?? ''), it };
};
/** Each came so many days after the start, at midday, with nobody saying it ran low. */
async function came(id: string, days: number[]) {
  const start = new Date('2026-03-10T12:00:00+11:00');
  for (const day of days) {
    clock = new Date(start.getTime() + day * DAY * 1000);
    const order = await ordered(id);
    await send('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago: 0 });
  }
}
const say = (id: string, question: string, value: string | number | null) =>
  send('PUT', `/items/${id}/answers/${question}`, { value, ago: 0 });

test('going by how long one really lasts moves when to order the next, and undoing it moves it back', async () => {
  const tea = await item('Tea', { orderLasts: 49 });
  await came(tea, [0, 35, 70, 105, 140]);
  // Each seemed to leave 14 days over.
  expect((await runsOut(tea))?.days).toBe(105);
  const those = await bought();
  const days = usuallyLasts(those) ?? 0;
  expect(days).toBe(35);
  const to = goBy(those, days, { orderLasts: 49, lastedFrom: null }, todayIn(zone, clock));
  await say(tea, 'lastedFrom', to.lastedFrom);
  await say(tea, 'orderLasts', to.orderLasts);
  expect(await runsOut(tea)).toMatchObject({ days: 35, it: { lastedFrom: to.lastedFrom } });
  await say(tea, 'lastedFrom', null);
  await say(tea, 'orderLasts', 49);
  expect((await runsOut(tea))?.days).toBe(105);

  await say(tea, 'lastedFrom', to.lastedFrom);
  await say(tea, 'orderLasts', 35);
  // What is said later is only about what comes later.
  clock = new Date(clock.getTime() + DAY * 1000);
  await say(tea, 'orderLasts', 60);
  expect((await runsOut(tea))?.days).toBe(59);
  // By then 25 days of the last one are left.
  await came(tea, [175]);
  expect((await runsOut(tea))?.days).toBe(85);
});

const goFor = async (id: string, days?: number) => {
  const it = (await runsOut(id))?.it;
  const now = { orderLasts: it?.orderLasts ?? null, lastedFrom: it?.lastedFrom ?? null };
  const those = await bought();
  const usual = days ?? usuallyLasts(those, now.orderLasts) ?? 0;
  const to = goBy(those, usual, now, todayIn(zone, clock));
  const set = async (what: typeof now) => {
    await say(id, 'lastedFrom', what.lastedFrom);
    await say(id, 'orderLasts', what.orderLasts);
  };
  await set(to);
  return { usual, undo: () => set(now) };
};
const upTo = (first: number, count: number, apart: number) =>
  Array.from({ length: count }, (_, n) => first + n * apart);

test.each([20, null])(
  'going by less never makes one that was set to %s last longer',
  async (first) => {
    const tea = await item('Tea', { orderLasts: first });
    await came(tea, upTo(0, 10, 20));
    clock = new Date(clock.getTime() + DAY * 1000);
    await say(tea, 'orderLasts', 49);
    await came(tea, upTo(200, 7, 35));
    const before = (await runsOut(tea))?.days ?? 0;
    const { usual, undo } = await goFor(tea);
    expect(usual).toBe(35);
    expect((await runsOut(tea))?.days).toBeLessThan(60);
    await undo();
    expect((await runsOut(tea))?.days).toBe(before);
  },
);

test('undoing puts back exactly what was there, and what was said before still holds', async () => {
  const tea = await item('Tea', { orderLasts: 49 });
  await came(tea, [0, 35, 70, 105]);
  await goFor(tea, 35);
  clock = new Date(clock.getTime() + DAY * 1000);
  await say(tea, 'orderLasts', 60);
  await came(tea, [140, 180, 220]);
  const before = (await runsOut(tea))?.days;
  expect(before).toBe(125);
  const { undo } = await goFor(tea, 40);
  // The one before was used in 35, so five days of it are left.
  expect((await runsOut(tea))?.days).toBe(45);
  await undo();
  expect((await runsOut(tea))?.days).toBe(before);
});

test('going by it is dropped if someone has said how long since', async () => {
  const tea = await item('Tea', { orderLasts: 49 });
  await came(tea, [0, 35, 70, 105]);
  clock = new Date(clock.getTime() + DAY * 1000);
  await say(tea, 'orderLasts', 42);
  const before = await runsOut(tea);
  const value = '2026-03-10 2026-06-23 35';
  await send('PUT', `/items/${tea}/answers/lastedFrom`, { value, ago: 3600 });
  expect(await runsOut(tea)).toEqual(before);
});

test('a pack changed and put straight back is the same, and one that differs starts again', async () => {
  const tea = await item('Tea', { pack: 'box' });
  await came(tea, [0, 35, 70]);
  const before = async () => (await bought()).filter((one) => one.before).length;
  clock = new Date(clock.getTime() + 60_000);
  await say(tea, 'pack', 'bag');
  expect(await before()).toBe(3);
  await say(tea, 'pack', 'box');
  expect(await before()).toBe(0);
});

test('how much is left, said once the next has come, is about that one', async () => {
  const tea = await item('Tea', { orderLasts: 14 });
  await came(tea, [0, 14, 28, 42]);
  clock = new Date(clock.getTime() + 3_600_000);
  await send('POST', `/items/${tea}/supply`, { id: randomUUID(), days: 14, ago: 0 });
  expect(usuallyLasts(await bought())).toBe(14);
});

test('how long one took to arrive is only known where both days are', async () => {
  const tea = await item('Tea');
  const took = async (arrived: object, ago = 5 * DAY) => {
    clock = new Date(clock.getTime() + 10 * DAY * 1000);
    const id = await ordered(tea, undefined, 'Example Teas', ago);
    await send('PUT', `/orders/${id}/arrived`, { ago: 0, ...arrived });
    return (await bought()).find((one) => one.id === id)?.took;
  };
  expect(await took({ daysAgo: 1 })).toBe(4);
  expect(await took({ daysAgo: 0 }, 0)).toBe(0);
  expect(await took({ daysAgo: null })).toBeUndefined();
  const waiting = await ordered(tea);
  const windows = await item('Window clean', { kind: 'service' });
  const clean = await ordered(windows, 9000, undefined, 5 * DAY);
  await send('PUT', `/orders/${clean}/arrived`, { daysAgo: 0, ago: 0 });
  const foil = await item('Foil');
  const got = { id: randomUUID(), since: todayIn(zone, clock), orders: 0, ago: 0 };
  await send('POST', `/items/${foil}/got`, got);
  const rest = (await bought()).filter(({ took }) => took === undefined);
  expect(rest.map(({ id }) => id)).toEqual(expect.arrayContaining([waiting, clean, got.id]));
  expect(rest).toHaveLength(4);
});

test('how its timing went is only there once someone could say, and not once it is a service', async () => {
  const tea = await item('Tea');
  const id = await ordered(tea);
  await send('PUT', `/orders/${id}/arrived`, { daysAgo: 0, ago: 0 });
  const says = async (value: string | null) => {
    await send('PUT', `/orders/${id}/facts/timing`, { value, ago: 0 });
    return (await bought())[0]?.timing;
  };
  expect(await says('ranOut')).toBe('ranOut');
  expect(await says('unsure')).toBeUndefined();
  expect(await says(null)).toBeUndefined();
  expect(await says('early')).toBe('early');
  await say(tea, 'kind', 'service');
  expect(await bought()).toMatchObject([{ of: { service: true } }]);
  expect((await bought())[0]?.timing).toBeUndefined();
});
