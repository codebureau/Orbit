import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything, Item } from '../../shared/src/api.ts';
import { applyTo, type Change } from '../../shared/src/changes.ts';
import { leftNow } from '../../shared/src/counting.ts';
import { todayIn } from '../../shared/src/dates.ts';
import { runsOutOn } from '../../shared/src/supply.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { setUp } from '../src/people.ts';

const zone = 'Australia/Sydney';
const DAY = 24 * 60 * 60;
let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let tablets: string;
let routine: string;
let part: string;
let first: string;
let second: string;
/** What a phone would show, having only applied its own changes. */
let phone: Everything;

/** 9am in Sydney, in the weeks before its clocks change. */
const on = (day: string, time = '09:00') => {
  clock = new Date(`${day}T${time}:00+11:00`);
};
const today = () => todayIn(zone, clock);

async function send(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  payload?: object,
  status = 200,
): Promise<Everything> {
  const reply = await app.inject({
    method,
    url: `/api/households/${home}${path}`,
    payload,
    headers: { cookie: alex, 'orbit-answer': 'everything' },
  });
  expect(reply.statusCode, reply.body).toBe(status);
  return reply.json();
}
type Unsent<C = Change> = C extends Change ? Omit<C, 'id' | 'at'> : never;
/** Does it on the phone and the server, which must agree. */
async function both(change: Unsent, ...sent: Parameters<typeof send>) {
  phone = applyTo(phone, { ...change, id: 'x', at: clock.getTime() } as Change, zone);
  const server = await send(...sent);
  expect(look(phone)).toEqual(look(server));
  return server;
}
const look = ({ items, routines }: Everything) => ({
  items: items.map((item) => ({ ...item, left: left(item), short: runsOutOn(item), supply: 0 })),
  routines,
});
const left = ({ supply, uses = [] }: Item) =>
  supply?.count ? leftNow(supply.count, uses, today()) : undefined;
const now = async () => {
  phone = await send('GET', '/items');
  const [item] = phone.items;
  return item ? left(item) : undefined;
};

const setPortion = (portionId: string, name: string, halves: number, ago = 0) =>
  send('PUT', `/routines/${routine}/portions/${portionId}`, {
    version: randomUUID(),
    name,
    itemId: tablets,
    halves,
    ago,
  });
const count = (halves: number, ago = 0) =>
  send('POST', `/items/${tablets}/count`, { id: randomUUID(), halves, ago });
const answer = (question: string, value: unknown) =>
  send('PUT', `/items/${tablets}/answers/${question}`, { value, ago: 0 });
const got = async () => {
  const id = randomUUID();
  await send('POST', `/items/${tablets}/orders`, { id, ago: 0 });
  return send('PUT', `/orders/${id}/arrived`, { daysAgo: 0, ago: 0 });
};
const done = (day: string, ago = 0) =>
  send('POST', `/routines/${routine}/done`, { id: randomUUID(), on: day, ago });

