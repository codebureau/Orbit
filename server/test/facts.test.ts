import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything, Item } from '../../shared/src/api.ts';
import { applyTo, type Change, type Fix } from '../../shared/src/changes.ts';
import { todayIn } from '../../shared/src/dates.ts';
import { type History, historyWords } from '../../shared/src/history.ts';
import { summary } from '../../shared/src/reminders.ts';
import { shopFor } from '../../shared/src/shops.ts';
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
const say = (
  orderId: string,
  what: string,
  value: unknown,
  { ago = 0, cookie = alex, status = 200 } = {},
) => send('PUT', `/orders/${orderId}/facts/${what}`, { value, ago }, cookie, status);

test('who an order is from and what it cost are kept from On its way to the history', async () => {
  const id = await order();
  await say(id, 'supplier', ' Example  Pets ');
  await say(id, 'price', 4250, { cookie: sam });
  expect((await item()).order).toMatchObject({ supplier: 'Example Pets', price: 4250 });
  on('2026-02-04');
  await arrive(id);
  expect(await item()).toMatchObject({
    order: null,
    past: [
      {
        id,
        orderedOn: '2026-02-02',
        arrivedOn: '2026-02-04',
        supplier: 'Example Pets',
        price: 4250,
      },
    ],
  });
  expect(await told(litter)).toEqual([
    '2026-02-04 Arrived. Ordered Mon 2 Feb by Alex, 2 days before. From Example Pets, 42.50 (said by Sam).',
  ]);
  await say(id, 'supplier', null);
  expect((await item()).past?.[0]).not.toHaveProperty('supplier');
  expect((await told(litter))[0]).toMatch(/2 days before\. 42\.50 \(said by Sam\)\.$/);
});

const from = (
  orderId: string,
  value: string | null,
  link: unknown,
  { ago = 0, cookie = alex, status = 200, ...was }: Record<string, unknown> = {},
) =>
  send(
    'PUT',
    `/orders/${orderId}/facts/supplier`,
    { value, link, ago, ...was },
    String(cookie),
    Number(status),
  );
const SHOP = 'https://pets.example.com/litter?size=15';

test('where something was ordered is kept, however many orders ago', async () => {
  const id = await order();
  await say(id, 'supplier', 'Example Pets');
  await from(id, 'Example Pets', SHOP, { cookie: sam });
  expect((await item()).order).toMatchObject({ supplier: 'Example Pets', link: SHOP });
  await arrive(id);
  expect(shopFor(await item())).toEqual({
    link: SHOP,
    site: 'pets.example.com',
    name: 'Example Pets',
  });
  // Said once is enough, so what has happened doesn't repeat it.
  expect((await told(litter)).join()).not.toContain('example.com');
  // Whoever only added the address didn't say the name.
  expect((await told(litter)).join()).not.toContain('said by Sam');
  for (let n = 1; n <= 7; n += 1) {
    on(`2026-02-${10 + n}`);
    const next = await order();
    await say(next, 'supplier', 'Example Pets');
    await arrive(next);
    expect(shopFor(await item())?.link).toBe(SHOP);
  }
  expect((await item()).past?.some(({ link }) => link)).toBe(false);
  expect((await item()).shop).toEqual({ supplier: 'Example Pets', link: SHOP });
});

test.each([
  'javascript:alert(1)',
  'data:text/html,hello',
  'ftp://example.com',
  'https://example.com@elsewhere.example.net/',
  'example',
  '',
  42,
  `https://example.com/${'x'.repeat(1000)}`,
])('%j is not a web address to keep', async (value) => {
  const id = await order();
  await from(id, 'Example Pets', value, { status: 400 });
  expect((await item()).order).not.toHaveProperty('link');
});

