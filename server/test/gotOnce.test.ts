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
async function gotLow(lowId: string, cookie = alex, ago = 0, phone?: Item) {
  const id = randomUUID();
  const { past = [] } = phone ?? {};
  const shown = phone && {
    knew: past.map((one) => one.id),
    knewOn: past.map((one) => one.arrivedOn),
  };
  await send('PUT', `/running-low/${lowId}/got-it`, { id, ...shown, ago }, cookie);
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
  const dealt = () =>
    db.prepare('SELECT id FROM item_order WHERE low_id = ? AND undone_at IS NULL').all(lowId);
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

// What a Tester found.

const order = async (cookie = alex, ago = 0) => {
  const id = randomUUID();
  await send('POST', `/items/${litter}/orders`, { id, ago }, cookie);
  return id;
};
const arrive = (id: string, daysAgo: number | null = 0, cookie = alex, ago = 0) =>
  send('PUT', `/orders/${id}/arrived`, { daysAgo, ago }, cookie);
const notSo = (id: string, cookie = alex, ago = 0) =>
  fix(id, { kind: 'notSo', what: 'order' }, cookie, ago);
const unfix = (id: string, cookie = alex, ago = 0) =>
  send('DELETE', `/fixes/${id}`, { ago }, cookie);
const linked = () =>
  db
    .prepare(
      'SELECT low_id, count(*) AS n FROM item_order WHERE undone_at IS NULL AND low_id IS NOT NULL GROUP BY low_id',
    )
    .all()
    .map(({ n }) => n);

test.each([true, false])(
  'an order sent late is still On its way, got twice since',
  async (last) => {
    on('2026-02-17');
    const lowId = await low();
    on('2026-02-21');
    const [first, second] = [since('2026-02-18'), 0];
    await gotLow(lowId, last ? sam : alex, last ? second : first);
    await gotLow(lowId, last ? alex : sam, last ? first : second);
    on('2026-02-22');
    const id = await order(sam, since('2026-02-17', '12:00'));
    expect((await item()).order?.id).toBe(id);
  },
);

test('Arrived can be undone late, though it was got again since', async () => {
  const id = await order();
  on('2026-02-17');
  const lowId = await low();
  on('2026-02-18');
  await arrive(id);
  on('2026-02-21');
  await gotLow(lowId, sam);
  on('2026-02-22');
  await send('DELETE', `/orders/${id}/arrived`, { ago: since('2026-02-18') - 5 });
  expect((await item()).order?.id).toBe(id);
  expect((await item()).low).toBeNull();
});

test('it is Running low again once neither happened, however each is taken back', async () => {
  on('2026-02-17');
  const lowId = await low();
  on('2026-03-03');
  const newer = await gotLow(lowId);
  const older = await gotLow(lowId, sam, since('2026-02-18'));
  const wrong = await notSo(older, sam);
  expect((await item()).low).toBeNull();
  // Undone and done again, it is as it was.
  await unfix(wrong, sam);
  expect(await days()).toEqual(['2026-03-03', '2026-02-18']);
  expect(linked()).toEqual([1]);
  await notSo(older, sam);
  await undo(newer);
  expect((await item()).low?.id).toBe(lowId);
});

test('a phone that gives no id can still undo its own', async () => {
  on('2026-02-17');
  const lowId = await low();
  on('2026-03-03');
  await send('PUT', `/running-low/${lowId}/got-it`, { ago: 0 });
  await gotLow(lowId, sam, since('2026-02-18'));
  await send('DELETE', `/running-low/${lowId}/got-it`, { ago: 0 });
  expect(await days()).toEqual(['2026-02-18']);
});

test('a late report is about what someone got since with nothing reported', async () => {
  const phone = await item();
  on('2026-02-18', '12:00');
  await got(phone);
  on('2026-02-19');
  const lowId = await low(sam, since('2026-02-18'));
  expect((await item()).low).toBeNull();
  await gotLow(lowId, sam, since('2026-02-18', '09:01'));
  expect(await days()).toEqual(['2026-02-18']);
});

test('the same undone with no connection, of something reported, keeps both', async () => {
  on('2026-02-10');
  const lowId = await low();
  const wrong = await notSo(await gotLow(lowId));
  on('2026-02-12');
  await unfix(wrong, alex, since('2026-02-11', '10:00'));
  await gotLow(lowId, alex, since('2026-02-11', '10:05'));
  expect(await days()).toEqual(['2026-02-11', '2026-02-10']);
});

test('what the phone showed had arrived is never what was got for a report', async () => {
  const id = await order();
  on('2026-02-10');
  const lowId = await low();
  on('2026-02-12');
  await arrive(id, null, sam);
  const phone = {
    ...(await item()),
    past: [{ id, orderedOn: '2026-02-02', arrivedOn: '2026-02-09' }],
  };
  await gotLow(lowId, alex, since('2026-02-10', '19:00'), phone);
  expect(await days()).toHaveLength(2);
});

test('how much was left, said since, doesn’t hide one from the day before', async () => {
  const phone = await item();
  on('2026-02-17');
  await got(phone);
  on('2026-02-20');
  await send(
    'POST',
    `/items/${litter}/supply`,
    { id: randomUUID(), days: 3, ago: since('2026-02-18') },
    sam,
  );
  const supply = { on: '2026-02-18', left: 3, orders: 0 };
  await got({ ...phone, supply }, sam, since('2026-02-18', '10:00'));
  expect(await days()).toEqual(['2026-02-17']);
});

test('the second of one day is the same for both, though both saw the first', async () => {
  on('2026-02-18');
  await got(await item());
  const phone = await item();
  on('2026-02-18', '12:00');
  await got(phone);
  await got(phone, sam, since('2026-02-18', '11:00'));
  expect(await days()).toHaveLength(2);
});

test('a report whose Got it didn’t happen is not something got', async () => {
  const phone = await item();
  on('2026-02-14');
  const lowId = await low(sam);
  const wrong = await gotLow(lowId);
  on('2026-02-15');
  await got(await item());
  await notSo(wrong);
  await got(phone, sam, since('2026-02-14', '12:00'));
  expect(await days()).toEqual(['2026-02-15']);
});

test('nor is an older one that was undone', async () => {
  const phone = await item();
  on('2026-02-17');
  const mine = await gotLow(await low());
  on('2026-02-18');
  const lowId = await low(sam);
  await undo(mine);
  on('2026-02-18', '12:00');
  const theirs = await got(phone, sam);
  expect((await item()).low).toBeNull();
  await undo(theirs, sam);
  expect((await item()).low?.id).toBe(lowId);
});

test('undoing “This didn’t happen” after it was got again keeps both', async () => {
  on('2026-02-10');
  const lowId = await low();
  on('2026-02-12');
  const wrong = await notSo(await gotLow(lowId));
  on('2026-02-20');
  await gotLow(lowId);
  await unfix(wrong);
  expect(linked()).toEqual([1]);
  expect(await item()).toMatchObject({ low: null, supply: { on: '2026-02-20' } });
});

test('with neither said to have happened, putting one back deals with the report', async () => {
  on('2026-02-10');
  const lowId = await low();
  on('2026-02-12');
  const older = await gotLow(lowId);
  on('2026-02-20');
  const newer = await gotLow(lowId, sam);
  const wrong = await notSo(older);
  await notSo(newer, sam);
  expect((await item()).low?.id).toBe(lowId);
  await unfix(wrong);
  expect((await item()).low).toBeNull();
  expect(await days()).toEqual(['2026-02-12']);
});

test('what was last done before it was a One-off doesn’t stop it being done', async () => {
  const lowId = await low();
  on('2026-02-12');
  await gotLow(lowId);
  on('2026-02-20');
  await send('PUT', `/items/${litter}/answers/kind`, { value: 'service', ago: 0 });
  await send('PUT', `/items/${litter}/answers/oneOff`, { value: 1, ago: 0 });
  on('2026-02-25');
  const reply = await app.inject({
    method: 'PUT',
    url: `/api/households/${home}/running-low/${lowId}/got-it`,
    payload: { id: randomUUID(), ago: 0 },
    headers: { cookie: sam, 'orbit-answer': 'everything' },
  });
  expect((reply.json() as Everything).items).toEqual([]);
});

test('“This didn’t happen” again, after it was undone, gives the report to what was got since', async () => {
  on('2026-02-03');
  const lowId = await low();
  on('2026-02-05');
  const first = await gotLow(lowId);
  const wrong = await notSo(first);
  on('2026-02-09');
  const second = await gotLow(lowId, sam);
  await unfix(wrong);
  await notSo(first);
  expect(await days()).toEqual(['2026-02-09']);
  // As if only the second had ever been got.
  expect((await item()).supply).toMatchObject({ on: '2026-02-09', left: 1 });
  await notSo(second, sam);
  expect(await item()).toMatchObject({ low: { noticedOn: '2026-02-03' } });
});

test('two put back on one report each keep it dealt with', async () => {
  on('2026-02-10');
  const lowId = await low();
  on('2026-02-12');
  const wrong = await notSo(await gotLow(lowId));
  on('2026-02-13');
  const second = await gotLow(lowId);
  await unfix(wrong);
  await undo(second);
  expect(await days()).toEqual(['2026-02-12']);
  expect((await item()).low).toBeNull();
});

test('a report put back was dealt with by what was got since', async () => {
  on('2026-02-10');
  const wrong = await fix(await low(), { kind: 'notSo', what: 'low' }, sam);
  on('2026-02-12');
  await got(await item());
  await unfix(wrong, sam);
  expect((await item()).low).toBeNull();
});

test.each([true, false])(
  'a late report can be taken back, and said how long it lasts, though it was got since (%s)',
  async (canChange) => {
    db.prepare("UPDATE household_person SET can_change = ? WHERE person_id = 'sam'").run(
      canChange ? 1 : 0,
    );
    const phone = await item();
    on('2026-02-05');
    await got(phone);
    const { supply } = await item();
    on('2026-02-06');
    const lowId = await low(sam, since('2026-02-04'));
    const lasts = { days: 2, ago: since('2026-02-04', '09:01') };
    await send('PUT', `/running-low/${lowId}/lasts`, lasts, sam);
    expect((await item()).usualDays).toBe(2);
    await send('DELETE', `/running-low/${lowId}`, undefined, sam);
    expect(await item()).toMatchObject({ low: null, supply });
    expect(await days()).toEqual(['2026-02-05']);
  },
);

test('but not once someone has dealt with it knowingly', async () => {
  const lowId = await low(sam);
  await gotLow(lowId);
  const reply = await app.inject({
    method: 'DELETE',
    url: `/api/households/${home}/running-low/${lowId}`,
    headers: { cookie: sam },
  });
  expect(reply.json()).toEqual({ error: 'added_since' });
});

test.each([
  ['the same day', '2026-02-05', '10:00'],
  ['the next day', '2026-02-06', '08:00'],
])('got before someone who didn’t know reported it %s, it is that one', async (_, day, time) => {
  const phone = await item();
  on('2026-02-05');
  const first = await got(phone);
  const { supply } = await item();
  on('2026-02-08');
  const lowId = await low(sam, since(day, time));
  const second = await gotLow(lowId, sam, since(day, time) - 300, phone);
  expect(await days()).toEqual(['2026-02-05']);
  expect(await item()).toMatchObject({ low: null, supply });
  // With only theirs taken back it is as they reported it.
  await undo(second, sam);
  expect((await item()).low).toMatchObject({ noticedOn: day });
  expect(await days()).toEqual(['2026-02-05']);
  await undo(first);
  expect(await days()).toEqual([]);
});

test.each([
  ['undone by both', (one: string, other: string) => undo(one).then(() => undo(other, sam))],
  ['said not to have happened', (one: string) => notSo(one)],
])('and it is Running low once that is %s', async (_, takeBack) => {
  const phone = await item();
  on('2026-02-05');
  const first = await got(phone);
  on('2026-02-06');
  const lowId = await low(sam, since('2026-02-05', '10:00'));
  const second = await gotLow(lowId, sam, since('2026-02-05', '10:05'), phone);
  await takeBack(first, second);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-05' });
});

test('an order that arrived before they reported it is that one too, until Arrived is undone', async () => {
  const orderId = randomUUID();
  await send('POST', `/items/${litter}/orders`, { id: orderId, ago: 0 });
  const phone = await item();
  on('2026-02-05');
  await send('PUT', `/orders/${orderId}/arrived`, { daysAgo: 0, ago: 0 });
  on('2026-02-06');
  const lowId = await low(sam, since('2026-02-05', '10:00'));
  await gotLow(lowId, sam, since('2026-02-05', '10:05'), phone);
  expect(await days()).toEqual(['2026-02-05']);
  await send('DELETE', `/orders/${orderId}/arrived`, { ago: 0 });
  expect(await item()).toMatchObject({ low: { noticedOn: '2026-02-05' }, order: { id: orderId } });
});

test('but if their phone had shown it, it was got again', async () => {
  on('2026-02-05');
  await got(await item());
  const phone = await item();
  on('2026-02-06');
  const lowId = await low(sam, since('2026-02-05', '10:00'));
  await gotLow(lowId, sam, since('2026-02-05', '10:05'), phone);
  expect(await days()).toEqual(['2026-02-05', '2026-02-05']);
});

test('one moved to after the report deals with it, and what was left then still counts', async () => {
  const first = await got(await item());
  on('2026-02-09');
  const lowId = await low();
  const phone = await item();
  on('2026-02-14');
  await fix(first, { kind: 'dates', arrivedOn: '2026-02-13' });
  await gotLow(lowId, sam, since('2026-02-13'), phone);
  expect(await days()).toEqual(['2026-02-13']);
  // 7 days' worth on the 9th.
  expect(await item()).toMatchObject({ low: null, supply: { on: '2026-02-13', left: 3 } });
});

test('nor twice if it was got again since, by then', async () => {
  const phone = await item();
  on('2026-02-26');
  const first = await got(phone);
  on('2026-03-05');
  await got(await item());
  const { supply } = await item();
  on('2026-03-07');
  const lowId = await low(sam, since('2026-02-27'));
  const late = await gotLow(lowId, sam, since('2026-02-27', '10:00'), phone);
  expect(await days()).toEqual(['2026-03-05', '2026-02-26']);
  expect(await item()).toMatchObject({ low: null, supply });
  // Without theirs, what was got since is what dealt with it.
  await undo(late, sam);
  await undo(first);
  expect(await days()).toEqual(['2026-03-05']);
  expect((await item()).low).toBeNull();
});

test('a late one doesn’t deal with a report made since', async () => {
  const phone = await item();
  on('2026-02-14');
  await got(phone);
  on('2026-02-21');
  await low();
  on('2026-02-22');
  const lowId = await low(sam, since('2026-02-14', '08:50'));
  await gotLow(lowId, sam, since('2026-02-14', '09:10'), phone);
  expect(await days()).toEqual(['2026-02-14']);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-21' });
});

test('nobody moved one that was only taken for someone else’s', async () => {
  const phone = await item();
  on('2026-02-09');
  await got(phone);
  on('2026-02-10', '10:00');
  const first = await got(phone, sam, since('2026-02-08'));
  // They had said theirs came earlier, which was refused.
  await send(
    'POST',
    `/items/${litter}/got`,
    {
      id: randomUUID(),
      since: '2026-02-08',
      orders: 1,
      knew: [first],
      knewOn: ['2026-02-04'],
      ago: 0,
    },
    sam,
  );
  expect(await days()).toEqual(['2026-02-10', '2026-02-09']);
});

test('nor one whose day is only a guess', async () => {
  const orderId = randomUUID();
  await send('POST', `/items/${litter}/orders`, { id: orderId, ago: 0 });
  on('2026-02-04');
  const lowId = await low();
  on('2026-02-06');
  await send('PUT', `/orders/${orderId}/arrived`, { daysAgo: null, ago: 0 }, sam);
  const id = randomUUID();
  const shown = { knew: [orderId], knewOn: ['2026-02-02'] };
  const ago = since('2026-02-04', '19:40');
  await send('PUT', `/running-low/${lowId}/got-it`, { id, ...shown, ago });
  expect(await days()).toHaveLength(2);
});

test('though one who didn’t know joined it, a third is still the same one', async () => {
  const phone = await item();
  on('2026-02-05');
  await got(phone);
  on('2026-02-06');
  const lowId = await low(sam, since('2026-02-05', '10:00'));
  await gotLow(lowId, sam, since('2026-02-05', '10:05'), phone);
  await got(phone, alex, since('2026-02-05', '10:06'));
  expect(await days()).toEqual(['2026-02-05']);
});

test('one taken for someone else’s, then moved by them to now, is that one', async () => {
  const phone = await item();
  on('2026-02-09');
  const first = await got(phone);
  on('2026-02-13');
  const second = await got(phone, sam, since('2026-02-08'));
  await fix(first, { kind: 'dates', arrivedOn: '2026-02-12' });
  const id = randomUUID();
  const shown = { knew: [second], knewOn: ['2026-02-08'] };
  await send(
    'POST',
    `/items/${litter}/got`,
    { id, since: '2026-02-08', orders: 1, ...shown, ago: 0 },
    sam,
  );
  expect(await days()).toEqual(['2026-02-12']);
});

test('one got just before it was a One-off doesn’t stop a report of it being done', async () => {
  const phone = await item();
  on('2026-02-12');
  await got(phone);
  const lowId = await low();
  await send('PUT', `/items/${litter}/answers/kind`, { value: 'service', ago: 0 });
  db.prepare(
    "INSERT INTO item_answer (item_id, question, value, set_at, set_by) SELECT ?, 'oneOff', 1, max(set_at), 'sam' FROM item_answer",
  ).run(litter);
  on('2026-02-12', '11:00');
  const id = randomUUID();
  await app.inject({
    method: 'PUT',
    url: `/api/households/${home}/running-low/${lowId}/got-it`,
    payload: { id, knew: [], knewOn: [], ago: 0 },
    headers: { cookie: sam },
  });
  expect(db.prepare('SELECT count(*) AS n FROM item_order').get()?.n).toBe(2);
});

// An older report, once what was said after it is taken back.

/** Reported on the 3rd and got, reported again on the 5th, then the first never happened. */
async function twoReports() {
  on('2026-02-03');
  const first = await gotLow(await low());
  on('2026-02-05');
  const second = await low(sam);
  on('2026-02-06');
  await notSo(first);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-05' });
  return second;
}
const undoLow = (id: string, cookie = alex) =>
  send('DELETE', `/running-low/${id}`, undefined, cookie);
const lowNotSo = (id: string, cookie = alex) => fix(id, { kind: 'notSo', what: 'low' }, cookie);

test('the older report is the latest word again once the newer is undone', async () => {
  const second = await twoReports();
  await undoLow(second, sam);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
  await undoLow(second, sam);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
});

test('or said not to have happened, until that is undone', async () => {
  const wrong = await lowNotSo(await twoReports());
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
  await unfix(wrong);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-05' });
  await lowNotSo((await item()).low?.id ?? '');
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
});

test('and if it was got meanwhile, putting the newer back leaves it got', async () => {
  const wrong = await lowNotSo(await twoReports());
  on('2026-02-07');
  const again = await gotLow((await item()).low?.id ?? '');
  await unfix(wrong);
  expect(await item()).toMatchObject({ low: null, supply: { on: '2026-02-07' } });
  expect(await days()).toEqual(['2026-02-07']);
  await undo(again);
  expect((await item()).low).not.toBeNull();
});

test('undoing a Got it after it was reported again leaves only the older one not got', async () => {
  on('2026-02-03');
  const first = await gotLow(await low());
  on('2026-02-05');
  const second = await low(sam);
  await undo(first);
  expect(await item()).toMatchObject({ low: { noticedOn: '2026-02-05' } });
  expect(await days()).toEqual([]);
  await undoLow(second, sam);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
});

test('but not once someone has said how much is left', async () => {
  const second = await twoReports();
  await send('POST', `/items/${litter}/supply`, { id: randomUUID(), days: 20, ago: 0 });
  await undoLow(second, sam);
  expect(await item()).toMatchObject({ low: null, supply: { on: '2026-02-06', left: 20 } });
});

test('an older report put back was dealt with by what was got for a newer one', async () => {
  on('2026-02-03');
  const first = await low(sam);
  const wrong = await lowNotSo(first, sam);
  on('2026-02-05');
  const second = await low();
  const mine = await gotLow(second);
  const { supply } = await item();
  await unfix(wrong, sam);
  expect(await item()).toMatchObject({ low: null, supply });
  expect(await days()).toEqual(['2026-02-05']);
  // With that taken back, one of them is open, and the other once that is gone too.
  await undo(mine);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-05' });
  await undoLow(second);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
});

test('but one got before it, the same day, leaves it Running low', async () => {
  on('2026-02-03');
  await got(await item());
  on('2026-02-03', '12:00');
  const wrong = await lowNotSo(await low());
  await unfix(wrong);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
});

test.each([
  ['the newer report', undoLow],
  ['a correction of it', lowNotSo],
])('an older report got by someone sent late stays got without %s', async (_, takeBack) => {
  on('2026-02-03');
  const first = await low();
  const phone = await item();
  on('2026-02-04', '12:00');
  const mine = await gotLow(first);
  on('2026-02-06');
  const second = await low();
  await undo(mine);
  const late = await gotLow(first, sam, since('2026-02-04'), phone);
  await takeBack(second);
  expect(await item()).toMatchObject({ low: null, supply: { on: '2026-02-04' } });
  await undo(late, sam);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
});

test.each([
  ['undone', (id: string) => undoLow(id)],
  ['said not to have happened', lowNotSo],
])('the newest of three can be put back with the one before it %s', async (_, takeBack) => {
  const second = await twoReports();
  await notSo(await gotLow(second));
  const again = await gotLow(second);
  on('2026-02-07');
  const third = await low();
  await notSo(again);
  const wrong = await lowNotSo(third);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-05' });
  await takeBack(second);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
  await unfix(wrong);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-07' });
});

test('a newer report is put back though the older was opened by another correction', async () => {
  on('2026-02-03');
  const first = await gotLow(await low());
  on('2026-02-05');
  const wrong = await lowNotSo(await low());
  await notSo(first);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
  await unfix(wrong);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-05' });
});

test('or by taking back how much was left', async () => {
  const second = await twoReports();
  const id = randomUUID();
  await send('POST', `/items/${litter}/supply`, { id, days: 20, ago: 0 });
  const wrong = await lowNotSo(second);
  expect((await item()).low).toBeNull();
  await fix(id, { kind: 'notSo', what: 'left' });
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
  await unfix(wrong);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-05' });
});

test('an older report stays got by what was got for a newer one that is then gone', async () => {
  on('2026-02-03');
  const wrong = await lowNotSo(await low(sam), sam);
  on('2026-02-05');
  const second = await low();
  on('2026-02-06');
  const mine = await gotLow(second);
  await unfix(wrong, sam);
  await lowNotSo(second);
  expect(await item()).toMatchObject({ low: null, supply: { on: '2026-02-06' } });
  await undo(mine);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
});

test('put back after the newer one was corrected too, an older report is Running low', async () => {
  on('2026-02-03');
  const first = await low();
  const mine = await gotLow(first);
  on('2026-02-05');
  const second = await low();
  await notSo(mine);
  const wrong = await lowNotSo(first);
  await lowNotSo(second);
  await unfix(wrong);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
});

test('a report put back is not got if its Got it was undone meanwhile', async () => {
  on('2026-02-03');
  const first = await low();
  const mine = await gotLow(first);
  const wrong = await lowNotSo(first);
  on('2026-02-05');
  const second = await low();
  await undo(mine);
  await unfix(wrong);
  await lowNotSo(second);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
});

test('nor if its Got it, since moved back to after it, still didn’t happen', async () => {
  on('2026-02-03');
  const mine = await gotLow(await low());
  on('2026-02-05');
  const move = { kind: 'dates', orderedOn: '2026-02-02', arrivedOn: '2026-02-02' } as const;
  const moved = await fix(mine, move);
  const wrong = await notSo(mine);
  await unfix(moved);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
  await unfix(wrong);
  expect((await item()).low).toBeNull();
});

test('nor does it stay got once the order that came is undone', async () => {
  const id = await order();
  on('2026-02-03');
  const wrong = await lowNotSo(await low(sam), sam);
  on('2026-02-05');
  const second = await low();
  on('2026-02-06');
  await arrive(id);
  await unfix(wrong, sam);
  await lowNotSo(second);
  expect((await item()).low).toBeNull();
  await send('DELETE', `/orders/${id}/arrived`, { ago: 0 });
  expect(await item()).toMatchObject({ low: { noticedOn: '2026-02-03' }, order: { id } });
});

test('an older report can’t be put back over one made since', async () => {
  on('2026-02-03');
  const wrong = await lowNotSo(await low());
  on('2026-02-05');
  await low();
  const reply = await app.inject({
    method: 'DELETE',
    url: `/api/households/${home}/fixes/${wrong}`,
    payload: { ago: 0 },
    headers: { cookie: alex },
  });
  expect(reply.json()).toEqual({ error: 'newer_since' });
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-05' });
});

// Reported by two People, before either phone had heard from the other.

const undoStays = async (lowId: string) => {
  const url = `/api/households/${home}/running-low/${lowId}`;
  return (await app.inject({ method: 'DELETE', url, headers: { cookie: sam } })).json();
};
const lets = (canChange: boolean) =>
  db
    .prepare("UPDATE household_person SET can_change = ? WHERE person_id = 'sam'")
    .run(canChange ? 1 : 0);

test.each([
  ['the first', true, true],
  ['the other', false, true],
  ['the first, and the other can only use things', true, false],
  ['the other, who can only use things', false, false],
])('one report by two stays until both undo it, begun by %s', async (_, firstBegins, canChange) => {
  lets(canChange);
  const mine = await low();
  const theirs = await low(sam);
  const takeBack = [() => undoLow(mine), () => undoLow(theirs, sam)];
  const [begin, end] = firstBegins ? takeBack : takeBack.reverse();
  await begin?.();
  // Sent again, it is still only theirs.
  await begin?.();
  expect((await item()).low).not.toBeNull();
  await end?.();
  expect((await item()).low).toBeNull();
  // Reported again since, neither being sent again takes that back.
  await low();
  await begin?.();
  await end?.();
  expect((await item()).low).not.toBeNull();
});

test('undone by the one who made it, then reported by them again, it takes them both once more', async () => {
  const mine = await low();
  const theirs = await low(sam);
  await undoLow(mine);
  const again = await low();
  await undoLow(theirs, sam);
  expect((await item()).low).not.toBeNull();
  await undoLow(again);
  expect((await item()).low).toBeNull();
});

test('a report both undo stays if one of them got it meanwhile', async () => {
  const mine = await low();
  const theirs = await low(sam);
  await undoLow(mine);
  await gotLow(mine);
  // They are told that it stays, as the only one to report it would be.
  expect(await undoStays(theirs)).toEqual({ error: 'added_since' });
  expect(db.prepare('SELECT undone_at FROM running_low').get()?.undone_at).toBeNull();
  expect(await days()).toEqual(['2026-02-02']);
});

test('or if someone else said how long it will last, to one who can only use things', async () => {
  lets(false);
  db.exec("INSERT INTO person VALUES ('kim', 'Kim', '2026-02-02')");
  const mine = await low();
  const theirs = await low(sam);
  db.prepare("UPDATE running_low SET lasts_set_by = 'kim'").run();
  await undoLow(mine);
  expect(await undoStays(theirs)).toEqual({ error: 'added_since' });
  expect((await item()).low).not.toBeNull();
});

test('taking back one of two from one Person, or someone else’s, leaves the rest said', async () => {
  const mine = await low();
  const onTablet = await low();
  const theirs = await low(sam);
  await undoLow(onTablet);
  await undoLow(mine, sam);
  await undoLow(theirs);
  await undoLow(theirs, sam);
  expect((await item()).low).not.toBeNull();
  await undoLow(mine);
  expect((await item()).low).toBeNull();
});

test('with a report both undid gone, an older one is the latest word again', async () => {
  on('2026-02-03');
  const first = await gotLow(await low());
  on('2026-02-05');
  const mine = await low();
  const theirs = await low(sam);
  await notSo(first);
  await undoLow(mine);
  await undoLow(theirs, sam);
  expect((await item()).low).toMatchObject({ noticedOn: '2026-02-03' });
});

test('but not if they said so themselves', async () => {
  lets(false);
  const mine = await low();
  const theirs = await low(sam);
  await send('PUT', `/running-low/${theirs}/lasts`, { days: 3, ago: 0 }, sam);
  await undoLow(mine);
  await undoLow(theirs, sam);
  expect((await item()).low).toBeNull();
});

test('nobody can take back what someone else reported as well', async () => {
  const mine = await low();
  const theirs = await low(sam);
  await undoLow(theirs);
  await undoLow(mine);
  expect((await item()).low).not.toBeNull();
  await undoLow(theirs, sam);
  expect((await item()).low).toBeNull();
});
