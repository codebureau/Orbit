import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything, Item } from '../../shared/src/api.ts';
import { applyTo, type Change } from '../../shared/src/changes.ts';
import { thisTime } from '../../shared/src/past.ts';
import { runsOutOn } from '../../shared/src/supply.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

// What an email said of something due: what it costs and who it is with, until it is done.

const zone = 'Australia/Sydney';
let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let sam: string;
let rego: string;
let lowId: string;

beforeEach(async () => {
  clock = new Date('2026-02-02T09:00:00+11:00');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = { personName: 'Alex', householdName: 'Sample House', timeZone: zone };
  alex = `orbit_device=${setUp(db, names, clock)}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-02-02')");
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES (?, 'sam')").run(home);
  sam = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, 'sam', clock).code, clock)}`;
  rego = randomUUID();
  lowId = randomUUID();
  await send('POST', '/items', { id: rego, name: 'Car rego', lowId, ago: 0 });
  await send('PUT', `/items/${rego}/answers/kind`, { value: 'service', ago: 0 });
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
  const reply = await app.inject({
    method,
    url: `/api/households/${home}${path}`,
    payload,
    headers: { cookie, 'orbit-answer': 'everything' },
  });
  return { status: reply.statusCode, all: reply.json() as Everything };
}
const lasts = (body: object, ago = 0) =>
  send('PUT', `/running-low/${lowId}/lasts`, { ...body, ago });
const now = async (): Promise<Item | undefined> =>
  (await send('GET', '/items')).all.items.find(({ id }) => id === rego);
const says = { supplier: 'Example Roads', price: 22050 };

test('what it says is kept with its day, and the phone shows the same', async () => {
  const before = (await send('GET', '/items')).all;
  const change: Change = {
    id: randomUUID(),
    at: clock.getTime(),
    itemId: rego,
    kind: 'lasts',
    lowId,
    days: 40,
    on: '2026-03-14',
    says,
  };
  const { all } = await lasts({ on: '2026-03-14', says });
  expect(all.items[0]?.low).toMatchObject({ neededOn: '2026-03-14', says });
  expect(applyTo(before, change, zone).items).toEqual(all.items);
  expect(thisTime(all.items[0] as Item)).toBe('220.50 this time. With Example Roads.');
});

test('moving the day keeps it, a newer email replaces it, and no day drops it', async () => {
  await lasts({ on: '2026-03-14', says });
  await lasts({ on: '2026-03-16' });
  expect((await now())?.low).toMatchObject({ neededOn: '2026-03-16', says });
  await lasts({ on: '2026-03-16', says: { price: 23000 } });
  expect((await now())?.low?.says).toEqual({ price: 23000 });
  await lasts({ on: '2026-03-16', says: {} });
  expect((await now())?.low).not.toHaveProperty('says');
  await lasts({ on: '2026-03-16', says });
  await lasts({ days: 14 });
  expect((await now())?.low).not.toHaveProperty('says');
});

test('one sent late doesn’t replace something newer', async () => {
  await lasts({ on: '2026-03-16', says });
  await lasts({ on: '2026-03-14', says: { price: 1 } }, 3600);
  expect((await now())?.low).toMatchObject({ neededOn: '2026-03-16', says });
});

test.each([
  [{ price: -1 }],
  [{ price: 'lots' }],
  [{ price: 1.5 }],
  [{ supplier: 'x'.repeat(41) }],
  [{ supplier: 7 }],
])('%o is refused', async (wrong) => {
  expect((await lasts({ on: '2026-03-14', says: wrong })).status).toBe(400);
  expect((await now())?.low).not.toHaveProperty('neededOn');
});

test('once done, the next time has none of it', async () => {
  await lasts({ on: '2026-03-14', says });
  const orderId = randomUUID();
  await send('PUT', `/running-low/${lowId}/got-it`, { id: orderId, knew: [], knewOn: [], ago: 0 });
  for (const [what, value] of Object.entries(says)) {
    await send('PUT', `/orders/${orderId}/facts/${what}`, { value, was: null, ago: 0 });
  }
  const done = await now();
  expect(done?.low).toBeNull();
  expect(done?.past?.[0]).toMatchObject(says);
  clock = new Date('2026-05-20T09:00:00+10:00');
  lowId = randomUUID();
  await send('POST', `/items/${rego}/running-low`, { id: lowId, ago: 0 });
  expect((await now())?.low).not.toHaveProperty('says');
});

/** Takes it back on the server and on a phone that knows the same, which must then agree. */
async function undo(was: string, days: number, back?: { on: string; says?: object }) {
  const before = (await send('GET', '/items')).all;
  const change = {
    id: randomUUID(),
    at: clock.getTime(),
    itemId: rego,
    kind: 'undoLasts',
    lowId,
    was,
    days,
    ...(back && { back }),
  } as Change;
  const { status, all } = await send('DELETE', `/running-low/${lowId}/lasts`, {
    was,
    ...back,
    ago: 0,
  });
  expect(status).toBe(200);
  expect(applyTo(before, change, zone).items).toEqual(all.items);
  return all.items[0]?.low;
}

test('undo goes back to what was there, even to a day that has gone by', async () => {
  await lasts({ on: '2026-03-14', says });
  clock = new Date('2026-03-16T09:00:00+11:00');
  await lasts({ on: '2026-03-28', says: { price: 100 } });
  const back = { on: '2026-03-14', says };
  const first = await undo('2026-03-28', 40, back);
  expect(first).toMatchObject({ neededOn: '2026-03-14', lastsDays: 40, says });
  // Sent again because the answer was lost.
  const again = { was: '2026-03-28', ...back, ago: 0 };
  const { all } = await send('DELETE', `/running-low/${lowId}/lasts`, again);
  expect(all.items[0]?.low).toEqual(first);
});

test('with no day before, undo goes back to how long it was to last', async () => {
  await lasts({ days: 9 });
  await lasts({ on: '2026-03-14', says });
  expect(await undo('2026-03-14', 9)).toEqual({
    id: lowId,
    noticedOn: '2026-02-02',
    lastsDays: 9,
  });
});

test('undo leaves what someone else has said since', async () => {
  await lasts({ on: '2026-03-14', says });
  const theirs = { on: '2026-03-14', says: { price: 24000 }, ago: 0 };
  await send('PUT', `/running-low/${lowId}/lasts`, theirs, sam);
  await send('DELETE', `/running-low/${lowId}/lasts`, { was: '2026-03-14', ago: 0 });
  expect((await now())?.low).toMatchObject({ neededOn: '2026-03-14', says: { price: 24000 } });
});

test('undo takes the day off a report someone else had already made, which stays', async () => {
  const mine = randomUUID();
  await send('POST', `/items/${rego}/running-low`, { id: mine, ago: 0 }, sam);
  await send('PUT', `/running-low/${mine}/lasts`, { on: '2026-03-14', says, ago: 0 }, sam);
  expect((await now())?.low).toMatchObject({ id: lowId, says });
  await send('DELETE', `/running-low/${mine}/lasts`, { was: '2026-03-14', ago: 0 }, sam);
  await send('DELETE', `/running-low/${mine}`, undefined, sam);
  expect((await now())?.low).toEqual({ id: lowId, noticedOn: '2026-02-02', lastsDays: 7 });
});

test('the phone keeps what was said as the server does', async () => {
  const given: [object, object | undefined][] = [
    [{ price: 0 }, { price: 0 }],
    [{ supplier: null, price: 5 }, { price: 5 }],
    [{ supplier: null, price: null }, undefined],
  ];
  for (const [said, kept] of given) {
    const before = (await send('GET', '/items')).all;
    const sent = { kind: 'lasts', lowId, days: 40, on: '2026-03-14', says: said };
    const change = { id: randomUUID(), at: clock.getTime(), itemId: rego, ...sent } as Change;
    const { all } = await lasts({ on: '2026-03-14', says: said });
    expect(all.items[0]?.low?.says).toEqual(kept);
    expect(applyTo(before, change, zone).items).toEqual(all.items);
  }
  await lasts({ on: '2026-03-14', says });
  const before = (await send('GET', '/items')).all;
  const moved = { kind: 'lasts', lowId, days: 42, on: '2026-03-16' };
  const change = { id: randomUUID(), at: clock.getTime(), itemId: rego, ...moved } as Change;
  const { all } = await lasts({ on: '2026-03-16' });
  expect(applyTo(before, change, zone).items).toEqual(all.items);
});

test('what someone said before an undo, but sent after it, stands', async () => {
  const start = clock.getTime();
  const at = (minutes: number) => {
    clock = new Date(start + minutes * 60_000);
  };
  await lasts({ on: '2026-03-20', says });
  at(10);
  await send('DELETE', `/running-low/${lowId}/lasts`, { was: '2026-03-20', ago: 0 });
  at(15);
  const theirs = { on: '2026-03-25', says: { price: 24000 }, ago: 10 * 60 };
  await send('PUT', `/running-low/${lowId}/lasts`, theirs, sam);
  expect((await now())?.low).toMatchObject({ neededOn: '2026-03-25', says: { price: 24000 } });
});

test('an undo sent late leaves the same day set again since', async () => {
  const start = clock.getTime();
  await lasts({ on: '2026-03-20', says });
  clock = new Date(start + 20 * 60_000);
  await lasts({ on: '2026-03-20', says: { price: 24000 } });
  clock = new Date(start + 30 * 60_000);
  const undoing = { was: '2026-03-20', ago: 25 * 60 };
  await send('DELETE', `/running-low/${lowId}/lasts`, undoing);
  expect((await now())?.low).toMatchObject({ neededOn: '2026-03-20', says: { price: 24000 } });
});

test('undo does nothing to another day, or to one already dealt with', async () => {
  await lasts({ on: '2026-03-14', says });
  await lasts({ on: '2026-03-20' });
  const undoing = { was: '2026-03-14', ago: 0 };
  await send('DELETE', `/running-low/${lowId}/lasts`, undoing);
  expect((await now())?.low).toMatchObject({ neededOn: '2026-03-20', says });
  const before = (await send('GET', '/items')).all;
  const change = {
    ...{ id: 'undo', at: clock.getTime(), itemId: rego, kind: 'undoLasts', lowId },
    ...{ was: '2026-03-14', days: 7 },
  } as Change;
  expect(applyTo(before, change, zone).items).toEqual(before.items);

  await send('PUT', `/running-low/${lowId}/got-it`, {
    id: randomUUID(),
    knew: [],
    knewOn: [],
    ago: 0,
  });
  const kept = () => db.prepare('SELECT needed_on, says FROM running_low').get();
  const was = kept();
  await send('DELETE', `/running-low/${lowId}/lasts`, { was: '2026-03-20', ago: 0 });
  expect(kept()).toEqual(was);
});

test('one that keeps its day is next due then, however it was done, and the phone agrees', async () => {
  let phone = (await send('GET', '/items')).all;
  async function both(change: object, ...request: Parameters<typeof send>) {
    const full = { id: randomUUID(), at: clock.getTime(), itemId: rego, ...change } as Change;
    phone = applyTo(phone, full, zone);
    expect((await send(...request)).all.items).toEqual(phone.items);
  }
  const dueOn = () => runsOutOn(phone.items[0] as Item);
  const at = (day: string) => {
    clock = new Date(`${day}T09:00:00+10:00`);
  };
  for (const [question, value] of [
    ['nextFrom', 'due'],
    ['orderLasts', 90],
  ] as const) {
    await both({ kind: 'answer', question, value }, 'PUT', `/items/${rego}/answers/${question}`, {
      value,
      ago: 0,
    });
  }
  const on = '2026-02-28';
  await both({ kind: 'lasts', lowId, days: 26, on }, 'PUT', `/running-low/${lowId}/lasts`, {
    on,
    ago: 0,
  });
  // Paid early, through the report.
  at('2026-02-20');
  const was = phone.items[0] as Item;
  const gotIt = (orderId: string) =>
    both({ kind: 'gotIt', lowId, orderId, dueOn: on }, 'PUT', `/running-low/${lowId}/got-it`, {
      id: orderId,
      dueOn: on,
      ago: 0,
    });
  const orderId = randomUUID();
  await gotIt(orderId);
  expect(dueOn()).toBe('2026-05-28');
  await both(
    { kind: 'undoGotIt', lowId, orderId, low: was.low, supply: was.supply },
    'DELETE',
    `/running-low/${lowId}/got-it`,
    { ago: 0 },
  );
  expect(phone.items[0]?.low?.neededOn).toBe(on);
  await gotIt(randomUUID());

  // Then late, with nobody having said anything.
  at('2026-06-10');
  const second = randomUUID();
  const { on: since, orders } = phone.items[0]?.supply ?? { on: '', orders: 0 };
  await both(
    { kind: 'got', orderId: second, since, orders, dueOn: '2026-05-28' },
    'POST',
    `/items/${rego}/got`,
    {
      id: second,
      dueOn: '2026-05-28',
      since,
      orders,
      ago: 0,
    },
  );
  expect(dueOn()).toBe('2026-08-28');

  // Noticed, with no day given, then booked and done.
  at('2026-08-20');
  const [third, next] = [randomUUID(), randomUUID()];
  await both({ kind: 'report', lowId: next }, 'POST', `/items/${rego}/running-low`, {
    id: next,
    ago: 0,
  });
  await both({ kind: 'ordered', orderId: third }, 'POST', `/items/${rego}/orders`, {
    id: third,
    ago: 0,
  });
  at('2026-09-03');
  await both(
    { kind: 'arrived', orderId: third, daysAgo: 1, dueOn: '2026-08-28' },
    'PUT',
    `/orders/${third}/arrived`,
    {
      daysAgo: 1,
      dueOn: '2026-08-28',
      ago: 0,
    },
  );
  expect(dueOn()).toBe('2026-11-28');

  // What it is counted from can be changed, and changed back.
  for (const [value, due] of [
    ['done', '2026-12-01'],
    ['due', '2026-11-28'],
  ] as const) {
    at('2026-09-04');
    await both(
      { kind: 'answer', question: 'nextFrom', value },
      'PUT',
      `/items/${rego}/answers/nextFrom`,
      { value, ago: 0 },
    );
    expect(dueOn()).toBe(due);
  }
});

test('a day given a whole month away is the one that was done, got or booked', async () => {
  await send('PUT', `/items/${rego}/answers/nextFrom`, { value: 'due', ago: 0 });
  await send('PUT', `/items/${rego}/answers/orderLasts`, { value: 30, ago: 0 });
  await lasts({ on: '2026-03-14' });
  let phone = (await send('GET', '/items')).all;
  async function both(change: object, ...request: Parameters<typeof send>) {
    const full = { id: randomUUID(), at: clock.getTime(), itemId: rego, ...change } as Change;
    phone = applyTo(phone, full, zone);
    const { items } = (await send(...request)).all;
    expect(items).toEqual(phone.items);
    return runsOutOn(items[0] as Item);
  }
  const orderId = randomUUID();
  await both({ kind: 'ordered', orderId }, 'POST', `/items/${rego}/orders`, {
    id: orderId,
    ago: 0,
  });
  clock = new Date('2026-02-04T09:00:00+11:00');
  const arrived = { kind: 'arrived', orderId, daysAgo: 1 };
  const undone = phone.items[0] as Item;
  const path = `/orders/${orderId}/arrived`;
  expect(await both(arrived, 'PUT', path, { daysAgo: 1, ago: 0 })).toBe('2026-04-14');
  const { order, low, supply } = undone;
  await both({ kind: 'undoArrived', orderId, order, low, supply }, 'DELETE', path, { ago: 0 });
  await both({ kind: 'undoOrdered', orderId }, 'DELETE', `/orders/${orderId}`, {
    everyone: false,
    ago: 0,
  });
  const got = randomUUID();
  const next = await both(
    { kind: 'gotIt', lowId, orderId: got },
    'PUT',
    `/running-low/${lowId}/got-it`,
    { id: got, ago: 0 },
  );
  expect(next).toBe('2026-04-14');
});

test('two People each saying one is done, however far apart, don’t skip the next', async () => {
  await send('PUT', `/items/${rego}/answers/nextFrom`, { value: 'due', ago: 0 });
  await send('PUT', `/items/${rego}/answers/orderLasts`, { value: 30, ago: 0 });
  await lasts({ on: '2026-03-10' });
  const dueOn = '2026-03-10';
  clock = new Date('2026-03-12T09:00:00+11:00');
  const first = { id: randomUUID(), dueOn, ago: 0 };
  await send('PUT', `/running-low/${lowId}/got-it`, first);
  clock = new Date('2026-03-27T09:00:00+11:00');
  // Sam's phone was out of touch, and says so twice.
  const late = { id: randomUUID(), dueOn, ago: 24 * 60 * 60 };
  for (const _ of [1, 2]) {
    expect((await send('PUT', `/running-low/${lowId}/got-it`, late, sam)).status).toBe(200);
  }
  expect(runsOutOn((await now()) as Item)).toBe('2026-04-10');
  // Done days early, the next one that was showing is the one that is done.
  const next = { id: randomUUID(), since: '2026-03-26', orders: 1, dueOn: '2026-04-10', ago: 0 };
  await send('POST', `/items/${rego}/got`, next);
  expect(runsOutOn((await now()) as Item)).toBe('2026-05-10');
  const wrong = { id: randomUUID(), since: '2026-03-26', orders: 1, dueOn: 7, ago: 0 };
  await send('POST', `/items/${rego}/got`, { ...wrong, dueOn: 'soon' });
  expect(
    db.prepare('SELECT due_on FROM item_order WHERE id = ?').get(wrong.id)?.due_on ?? null,
  ).toBeNull();
});

test('what someone hadn’t heard of stands, when theirs comes late', async () => {
  await send('PUT', `/items/${rego}/answers/nextFrom`, { value: 'due', ago: 0 });
  await send('PUT', `/items/${rego}/answers/orderLasts`, { value: 30, ago: 0 });
  await lasts({ on: '2026-03-10' });
  const dueOn = '2026-03-10';
  const at = (day: string) => {
    clock = new Date(`${day}T09:00:00+11:00`);
  };
  at('2026-03-12');
  await send('PUT', `/running-low/${lowId}/got-it`, { id: randomUUID(), dueOn, ago: 0 });
  at('2026-03-13');
  const next = randomUUID();
  await send('POST', `/items/${rego}/running-low`, { id: next, ago: 0 });
  await send('PUT', `/running-low/${next}/lasts`, { on: '2026-04-10', ago: 0 });
  at('2026-03-16');
  const late = { id: randomUUID(), since: '2026-02-02', orders: 0, knew: [], dueOn, ago: 86400 };
  expect((await send('POST', `/items/${rego}/got`, late, sam)).status).toBe(200);
  expect(runsOutOn((await now()) as Item)).toBe('2026-04-10');
  // The same with only the day it is next due.
  await send('POST', `/items/${rego}/supply`, { id: randomUUID(), days: 29, ago: 0 });
  expect(runsOutOn((await now()) as Item)).toBe('2026-04-14');
  at('2026-03-20');
  await send('POST', `/items/${rego}/got`, { ...late, id: randomUUID(), ago: 0 }, sam);
  expect(runsOutOn((await now()) as Item)).toBe('2026-04-14');
});

test('a day too far off to be meant is never kept', async () => {
  await send('PUT', `/items/${rego}/answers/nextFrom`, { value: 'due', ago: 0 });
  await send('PUT', `/items/${rego}/answers/orderLasts`, { value: 30, ago: 0 });
  await lasts({ on: '2026-03-10' });
  const back = { was: '2026-03-10', on: '9999-12-31', ago: 0 };
  expect((await send('DELETE', `/running-low/${lowId}/lasts`, back)).status).toBe(400);
  const far = { id: randomUUID(), since: '2026-02-02', orders: 0, dueOn: '9999-12-31', ago: 0 };
  expect((await send('POST', `/items/${rego}/got`, far)).status).toBe(200);
  clock = new Date('2026-06-02T09:00:00+10:00');
  expect(runsOutOn((await now()) as Item)).toBe('2026-04-10');
});