test('an address is never left with someone else’s name', async () => {
  const id = await order();
  const kept = async () => {
    const { supplier, link } = (await item()).order ?? {};
    return [supplier, link];
  };
  // Two people at once: the later answer replaces all of the earlier one.
  await from(id, 'Example Pets', SHOP);
  await from(id, 'Example Teas', undefined, { cookie: sam });
  expect(await kept()).toEqual(['Example Teas', undefined]);
  await from(id, 'Example Pets', SHOP, { ago: DAY });
  expect(await kept()).toEqual(['Example Teas', undefined]);
  // Undoing is all or nothing.
  await from(id, 'Example Vets', undefined, { cookie: sam });
  const undo = { was: 'Example Teas', wasLink: null };
  await from(id, 'Example Pets', SHOP, { ...undo, status: 400 });
  expect(await kept()).toEqual(['Example Vets', undefined]);
  await from(id, 'Example Pets', SHOP, { was: 'Example Vets', wasLink: null });
  expect(await kept()).toEqual(['Example Pets', SHOP]);
  // The address alone has changed since.
  await from(id, null, null, { was: 'Example Pets', wasLink: null, status: 400 });
  await from(id, null, SHOP, { status: 400 });
  await say(id, 'link', SHOP, { status: 400 });
  expect(await kept()).toEqual(['Example Pets', SHOP]);
});

test('a late answer doesn’t add its address to a name given with the order', async () => {
  const id = randomUUID();
  const said = { supplier: 'Example Teas' };
  await send('POST', `/items/${litter}/orders`, { id, said, ago: 0 });
  await from(id, 'Example Pets', SHOP, { ago: DAY });
  expect((await item()).order).toMatchObject(said);
  expect((await item()).order).not.toHaveProperty('link');
});

test('a late answer doesn’t replace a newer one, and nonsense is refused', async () => {
  const id = await order();
  on('2026-02-04');
  await say(id, 'supplier', 'Example Pets');
  await say(id, 'supplier', 'Example Teas', { ago: DAY });
  await say(id, 'price', '42', { status: 400 });
  await say(id, 'colour', 'red', { status: 400 });
  expect((await item()).order).toMatchObject({ supplier: 'Example Pets' });
  await put(id, { kind: 'notSo', what: 'order' });
  await say(id, 'supplier', 'Example Teas', { status: 404 });
  db.exec("INSERT INTO household VALUES ('other', 'Other House', 'Europe/London', '2026-02-02')");
  const other = await order();
  db.exec("UPDATE item SET household_id = 'other'");
  await say(other, 'supplier', 'Example Teas', { status: 404 });
});

test('the phone shows the last few orders the same as the server', async () => {
  const both = async (change: object, sending: () => Promise<Everything>) => {
    const phone = await send('GET', '/items');
    const kept = { itemId: litter, id: 'x', at: clock.getTime(), ...change } as Change;
    const server = await sending();
    expect(applyTo(phone, kept, zone)).toEqual(server);
  };
  for (let n = 0; n < 7; n += 1) {
    on(`2026-02-${10 + 2 * n}`);
    const orderId = await order();
    await both({ kind: 'fact', orderId, what: 'supplier', value: 'Example Pets' }, () =>
      say(orderId, 'supplier', 'Example Pets'),
    );
    if (n === 0) {
      const said = { what: 'supplier', value: 'Example Pets', link: SHOP };
      await both({ kind: 'fact', orderId, ...said }, () => from(orderId, 'Example Pets', SHOP));
    }
    on(`2026-02-${11 + 2 * n}`);
    await both({ kind: 'arrived', orderId, daysAgo: n % 2 ? null : 0 }, () =>
      arrive(orderId, n % 2 ? null : 0),
    );
    await both({ kind: 'fact', orderId, what: 'price', value: 100 }, () =>
      say(orderId, 'price', 100),
    );
    await both({ kind: 'fact', orderId, what: 'price', value: null }, () =>
      say(orderId, 'price', null),
    );
  }
  expect((await item()).past).toHaveLength(6);
  on('2026-02-26');
  const got = { id: randomUUID(), since: '2026-02-23', orders: 1 };
  await both({ kind: 'got', orderId: got.id, ...got }, () =>
    send('POST', `/items/${litter}/got`, { ...got, ago: 0 }),
  );
  expect((await item()).past?.[0]).toMatchObject({ got: true });
  const { supply } = await item();
  const fix = { kind: 'dates', orderedOn: '2026-02-20' } as const;
  const about = String((await item()).past?.[1]?.id);
  await both({ kind: 'fix', fixId: got.id, about, fix, itemId: undefined }, async () => {
    await put(about, fix);
    return send('GET', '/items');
  });
  expect((await item()).supply).toEqual(supply);
});

