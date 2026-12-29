import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything, Item } from '../../shared/src/api.ts';
import { applyTo, type Fix } from '../../shared/src/changes.ts';
import { leftNow } from '../../shared/src/counting.ts';
import { todayIn } from '../../shared/src/dates.ts';
import { type History, historyWords } from '../../shared/src/history.ts';
import { runsOutOn } from '../../shared/src/supply.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

const zone = 'Australia/Sydney';
const DAY = 24 * 60 * 60;
let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let sam: string;
let litter: string;

const on = (day: string, time = '09:00') => {
  clock = new Date(`${day}T${time}:00+11:00`);
};
const today = () => todayIn(zone, clock);

beforeEach(async () => {
  on('2026-02-02');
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
  await send('PUT', `/items/${litter}/answers/orderLasts`, { value: 35, ago: 0 });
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
  status = 200,
): Promise<Everything> {
  const headers = { cookie, 'orbit-answer': 'everything' };
  const reply = await app.inject({
    method,
    url: `/api/households/${home}${path}`,
    payload,
    headers,
  });
  expect(reply.statusCode, reply.body).toBe(status);
  return reply.json();
}
/** Puts something right. Answers with its own id, for undoing. */
async function put(about: string, fix: Fix, { ago = 0, cookie = alex, status = 200 } = {}) {
  const id = randomUUID();
  await send('PUT', `/fixes/${id}`, { about, fix, ago }, cookie, status);
  return id;
}
const undo = (id: string, cookie = alex, status = 200) =>
  send('DELETE', `/fixes/${id}`, { ago: 0 }, cookie, status);
const told = async (of: string) => {
  const url = `/api/households/${home}/history?of=${of}`;
  const reply = await app.inject({ url, headers: { cookie: alex } });
  return (reply.json() as History).happened.map((one) => {
    const { what, detail } = historyWords(one, today());
    return `${one.day} ${what}. ${detail}`;
  });
};
const item = async (id = litter): Promise<Item> => {
  const found = (await send('GET', '/items')).items.find((one) => one.id === id);
  if (!found) throw new Error('Gone');
  return found;
};

async function order(days = 0) {
  const id = randomUUID();
  await send('POST', `/items/${litter}/orders`, { id, ago: days * DAY });
  return id;
}
const arrive = (id: string, daysAgo: number | null = 0) =>
  send('PUT', `/orders/${id}/arrived`, { daysAgo, ago: 0 });
async function low() {
  const id = randomUUID();
  await send('POST', `/items/${litter}/running-low`, { id, ago: 0 });
  return id;
}

test('the days of an order can be put right, and the estimate follows', async () => {
  const id = await order();
  on('2026-02-09');
  await arrive(id);
  expect(runsOutOn(await item())).toBe('2026-03-16');
  const fixed = await put(id, { kind: 'dates', orderedOn: '2026-02-01', arrivedOn: '2026-02-04' });
  expect(runsOutOn(await item())).toBe('2026-03-11');
  expect(await told(litter)).toEqual([
    '2026-02-04 Arrived. Ordered Sun 1 Feb by Alex, 3 days before. Corrected by Alex.',
  ]);
  // Not knowing is never turned into a date, and only the estimate goes by when it was likely.
  await put(id, { kind: 'dates', orderedOn: '2026-02-01', arrivedOn: null }, { cookie: sam });
  expect((await told(litter))[0]).toContain('on a day nobody was sure of');
  expect((await told(litter))[0]).toContain('Corrected by Sam.');
  // Sam's correction is newer, so undoing Alex's leaves it.
  await undo(fixed);
  expect((await told(litter))[0]).toContain('on a day nobody was sure of');
});

test.each([0, null])('not sure which day goes by when it was likely to arrive', async (said) => {
  db.prepare('UPDATE item SET lead_days = 3 WHERE id = ?').run(litter);
  const id = await order();
  on('2026-02-09');
  await arrive(id, said);
  await put(id, { kind: 'dates', orderedOn: '2026-01-28', arrivedOn: null });
  expect(runsOutOn(await item())).toBe('2026-03-07'); // 35 days from 31 January.
});

test('days that can’t be are refused', async () => {
  const id = await order();
  on('2026-02-09');
  await arrive(id);
  const before = await told(litter);
  for (const [orderedOn, arrivedOn] of [
    ['2026-02-05', '2026-02-04'],
    ['2026-02-01', '2026-02-10'],
    ['2026-02-10', null],
    ['2026-02-30', null],
    ['yesterday', '2026-02-04'],
  ] as const) {
    await put(id, { kind: 'dates', orderedOn, arrivedOn }, { status: 400 });
  }
  expect(await told(litter)).toEqual(before);
});

test('undoing a correction never takes away what happened after it', async () => {
  const id = await order();
  on('2026-02-04');
  const fixed = await put(id, { kind: 'dates', orderedOn: '2026-02-01', arrivedOn: null });
  await arrive(id);
  await undo(fixed);
  expect(await told(litter)).toEqual([
    '2026-02-04 Arrived. Ordered Mon 2 Feb by Alex, 2 days before.',
  ]);
});

test('an order that never happened leaves the Item Running low, as it was', async () => {
  const lowId = await low();
  const id = await order();
  on('2026-02-04');
  await arrive(id);
  expect((await item()).low).toBeNull();
  const fixed = await put(id, { kind: 'notSo', what: 'order' });
  expect(await item()).toMatchObject({ low: { id: lowId }, supply: null });
  expect(await told(litter)).toEqual(['2026-02-02 Running low. Said by Alex.']);
  await undo(fixed);
  expect((await item()).low).toBeNull();
  expect(await told(litter)).toHaveLength(2);
});

test('an old order that never happened doesn’t bring back an old report, or say how it ended', async () => {
  await low();
  const id = await order();
  await arrive(id);
  on('2026-02-20');
  await send('POST', `/items/${litter}/supply`, { id: randomUUID(), days: 10, ago: 0 });
  await put(id, { kind: 'notSo', what: 'order' });
  const now = await item();
  expect(now.low).toBeNull();
  expect(runsOutOn(now)).toBe('2026-03-02');
  expect((await told(litter)).at(-1)).toBe('2026-02-02 Running low. Said by Alex.');
});

test('a report or an amount that was wrong stops counting, and can come back', async () => {
  await arrive(await order());
  on('2026-02-04');
  const check = randomUUID();
  await send('POST', `/items/${litter}/supply`, { id: check, days: 3, ago: 0 });
  expect(runsOutOn(await item())).toBe('2026-02-07');
  const fixed = await put(check, { kind: 'notSo', what: 'left' }, { cookie: sam });
  expect(runsOutOn(await item())).toBe('2026-03-09');
  await undo(fixed); // Not Alex's to undo.
  expect(runsOutOn(await item())).toBe('2026-03-09');
  await undo(fixed, sam);
  expect(runsOutOn(await item())).toBe('2026-02-07');
  const lowId = await low();
  const wrong = await put(lowId, { kind: 'notSo', what: 'low' });
  expect((await item()).low).toBeNull();
  await low();
  // There is a newer report, and an Item is Running low once at a time.
  await undo(wrong, alex, 400);
  expect((await item()).low?.id).not.toBe(lowId);
});

const pattern = (startsOn: string, every = 1, unit = 'week') => ({
  version: randomUUID(),
  name: null,
  every,
  unit,
  startsOn,
  ago: 0,
});
/** 2 halves each Thursday from 5 February. */
async function treatment() {
  const [id, part] = [randomUUID(), randomUUID()];
  await send('POST', '/routines', { id, name: 'Cat treatment', ago: 0 });
  await send('PUT', `/routines/${id}/parts/${part}`, pattern('2026-02-05'));
  const portion = { version: randomUUID(), name: null, itemId: litter, halves: 2, ago: 0 };
  await send('PUT', `/routines/${id}/portions/${randomUUID()}`, portion);
  await send('POST', `/items/${litter}/count`, { id: randomUUID(), halves: 40, ago: 0 });
  return { id, part };
}
const left = async () => {
  const { supply, uses = [] } = await item();
  return supply?.count && leftNow(supply.count, uses, today());
};

test('a Routine marked done by mistake goes back to Not confirmed, whoever said so', async () => {
  const { id } = await treatment();
  const done = (cookie = alex) =>
    send('POST', `/routines/${id}/done`, { id: randomUUID(), on: '2026-02-05', ago: 0 }, cookie);
  on('2026-02-05');
  await done();
  await done(sam);
  on('2026-02-06');
  const fixed = await put(id, { kind: 'notDone', on: '2026-02-05' });
  expect((await send('GET', '/items')).routines[0]?.done).toEqual([]);
  // Its Portions still count as used.
  expect(await left()).toBe(38);
  on('2026-02-12');
  expect((await told(id)).at(-1)).toBe('2026-02-05 Not confirmed. ');
  await undo(fixed);
  expect((await told(id)).at(-1)).toBe('2026-02-05 Done. Said by Alex and Sam.');
});

test('a Routine brought back was not due while it was away, and used nothing', async () => {
  const { id } = await treatment();
  on('2026-02-10');
  await send('PUT', `/routines/${id}/removed`, { ago: 0 }, sam);
  on('2026-03-10');
  await put(id, { kind: 'bringBack' });
  const { routines } = await send('GET', '/items');
  expect(routines.map(({ name }) => name)).toEqual(['Cat treatment']);
  expect(await left()).toBe(38);
  on('2026-03-13');
  expect(await left()).toBe(36);
  on('2026-03-25');
  expect(await told(id)).toEqual([
    '2026-03-19 Not confirmed. ',
    '2026-03-12 Not confirmed. ',
    '2026-02-05 Not confirmed. ',
  ]);
});

test('changing the pattern later doesn’t fill in the time it was away', async () => {
  const { id, part } = await treatment();
  on('2026-02-10');
  await send('PUT', `/routines/${id}/removed`, { ago: 0 });
  on('2026-03-10');
  await put(id, { kind: 'bringBack' });
  on('2026-03-14');
  // Still counted from the first day, as the phone sends it when only the name changes.
  let phone = await send('GET', '/items');
  const change = pattern('2026-02-05', 2);
  const { version, ago, ...rest } = change;
  phone = applyTo(
    phone,
    {
      kind: 'setPart',
      routineId: id,
      version,
      part: { id: part, ...rest, unit: 'week' },
      id: 'x',
      at: clock.getTime(),
    },
    zone,
  );
  const server = await send('PUT', `/routines/${id}/parts/${part}`, change);
  expect(phone.routines).toEqual(server.routines);
  on('2026-04-20');
  expect((await told(id)).map((line) => line.slice(0, 10))).toEqual([
    '2026-04-16',
    '2026-04-02',
    '2026-03-19',
    '2026-03-12',
    '2026-02-05',
  ]);
});

test('an Item can be brought back, unless another has its name now', async () => {
  await send('PUT', `/items/${litter}/removed`, { ago: 0 }, sam);
  const other = randomUUID();
  await send('POST', '/tracked', { id: other, name: 'cat litter ', ago: 0 });
  await put(litter, { kind: 'bringBack' }, { status: 400 });
  await put(other, { kind: 'rename', name: 'Clumping litter' });
  const back = await put(litter, { kind: 'bringBack' });
  expect((await item()).name).toBe('Cat litter');
  await undo(back);
  expect((await send('GET', '/items')).items.map(({ name }) => name)).toEqual(['Clumping litter']);
});

test('renaming is refused if the name is used, and a late one doesn’t replace a newer one', async () => {
  const { id } = await treatment();
  await send('POST', '/tracked', { id: randomUUID(), name: 'Tea', ago: 0 });
  await put(litter, { kind: 'rename', name: ' TEA ' }, { status: 400 });
  await put(litter, { kind: 'rename', name: '\u200b' }, { status: 400 });
  on('2026-02-03');
  await put(litter, { kind: 'rename', name: 'Clumping  litter' });
  await put(litter, { kind: 'rename', name: 'Old litter' }, { ago: DAY / 2 });
  expect((await item()).name).toBe('Clumping litter');
  await put(litter, { kind: 'rename', name: 'clumping litter' }); // Its own name, typed better.
  expect((await item()).name).toBe('clumping litter');
  await put(id, { kind: 'rename', name: 'Tea' }); // A Routine may share an Item's name.
  expect((await send('GET', '/items')).routines[0]?.name).toBe('Tea');
});

test('the phone shows what it can at once, the same as the server', async () => {
  const { id } = await treatment();
  const lowId = await low();
  on('2026-02-05');
  await send('POST', `/routines/${id}/done`, { id: randomUUID(), on: '2026-02-05', ago: 0 });
  const orderId = await order();
  const both = async (about: string, fix: Fix) => {
    const phone = await send('GET', '/items');
    const fixId = randomUUID();
    const change = { kind: 'fix', fixId, about, fix, id: 'x', at: clock.getTime() } as const;
    const server = await send('PUT', `/fixes/${fixId}`, { about, fix, ago: 0 });
    expect(applyTo(phone, change, zone)).toEqual(server);
    // Sent twice is done once.
    expect(await send('PUT', `/fixes/${fixId}`, { about, fix, ago: 0 })).toEqual(server);
  };
  await both(orderId, { kind: 'dates', orderedOn: '2026-02-03', arrivedOn: null });
  await both(orderId, { kind: 'notSo', what: 'order' });
  await both(lowId, { kind: 'notSo', what: 'low' });
  await both(litter, { kind: 'rename', name: ' Clumping  litter ' });
  await both(id, { kind: 'rename', name: 'Tablets day' });
  await both(id, { kind: 'notDone', on: '2026-02-05' });
});

test('nothing in another Household can be touched, and nonsense is refused', async () => {
  const id = await order();
  db.exec("INSERT INTO household VALUES ('other', 'Other House', 'Europe/London', '2026-02-02')");
  db.exec("UPDATE item SET household_id = 'other'");
  for (const [about, fix] of [
    [id, { kind: 'dates', orderedOn: '2026-02-01', arrivedOn: null }],
    [id, { kind: 'notSo', what: 'order' }],
    [litter, { kind: 'rename', name: 'Mine now' }],
    [litter, { kind: 'bringBack' }],
    [litter, { kind: 'notDone', on: '2026-02-01' }],
  ] as [string, Fix][]) {
    await put(about, fix, { status: 404 });
  }
  await put(id, { kind: 'notSo', what: 'person' } as never, { status: 400 });
  await put(id, { kind: 'anything' } as never, { status: 400 });
  expect(db.prepare('SELECT count(*) n FROM fix').get()?.n).toBe(0);
});