beforeEach(async () => {
  on('2026-02-02');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = { personName: 'Alex', householdName: 'Sample House', timeZone: zone };
  alex = `orbit_device=${setUp(db, names, clock)}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  [tablets, routine, part, first, second] = Array.from({ length: 5 }, () => randomUUID()) as [
    string,
    string,
    string,
    string,
    string,
  ];
  phone = { items: [], routines: [] };
  await send('POST', '/tracked', { id: tablets, name: 'Cat tablets', ago: 0 });
  await send('POST', '/routines', { id: routine, name: 'Cat treatment', ago: 0 });
  await send('PUT', `/routines/${routine}/parts/${part}`, {
    version: randomUUID(),
    name: null,
    every: 2,
    unit: 'week',
    startsOn: '2026-02-05',
    ago: 0,
  });
  await setPortion(first, 'Miso', 2);
  await setPortion(second, 'Tofu', 1);
  await answer('unit', 'tablet');
  await answer('holds', 6);
  await now();
});

afterEach(async () => {
  await app.close();
  db.close();
});

test('it goes down on each day whether or not it was confirmed, and an order adds to it', async () => {
  await count(12);
  on('2026-02-06');
  expect(await now()).toBe(9);
  await done('2026-02-19', 0);
  expect(await now()).toBe(6);
  on('2026-02-20');
  expect(await now()).toBe(6);
  await answer('packs', 2);
  await got();
  expect(await now()).toBe(30);
  on('2026-02-20', '10:00');
  // A bigger pack from now on doesn't change what came before.
  await answer('holds', 100);
  expect(await now()).toBe(30);
});

test('the phone works out the same as the server, for every kind of change', async () => {
  const checkId = randomUUID();
  await both(
    { kind: 'count', itemId: tablets, checkId, halves: 9 },
    'POST',
    `/items/${tablets}/count`,
    { id: checkId, halves: 9, ago: 0 },
  );
  const doneId = randomUUID();
  on('2026-02-05');
  await both(
    { kind: 'done', routineId: routine, doneId, on: '2026-02-05' },
    'POST',
    `/routines/${routine}/done`,
    { id: doneId, on: '2026-02-05', ago: 0 },
  );
  expect(await now()).toBe(6);
  await both(
    { kind: 'undoDone', routineId: routine, doneId, on: '2026-02-05' },
    'DELETE',
    `/routine-done/${doneId}`,
    { ago: 0 },
  );
  expect(await now()).toBe(9);
  on('2026-02-12');
  await now();
  const [version, itemId] = [randomUUID(), tablets];
  const portion = { name: 'Miso', itemId, halves: 4 };
  await both(
    { kind: 'setPortion', routineId: routine, version, portion: { id: first, ...portion } },
    'PUT',
    `/routines/${routine}/portions/${first}`,
    { version, ...portion, ago: 0 },
  );
  expect(await now()).toBe(6);
  await both(
    { kind: 'removePortion', routineId: routine, portionId: second },
    'DELETE',
    `/routines/${routine}/portions/${second}`,
    { ago: 0 },
  );
  on('2026-02-20');
  expect(await now()).toBe(2);
  const lowId = randomUUID();
  await both({ kind: 'report', itemId, lowId }, 'POST', `/items/${itemId}/running-low`, {
    id: lowId,
    ago: 0,
  });
  const gotId = randomUUID();
  await both(
    { kind: 'gotIt', itemId, lowId, orderId: gotId },
    'PUT',
    `/running-low/${lowId}/got-it`,
    { id: gotId, ago: 0 },
  );
  expect(await now()).toBe(12);
  const orderId = randomUUID();
  await both({ kind: 'ordered', itemId, orderId }, 'POST', `/items/${itemId}/orders`, {
    id: orderId,
    ago: 0,
  });
  await both(
    { kind: 'arrived', itemId, orderId, daysAgo: 0 },
    'PUT',
    `/orders/${orderId}/arrived`,
    { daysAgo: 0, ago: 0 },
  );
  expect(await now()).toBe(24);
  on('2026-02-20', '09:01');
  await both({ kind: 'removeRoutine', routineId: routine }, 'PUT', `/routines/${routine}/removed`, {
    ago: 0,
  });
  expect(phone.items[0]?.uses).toEqual([]);
});

test('changing or removing a Routine leaves what it had already used', async () => {
  await count(24);
  on('2026-02-06');
  await setPortion(first, 'Miso', 4);
  on('2026-02-20');
  expect(await now()).toBe(24 - 3 - 5);
  await send('PUT', `/routines/${routine}/parts/${part}`, {
    version: randomUUID(),
    name: null,
    every: 1,
    unit: 'month',
    startsOn: '2026-03-20',
    ago: 0,
  });
  on('2026-03-15');
  expect(await now()).toBe(16);
  await send('PUT', `/routines/${routine}/removed`, { ago: 0 });
  // Another Routine takes over, long after.
  on('2026-03-25');
  routine = randomUUID();
  await send('POST', '/routines', { id: routine, name: 'Cat treatment two', ago: 0 });
  await setPortion(randomUUID(), 'Miso', 2);
  expect(await now()).toBe(16);
});

test('a count is what was there when it was said, before or after that day’s was used', async () => {
  on('2026-02-05', '10:00');
  await count(6);
  expect(await now()).toBe(6);
  on('2026-02-05', '11:00');
  await done('2026-02-05');
  expect(await now()).toBe(3);
  on('2026-02-05', '12:00');
  await count(4);
  expect(await now()).toBe(4);
  on('2026-02-06');
  expect(await now()).toBe(4);
  // Done by mistake and undone, that day's are still to be used.
  on('2026-02-19', '10:00');
  const id = randomUUID();
  await send('POST', `/routines/${routine}/done`, { id, on: '2026-02-19', ago: 0 });
  await send('DELETE', `/routine-done/${id}`, { ago: 0 });
  await count(6);
  on('2026-02-20');
  expect(await now()).toBe(3);
});

test('a late count doesn’t replace a newer one, and one sent twice counts once', async () => {
  on('2026-02-03');
  await count(12);
  await count(2, DAY);
  expect(await now()).toBe(12);
  const id = randomUUID();
  await send('POST', `/items/${tablets}/count`, { id, halves: 8, ago: 0 });
  await send('POST', `/items/${tablets}/count`, { id, halves: 1, ago: 0 });
  expect(await now()).toBe(8);
});

test('a late or repeated Portion doesn’t replace a newer one, or bring one back', async () => {
  await setPortion(first, 'Miso', 5);
  on('2026-02-03');
  await setPortion(first, 'Miso', 4);
  await setPortion(first, 'Miso', 9, DAY / 2);
  const own = async () =>
    (await send('GET', '/items')).routines[0]?.portions
      ?.filter(({ until }) => !until)
      .map(({ name, halves }) => [name, halves])
      .sort();
  expect(await own()).toEqual([
    ['Miso', 4],
    ['Tofu', 1],
  ]);
  await send('DELETE', `/routines/${routine}/portions/${second}`, { ago: 0 });
  await setPortion(second, 'Tofu', 1, 60);
  expect(await own()).toEqual([['Miso', 4]]);
});

test('only whole halves, of an Item in the same Household, can be used', async () => {
  const url = `/routines/${routine}/portions/${first}`;
  const good = { version: randomUUID(), name: null, itemId: tablets, halves: 1, ago: 0 };
  for (const wrong of [{ halves: 0 }, { halves: 1.5 }, { halves: 1000 }, { name: ' ' }]) {
    await send('PUT', url, { ...good, ...wrong }, 400);
  }
  db.exec("INSERT INTO household VALUES ('other', 'Other House', 'Europe/London', '2026-02-02')");
  const theirs = randomUUID();
  db.prepare(
    "INSERT INTO item (id, household_id, name, created_at, created_by) SELECT ?, 'other', 'Theirs', '2026', id FROM person",
  ).run(theirs);
  await send('PUT', url, { ...good, itemId: theirs }, 404);
  await send('POST', `/items/${theirs}/count`, { id: randomUUID(), halves: 2, ago: 0 }, 404);
  await send('POST', `/items/${tablets}/count`, { id: randomUUID(), halves: -1, ago: 0 }, 400);
});

test('moving one occurrence moves when its Portions are used', async () => {
  await count(12);
  await now();
  const instead = { to: '2026-02-09', parts: null };
  await both(
    { kind: 'once', routineId: routine, once: { on: '2026-02-05', ...instead } },
    'PUT',
    `/routines/${routine}/once/2026-02-05`,
    { ...instead, ago: 0 },
  );
  on('2026-02-09');
  expect(await now()).toBe(12);
  expect(phone.items[0]?.uses?.[0]?.once).toHaveLength(1);
  on('2026-02-10');
  expect(await now()).toBe(9);
  on('2026-02-20');
  expect(await now()).toBe(6);
  // The phone alone, from a move that brings running short closer.
  const last = { on: '2026-04-02', to: '2026-03-30', parts: null };
  const change = {
    kind: 'once',
    routineId: routine,
    once: last,
    id: 'x',
    at: clock.getTime(),
  } as const;
  expect(applyTo(phone, change, zone).items.map(runsOutOn)).toEqual(['2026-03-30']);
});

test('what a day has used stays used, whatever is changed later that day', async () => {
  await answer('orderLasts', 28);
  on('2026-02-05');
  await count(12);
  on('2026-02-05', '09:30');
  await done('2026-02-05');
  expect(await now()).toBe(9);
  on('2026-02-05', '10:00');
  const [version, portion] = [randomUUID(), { name: 'Miso', itemId: tablets, halves: 4 }];
  await both(
    { kind: 'setPortion', routineId: routine, version, portion: { id: first, ...portion } },
    'PUT',
    `/routines/${routine}/portions/${first}`,
    { version, ...portion, ago: 0 },
  );
  expect(await now()).toBe(9);
  await both(
    { kind: 'removePortion', routineId: routine, portionId: second },
    'DELETE',
    `/routines/${routine}/portions/${second}`,
    { ago: 0 },
  );
  expect(await now()).toBe(9);
  on('2026-02-05', '11:00');
  await both({ kind: 'removeRoutine', routineId: routine }, 'PUT', `/routines/${routine}/removed`, {
    ago: 0,
  });
  expect(await now()).toBe(9);
  // With no Routine to go by, it is estimated from how long an order lasts.
  expect(phone.items.map(runsOutOn)).toEqual(['2026-02-27']);
  on('2026-02-20');
  expect(await now()).toBe(9);
});

test('one of two Routines removed the day it was done leaves what the other still uses', async () => {
  const other = randomUUID();
  await send('POST', '/routines', { id: other, name: 'Cat treatment two', ago: 0 });
  await send('PUT', `/routines/${other}/parts/${randomUUID()}`, {
    version: randomUUID(),
    name: null,
    every: 1,
    unit: 'week',
    startsOn: '2026-02-05',
    ago: 0,
  });
  const portion = { version: randomUUID(), name: null, itemId: tablets, halves: 2, ago: 0 };
  await send('PUT', `/routines/${other}/portions/${randomUUID()}`, portion);
  await count(20);
  on('2026-02-05', '09:30');
  await done('2026-02-05');
  expect(await now()).toBe(17);
  on('2026-02-05', '10:00');
  await both({ kind: 'removeRoutine', routineId: routine }, 'PUT', `/routines/${routine}/removed`, {
    ago: 0,
  });
  expect(await now()).toBe(17);
  on('2026-02-06');
  expect(await now()).toBe(15);
  on('2026-02-20');
  expect(await now()).toBe(11);
});

test('a later change to a Portion doesn’t rewrite how much there was', async () => {
  const lowId = randomUUID();
  await send('POST', `/items/${tablets}/running-low`, { id: lowId, ago: 0 });
  await send('PUT', `/running-low/${lowId}/lasts`, { days: 20, ago: 0 });
  on('2026-02-03');
  await send('PUT', `/running-low/${lowId}/got-it`, { ago: 0 });
  expect(await now()).toBe(6 + 12);
  on('2026-02-04');
  await setPortion(first, 'Miso', 8);
  expect(await now()).toBe(18);
  on('2026-02-06');
  expect(await now()).toBe(9);
});

test('two People saying it was done, or two phones adding the same Portion, counts once', async () => {
  on('2026-02-05');
  await done('2026-02-05');
  await done('2026-02-05');
  await count(6);
  expect(await now()).toBe(6);
  on('2026-02-06');
  expect(await now()).toBe(6);
  await setPortion(randomUUID(), 'miso', 2);
  on('2026-02-20');
  expect(await now()).toBe(3);
});