test('something got, then not here after all, counts as an order once it arrives', async () => {
  const id = randomUUID();
  await send('POST', `/items/${litter}/got`, { id, since: '2026-02-01', orders: 0, ago: 0 });
  expect(await told(litter)).toEqual(expect.arrayContaining([expect.stringContaining('Got it')]));
  await send('DELETE', `/orders/${id}/arrived`, { ago: 0 });
  on('2026-02-06');
  const { items } = await send('PUT', `/orders/${id}/arrived`, { daysAgo: 0, ago: 0 });
  expect(items[0]?.past).toEqual([{ id, orderedOn: '2026-02-02', arrivedOn: '2026-02-06' }]);
  expect(await told(litter)).not.toEqual(
    expect.arrayContaining([expect.stringContaining('Got it')]),
  );
});

test('how the timing went goes with the arrival, and not without one', async () => {
  const id = await order();
  await say(id, 'timing', 'inTime');
  expect((await item()).order).not.toHaveProperty('timing');
  on('2026-02-04');
  await arrive(id);
  await say(id, 'timing', 'ranOut');
  expect((await item()).past?.[0]).toMatchObject({ timing: 'ranOut' });
  expect((await told(litter))[0]).toMatch(/2 days before\. It had run out by then\.$/);
  // It hadn't come after all, so when it does it is asked again.
  await send('DELETE', `/orders/${id}/arrived`, { ago: 0 });
  await arrive(id);
  expect((await item()).past?.[0]).not.toHaveProperty('timing');
});

test('what was settled about timing is kept, taken back, and moves the Daily summary', async () => {
  const say = (question: string, value: unknown, status = 200) =>
    send('PUT', `/items/${litter}/answers/${question}`, { value, ago: 0 }, alex, status);
  const phone = await send('GET', '/items');
  let shown = phone;
  for (const [question, value] of [
    ['soon', 14],
    ['soonAsked', '2026-02-02'],
    ['leadKept', 5],
  ] as const) {
    const kept = { itemId: litter, id: 'x', at: clock.getTime(), kind: 'answer', question, value };
    shown = applyTo(shown, kept as Change, zone);
    expect(await say(question, value)).toEqual(shown);
  }
  await say('soonAsked', 'yesterday', 400);
  // Lasts 16 more days and takes 3, so it is first brought up today, two weeks ahead.
  await send('PUT', `/items/${litter}/lead-time`, { days: 3, ago: 0 });
  await send('POST', `/items/${litter}/supply`, { id: randomUUID(), days: 16, ago: 0 });
  const daily = async () => summary((await send('GET', '/items')).items, today());
  expect((await daily())?.title).toMatch(/^Cat litter: order by /);
  await say('soon', null);
  expect(await item()).not.toHaveProperty('soon');
  expect(await daily()).toBeUndefined();
});

test('undoing a correction never replaces what someone else has said since', async () => {
  const id = await order();
  const undo = (value: string | null, was: string, status = 200) =>
    send('PUT', `/orders/${id}/facts/supplier`, { value, was, ago: 0 }, alex, status);
  await say(id, 'supplier', 'Example Pets');
  await say(id, 'supplier', 'Example Teas');
  await undo('Example Pets', 'Example Teas');
  await undo('Example Pets', 'Example Teas'); // Sent again.
  expect((await item()).order).toMatchObject({ supplier: 'Example Pets' });
  await say(id, 'supplier', 'Example Teas');
  await say(id, 'supplier', 'Example Homewares', { cookie: sam });
  await undo('Example Pets', 'Example Teas', 400);
  expect((await item()).order).toMatchObject({ supplier: 'Example Homewares' });
});

test('the history says who said something about someone else’s order', async () => {
  const id = await order();
  await arrive(id);
  await say(id, 'supplier', 'Example Pets');
  await say(id, 'price', 4200, { cookie: sam });
  await say(id, 'timing', 'inTime', { cookie: sam });
  expect((await told(litter))[0]).toMatch(
    /From Example Pets, 42\.00 \(said by Sam\)\. It came in time \(said by Sam\)\.$/,
  );
});

