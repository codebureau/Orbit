import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything, Item } from '../../shared/src/api.ts';
import type { Fix } from '../../shared/src/changes.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

// However late a Got it is sent, it counts once. Two a day apart or less are one, said by two People.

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
/** Seconds since 9 o'clock that day, or another time. */
const since = (day: string, time = '09:00') =>
  Math.round((clock.getTime() - Date.parse(`${day}T${time}:00+11:00`)) / 1000);

beforeEach(async () => {
  on('2026-02-02');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = { personName: 'Alex', householdName: 'Sample House', timeZone: 'Australia/Sydney' };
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

async function send(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  payload?: object,
  cookie = alex,
): Promise<Item> {
  const reply = await app.inject({
    method,
    url: `/api/households/${home}${path}`,
    payload,
    headers: { cookie, 'orbit-answer': 'everything' },
  });
  expect(reply.statusCode, reply.body).toBe(200);
  const [item] = (reply.json() as Everything).items;
  if (!item) throw new Error('No Item');
  return item;
}
const item = () => send('GET', '/items');
/** The days some came, newest said first. */
const days = async () => (await item()).past?.map(({ arrivedOn }) => arrivedOn) ?? [];

/** Got it with nothing reported, by a phone that last saw `phone`. */
async function got(phone: Item, cookie = alex, ago = 0) {
  const { supply, past = [] } = phone;
  const id = randomUUID();
  const body = {
    id,
    since: supply?.on ?? '2026-02-02',
    orders: supply?.orders ?? 0,
    knew: past.map((one) => one.id),
    knewOn: past.map((one) => one.arrivedOn),
    ago,
  };
  await send('POST', `/items/${litter}/got`, body, cookie);
  return id;
}
async function low(cookie = alex, ago = 0) {
  const id = randomUUID();
  await send('POST', `/items/${litter}/running-low`, { id, ago }, cookie);
  return id;
}
/** Got it on something reported. */
async function gotLow(lowId: string, cookie = alex, ago = 0) {
  const id = randomUUID();
  await send('PUT', `/running-low/${lowId}/got-it`, { id, ago }, cookie);
  return id;
}
const undo = (id: string, cookie = alex) => send('DELETE', `/orders/${id}/got`, { ago: 0 }, cookie);
async function fix(about: string, what: Fix, cookie = alex, ago = 0) {
  const id = randomUUID();
  await send('PUT', `/fixes/${id}`, { about, fix: what, ago }, cookie);
  return id;
}

test.each([
  ['the same day', '2026-02-18', 1],
  ['the day after', '2026-02-19', 1],
  ['two days after', '2026-02-20', 2],
  ['two weeks after', '2026-03-03', 2],
])('one sent late, and one someone else got %s', async (_, day, count) => {
  const phone = await item();
  on(day, '12:00');
  await got(phone);
  on('2026-03-04');
  await got(phone, sam, since('2026-02-18'));
  expect(await days()).toEqual([day, '2026-02-18'].slice(0, count));
  // The other way round, the late one is the newer.
  db.exec('DELETE FROM same_as; DELETE FROM item_order');
  await got(phone, alex, since('2026-02-18'));
  await got(phone, sam, since(day, '12:00'));
  expect(await days()).toEqual(count === 1 ? ['2026-02-18'] : [day, '2026-02-18']);
});

test.each([
  ['the day after', '2026-02-19', 1],
  ['two weeks after', '2026-03-03', 2],
])('the same of something reported, got by someone else %s', async (_, day, count) => {
  on('2026-02-17');
  const lowId = await low();
  on(day);
  await gotLow(lowId);
  on('2026-03-04');
  await gotLow(lowId, sam, since('2026-02-18'));
  expect(await days()).toEqual([day, '2026-02-18'].slice(0, count));
  expect(await item()).toMatchObject({ low: null, supply: { on: day } });
});

test('what came first is what dealt with the report, until it is taken back', async () => {
  on('2026-02-17');
  const lowId = await low();
  on('2026-03-03');
  const newer = await gotLow(lowId);
  on('2026-03-04');
  const older = await gotLow(lowId, sam, since('2026-02-18'));
  const dealt = () => db.prepare('SELECT id FROM item_order WHERE low_id = ?').all(lowId);
  expect(dealt()).toEqual([{ id: older }]);
  await undo(older, sam);
  // There is still one, so it isn't Running low again.
  expect(dealt()).toEqual([{ id: newer }]);
  expect((await item()).low).toBeNull();
  await undo(newer);
  expect((await item()).low?.id).toBe(lowId);
});

test('taking back the newer leaves the older, which dealt with the report', async () => {
  on('2026-02-17');
  const lowId = await low();
  on('2026-03-03');
  const newer = await gotLow(lowId);
  await gotLow(lowId, sam, since('2026-02-18'));
  await undo(newer);
  expect(await days()).toEqual(['2026-02-18']);
  expect(await item()).toMatchObject({ low: null, supply: { on: '2026-02-18' } });
});

test('got twice by one Person, on two devices, taking back one leaves the other', async () => {
  on('2026-02-17');
  const lowId = await low();
  on('2026-03-03');
  await gotLow(lowId);
  const older = await gotLow(lowId, alex, since('2026-02-18'));
  await undo(older);
  expect(await item()).toMatchObject({ low: null, supply: { on: '2026-03-03' } });
});

test('a late one from before a report, the same day, leaves it to what came after', async () => {
  const phone = await item();
  on('2026-02-20', '10:00');
  const lowId = await low();
  on('2026-02-23');
  const theirs = await gotLow(lowId);
  await got(phone, sam, since('2026-02-20'));
  expect(await days()).toHaveLength(2);
  const dealt = db.prepare('SELECT id FROM item_order WHERE low_id = ?').all(lowId);
  expect(dealt).toEqual([{ id: theirs }]);
});

test('what was got after a newer report is never what dealt with an older one', async () => {
  on('2026-02-17');
  const first = await low();
  const mine = await gotLow(first);
  on('2026-03-01');
  await gotLow(await low());
  on('2026-03-20');
  await got(await item());
  await undo(mine);
  expect(db.prepare('SELECT id FROM item_order WHERE low_id = ?').all(first)).toEqual([
    { id: mine },
  ]);
});

test('one got before the report, the same day, is not what someone got for it', async () => {
  on('2026-02-17');
  await got(await item());
  on('2026-02-17', '12:00');
  const lowId = await low();
  on('2026-03-03');
  await gotLow(lowId);
  await gotLow(lowId, sam, since('2026-02-18'));
  expect(await days()).toEqual(['2026-03-03', '2026-02-18', '2026-02-17']);
});

test('a late report and Got it are the same as what someone else got then, not as their own', async () => {
  const phone = await item();
  on('2026-02-17');
  await got(phone, sam);
  on('2026-03-01');
  const theirs = await low();
  on('2026-03-03');
  await gotLow(theirs);
  const late = async () =>
    gotLow(await low(sam, since('2026-02-17', '12:00')), sam, since('2026-02-18'));
  await late();
  expect(await days()).toEqual(['2026-03-03', '2026-02-18', '2026-02-17']);
  // Now said by Alex, it is the one Sam got.
  const again = await low(alex, since('2026-02-17', '13:00'));
  await gotLow(again, alex, since('2026-02-18', '13:00'));
  expect(await days()).toHaveLength(3);
});

test('a One-off is only done once, however far apart they say so', async () => {
  await send('PUT', `/items/${litter}/answers/kind`, { value: 'service', ago: 0 });
  await send('PUT', `/items/${litter}/answers/oneOff`, { value: 1, ago: 0 });
  const lowId = await low();
  const say = (id: string, cookie: string, ago: number) =>
    app.inject({
      method: 'PUT',
      url: `/api/households/${home}/running-low/${lowId}/got-it`,
      payload: { id, ago },
      headers: { cookie },
    });
  on('2026-02-20');
  await say(randomUUID(), alex, 0);
  await say(randomUUID(), sam, since('2026-02-05'));
  expect(db.prepare('SELECT count(*) AS n FROM item_order').get()?.n).toBe(1);
});

test('one later than the report was dealt with is about the next report', async () => {
  on('2026-02-17');
  const first = await low();
  on('2026-02-18');
  await gotLow(first);
  on('2026-03-02');
  await low();
  on('2026-03-05');
  await gotLow(first, sam, since('2026-03-03'));
  expect(await days()).toEqual(['2026-03-03', '2026-02-18']);
  expect((await item()).low).toBeNull();
});

test('three phones, two of them late, got it twice between them', async () => {
  on('2026-02-17');
  const lowId = await low();
  on('2026-03-03');
  await gotLow(lowId);
  on('2026-03-05');
  await gotLow(lowId, sam, since('2026-02-18'));
  await gotLow(lowId, sam, since('2026-03-03', '10:00'));
  expect(await days()).toEqual(['2026-03-03', '2026-02-18']);
});

test('a report sent late with its Got it is that one too', async () => {
  on('2026-03-01');
  const theirs = await low();
  on('2026-03-03');
  await gotLow(theirs);
  on('2026-03-04');
  const lowId = await low(sam, since('2026-02-17'));
  await gotLow(lowId, sam, since('2026-02-18'));
  expect(await days()).toEqual(['2026-03-03', '2026-02-18']);
  expect((await item()).low).toBeNull();
});

test('sent twice, a late one is still one, and stays undone', async () => {
  on('2026-02-17');
  const lowId = await low();
  on('2026-03-03');
  await gotLow(lowId);
  const [id, ago] = [randomUUID(), since('2026-02-18')];
  for (let n = 0; n < 2; n++) {
    await send('PUT', `/running-low/${lowId}/got-it`, { id, ago }, sam);
  }
  expect(await days()).toHaveLength(2);
  await undo(id, sam);
  await send('PUT', `/running-low/${lowId}/got-it`, { id, ago }, sam);
  expect(await days()).toEqual(['2026-03-03']);
});

test('Arrived, said days after it came, is the one someone got either day', async () => {
  const phone = await item();
  const order = randomUUID();
  await send('POST', `/items/${litter}/orders`, { id: order, ago: 0 });
  on('2026-02-12');
  await send('PUT', `/orders/${order}/arrived`, { daysAgo: 6, ago: 0 });
  on('2026-02-20');
  await got(phone, sam, since('2026-02-06'));
  await got(phone, sam, since('2026-02-12', '10:00'));
  expect(await days()).toEqual(['2026-02-06']);
  await got(phone, sam, since('2026-02-09'));
  expect(await days()).toHaveLength(2);
});

test('if nobody is sure when it came, it is any day it could have', async () => {
  const phone = await item();
  await send('PUT', `/items/${litter}/lead-time`, { days: 3, ago: 0 });
  const order = randomUUID();
  await send('POST', `/items/${litter}/orders`, { id: order, ago: 0 });
  on('2026-02-12');
  await send('PUT', `/orders/${order}/arrived`, { daysAgo: null, ago: 0 });
  on('2026-02-20');
  await got(phone, sam, since('2026-02-09'));
  expect(await days()).toEqual([null]);
  await got(phone, sam, since('2026-02-15'));
  expect(await days()).toHaveLength(2);
});

test('undoing “This didn’t happen” with no connection, then Got it, keeps both', async () => {
  on('2026-02-10');
  const first = await got(await item());
  on('2026-02-11');
  const wrong = await fix(first, { kind: 'notSo', what: 'order' });
  const phone = await item(); // Without it.
  on('2026-02-12');
  await send('DELETE', `/fixes/${wrong}`, { ago: since('2026-02-11', '10:00') });
  await got(phone, alex, since('2026-02-11', '10:05'));
  expect(await days()).toEqual(['2026-02-11', '2026-02-10']);
  // To Sam, who only saw that it hadn’t happened, it is news.
  await got(phone, sam, since('2026-02-11', '10:10'));
  expect(await days()).toHaveLength(2);
});

test('one the phone knew of, moved by someone else to the day of the Got it, is that one', async () => {
  on('2026-02-10');
  const first = await got(await item());
  const phone = await item();
  on('2026-02-16');
  await fix(first, { kind: 'dates', arrivedOn: '2026-02-16' }, sam);
  await got(phone);
  expect(await days()).toEqual(['2026-02-16']);
});

test('but not if it was already about then, or they moved it themselves', async () => {
  on('2026-02-10');
  const first = await got(await item());
  const phone = await item();
  on('2026-02-11');
  await fix(first, { kind: 'dates', arrivedOn: '2026-02-11' }, sam);
  await got(phone);
  expect(await days()).toHaveLength(2);
  on('2026-02-20');
  const then = await item();
  await fix(first, { kind: 'dates', arrivedOn: '2026-02-20' });
  await got(then); // Even from a phone that didn't show it moved.
  expect(await days()).toHaveLength(3);
});

test('moving one too old for the phone to show, then Got it, keeps both', async () => {
  const all: string[] = [];
  for (let n = 10; n < 17; n++) {
    on(`2026-02-${n}`);
    all.push(await got(await item()));
  }
  const phone = await item();
  const [oldest = ''] = all;
  expect(phone.past?.map(({ id }) => id)).not.toContain(oldest);
  on('2026-02-18');
  await fix(oldest, { kind: 'dates', arrivedOn: '2026-02-17' });
  const mine = await got(phone);
  expect((await item()).past?.[0]?.id).toBe(mine);
});

test('a phone that doesn’t say when what it knew of came still works', async () => {
  on('2026-02-10');
  await got(await item());
  const { supply, past = [] } = await item();
  on('2026-02-11');
  const more = { id: randomUUID(), since: supply?.on, orders: 1, knew: past.map(({ id }) => id) };
  await send('POST', `/items/${litter}/got`, { ...more, ago: 0 });
  expect(await days()).toHaveLength(2);
});