test('a late answer about an arrival since taken back isn’t given to the next one', async () => {
  const id = await order();
  on('2026-02-04');
  await arrive(id);
  on('2026-02-04', '09:30');
  await send('DELETE', `/orders/${id}/arrived`, { ago: 0 });
  on('2026-02-09');
  await arrive(id);
  await say(id, 'timing', 'ranOut', { ago: 5 * DAY, cookie: sam });
  expect((await item()).past?.[0]).not.toHaveProperty('timing');
});

test('what was done as a service stays so, and a phone’s wrong clock can’t keep Orbit quiet', async () => {
  const say = (question: string, value: string) =>
    send('PUT', `/items/${litter}/answers/${question}`, { value, ago: 0 });
  await say('kind', 'service');
  on('2026-02-03');
  await arrive(await order());
  on('2026-02-04');
  await say('kind', 'buy');
  await arrive(await order());
  expect((await item()).past?.map(({ booked = false }) => booked)).toEqual([false, true]);
  await say('soonAsked', '2027-02-04');
  expect((await item()).soonAsked).toBe('2026-02-04');
});

/** Got it, tapped with no connection by a phone that last saw `phone`. */
async function gotIt({ supply, past = [] }: Item, cookie = alex) {
  const got = { id: randomUUID(), since: supply?.on, orders: supply?.orders, ago: 0 };
  await send('POST', `/items/${litter}/got`, { ...got, knew: past.map(({ id }) => id) }, cookie);
  return got.id;
}
const ids = async () => (await item()).past?.map(({ id }) => id);

test.each([
  ['later', '2026-02-05'],
  ['earlier', '2026-02-03'],
  ['a day nobody is sure of', null],
])('Got it is kept after an arrival is corrected to %s with no connection', async (_, day) => {
  await send('PUT', `/items/${litter}/lead-time`, { days: 5, ago: 0 });
  const first = await order();
  on('2026-02-08');
  await arrive(first, 4); // It came on the 4th.
  const seen = await item();
  // Both done on the phone before either is sent.
  await put(first, { kind: 'dates', arrivedOn: day });
  const mine = await gotIt(seen);
  expect(await ids()).toEqual([mine, first]);
  // Someone who already knew of nothing newer than the first still means the same one.
  await gotIt(seen, sam);
  expect(await ids()).toEqual([mine, first]);
});

test('Got it is kept whichever of several arrivals was corrected', async () => {
  const older = await order();
  on('2026-02-06');
  await arrive(older);
  const newer = await order();
  on('2026-02-08');
  await arrive(newer);
  const seen = await item();
  await put(older, { kind: 'dates', arrivedOn: '2026-02-08' });
  await put(newer, { kind: 'dates', arrivedOn: '2026-02-07' });
  const mine = await gotIt(seen);
  expect(await ids()).toEqual([mine, newer, older]);
});

test.each(['got', 'reported'])(
  'two each, one %s first, are two when one phone was offline',
  async (how) => {
    const both = async (day: string, first: 'got' | 'reported') => {
      on(day);
      if (first === 'got') return gotIt(await item(), sam);
      const lowId = randomUUID();
      await send('POST', `/items/${litter}/running-low`, { id: lowId, ago: 0 }, sam);
      return send('PUT', `/running-low/${lowId}/got-it`, { ago: 0 }, sam);
    };
    on('2026-02-02');
    await arrive(await order());
    const { supply, past = [] } = await item();
    await both('2026-02-10', how as 'got');
    await both('2026-02-20', 'got');
    // Alex's phone had shown its own first one by the second.
    const mine = { id: randomUUID(), orders: 1 };
    const knew = past.map(({ id }) => id);
    const got = (more: object) => send('POST', `/items/${litter}/got`, { ...mine, ...more });
    await got({ since: supply?.on, knew, ago: 10 * DAY });
    await got({ id: randomUUID(), since: '2026-02-10', knew: [mine.id, ...knew], ago: 0 });
    // The first, and one for each time.
    expect(await ids()).toHaveLength(3);
  },
);
