import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import { applyTo, type Change } from '../../shared/src/changes.ts';
import { addDays, todayIn } from '../../shared/src/dates.ts';
import { type History, historyWords } from '../../shared/src/history.ts';
import type { Bought } from '../../shared/src/lookingBack.ts';
import { suggest } from '../../shared/src/suggest.ts';
import { attention } from '../../shared/src/supply.ts';
import { buildApp } from '../src/app.ts';
import { type Db, migrate, openDb } from '../src/db.ts';
import { migrations } from '../src/migrations.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';
import { ranOutOf } from '../src/ranOut.ts';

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
  cookie = alex,
) {
  const made = { ...change, id: randomUUID(), at: clock.getTime() } as Change;
  phone = applyTo({ items: phone, routines: [] }, made, zone).items;
  const [method, to, body] = path;
  const items: Item[] = await send(method, to, { ago: 0, ...body }, cookie);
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

const lasts = (count: number, on?: string) =>
  act({ kind: 'lasts', itemId: tea, lowId: low, days: count, ...(on && { on }) }, [
    'PUT',
    `/running-low/${low}/lasts`,
    on ? { on } : { days: count },
  ]);
const hasnt = (about: string, supply: Item['supply'], cookie = alex) => {
  const [fixId, fix] = [randomUUID(), { kind: 'notSo', what: 'ranOut' } as const];
  const back = { supply, ranOut: undefined };
  return {
    fixId,
    done: () =>
      act(
        { kind: 'fix', fixId, about, fix, back },
        ['PUT', `/fixes/${fixId}`, { about, fix }],
        cookie,
      ),
  };
};

test('one that came at a time nobody is sure of is what there is now, not what ran out', async () => {
  await send('PUT', `/items/${tea}/answers/orderLasts`, { value: 30, ago: 0 });
  phone = await send('GET', '/items');
  const id = randomUUID();
  await order(id);
  days(4);
  await runOut();
  days(1);
  // It was expected before there was none.
  const came = await arrives(id, null);
  expect(came.supply).toMatchObject({ on: '2026-03-06', orders: 1 });
  expect(attention(came, today())).toBeUndefined();
});

test('some being left stays said, whatever day it is then needed by', async () => {
  await report();
  days(1);
  await runOut();
  days(1);
  await lasts(14);
  days(1);
  expect((await lasts(11, addDays(today(), 8))).ranOut).toBeUndefined();
  // Out again, it is from then.
  days(3);
  await runOut();
  days(1);
  expect((await lasts(15, addDays(today(), 8))).ranOut?.on).toBe('2026-03-08');
});

test('a day it is needed by isn’t how much is left once there is none', async () => {
  await runOut();
  await report();
  await lasts(14, addDays(today(), 14));
  const id = randomUUID();
  await order(id);
  days(2);
  expect((await arrives(id)).supply?.left).toBe(0);
});

test('running out while it was held up is no reason to be told sooner, however late it was ordered', async () => {
  const round = async (held: boolean) => {
    await runOut();
    const until = addDays(today(), 2);
    if (held) {
      const heldId = randomUUID();
      await act({ kind: 'heldUp', itemId: tea, heldId, until, by: { id: 'x', name: 'Alex' } }, [
        'POST',
        `/items/${tea}/held-up`,
        { id: heldId, until },
      ]);
    }
    days(10);
    const id = randomUUID();
    await order(id);
    days(2);
    return arrives(id);
  };
  await round(true);
  await round(true);
  expect((await round(true)).past?.map(({ heldUp }) => heldUp)).toEqual([true, true, true]);
  expect(suggest(phone[0] as Item)).toBeUndefined();
  await round(false);
  expect(suggest(await round(false))).toMatchObject({ kind: 'soon', because: 'ranOut' });
});

test('anyone who can use it can say that it hasn’t, whoever said so, and undo that', async () => {
  const [mine, theirs] = [randomUUID(), randomUUID()];
  const gone = await runOut(mine);
  days(1);
  phone = await send('POST', `/items/${tea}/supply`, { id: theirs, days: 0, ago: 0 });
  const { fixId, done } = hasnt(mine, null, sam);
  expect((await done()).ranOut).toBeUndefined();
  days(0);
  const back = { itemId: tea, supply: gone.supply, ranOut: gone.ranOut };
  const undone = await act(
    { kind: 'undoFix', fixId, about: mine, back },
    ['DELETE', `/fixes/${fixId}`],
    sam,
  );
  expect(undone.ranOut).toEqual({ id: mine, on: '2026-03-02' });
  // What someone else recorded is still not theirs to say never happened.
  const fix = { kind: 'notSo', what: 'left' };
  const url = `/api/households/${home}/fixes/${randomUUID()}`;
  const payload = { about: mine, fix, ago: 0 };
  const reply = await app.inject({ method: 'PUT', url, payload, headers: { cookie: sam } });
  expect(reply.statusCode).toBe(403);
});

test('said again after that, but heard before it, it stands', async () => {
  const [mine, theirs] = [randomUUID(), randomUUID()];
  await runOut(mine);
  days(2);
  await send('POST', `/items/${tea}/supply`, { id: theirs, days: 0, ago: 0 }, sam);
  const fix = { kind: 'notSo', what: 'ranOut' };
  const [item] = await send('PUT', `/fixes/${randomUUID()}`, { about: mine, fix, ago: 86_400 });
  expect(item.ranOut.id).toBe(theirs);
});

test('on a slow connection, the one said last is the one that counts', async () => {
  await report();
  await send('POST', `/items/${tea}/supply`, { id: randomUUID(), days: 0, ago: 0 });
  // It took eight seconds to be heard, so what was said after it looks earlier.
  let [item] = await send('PUT', `/running-low/${low}/lasts`, { days: 14, ago: 6 });
  expect(item.ranOut).toBeUndefined();
  [item] = await send('POST', `/items/${tea}/supply`, { id: randomUUID(), days: 0, ago: 6 });
  expect(item.ranOut).toBeDefined();
});

test('a report put right as not got after all doesn’t end it', async () => {
  await report();
  days(1);
  await runOut();
  const got = randomUUID();
  days(1);
  await act({ kind: 'gotIt', itemId: tea, lowId: low, orderId: got }, [
    'PUT',
    `/running-low/${low}/got-it`,
    { id: got },
  ]);
  days(1);
  const check = randomUUID();
  await send('POST', `/items/${tea}/supply`, { id: check, days: 0, ago: 0 });
  const fix = { kind: 'notSo', what: 'order' };
  const [item] = await send('PUT', `/fixes/${randomUUID()}`, { about: got, fix, ago: 0 });
  expect(item.ranOut.on).toBe('2026-03-03');
});

test('what was said before this still tells whether there was any left', () => {
  const old = new DatabaseSync(':memory:');
  migrate(old, migrations.slice(0, 33));
  old.exec(`INSERT INTO person (id, name, created_at) VALUES ('p', 'Alex', '2026-01-01');
    INSERT INTO household VALUES ('h', 'Sample House', '${zone}', '2026-01-01');`);
  for (const [item, neededOn] of [
    ['some', null],
    ['none', '2026-01-20'],
  ] as const) {
    old
      .prepare(
        "INSERT INTO item (id, household_id, name, created_at, created_by) VALUES (?1, 'h', ?1, '2026-01-01', 'p')",
      )
      .run(item);
    old
      .prepare(
        `INSERT INTO running_low (id, item_id, noticed_on, lasts_days, lasts_set_by, reported_at, reported_by,
           added_item, lasts_set_at, needed_on)
         VALUES (?1, ?1, '2026-01-09', 7, 'p', '2026-01-09T01:00:00.000Z', 'p', 0, '2026-01-11T01:00:00.000Z', ?2)`,
      )
      .run(item, neededOn);
    old
      .prepare(
        `INSERT INTO supply_check (id, item_id, days, said_on, said_at, said_by)
         VALUES (?1, ?1, 0, '2026-01-10', '2026-01-10T01:00:00.000Z', 'p')`,
      )
      .run(item);
  }
  migrate(old);
  const ranOut = ranOutOf(old, 'h');
  expect(ranOut.before('some')).toBeUndefined();
  expect(ranOut.before('none')?.on).toBe('2026-01-10');
  old.close();
});

test('only that there is none now can be taken back by anyone, not what else was said', async () => {
  const refused = async (about: string) => {
    const url = `/api/households/${home}/fixes/${randomUUID()}`;
    const payload = { about, fix: { kind: 'notSo', what: 'ranOut' }, ago: 0 };
    const reply = await app.inject({ method: 'PUT', url, payload, headers: { cookie: sam } });
    return reply.statusCode;
  };
  const [some, count, old] = [randomUUID(), randomUUID(), randomUUID()];
  await send('POST', `/items/${tea}/supply`, { id: some, days: 15, ago: 0 });
  expect(await refused(some)).toBe(403);
  await send('POST', `/items/${tea}/count`, { id: count, halves: 4, ago: 0 });
  expect(await refused(count)).toBe(403);
  await send('POST', `/items/${tea}/supply`, { id: old, days: 0, ago: 0 });
  days(1);
  await send('POST', `/items/${tea}/got`, {
    id: randomUUID(),
    since: today(),
    orders: 0,
    knew: [],
    ago: 0,
  });
  // It was so then.
  expect(await refused(old)).toBe(403);
});

test('how long it will last, heard twice, doesn’t undo what someone else has said since', async () => {
  await report();
  days(1);
  const say = (seconds: number) =>
    send('PUT', `/running-low/${low}/lasts`, { days: 14, ago: seconds });
  await say(0);
  clock = new Date(clock.getTime() + 5000);
  await send('POST', `/items/${tea}/supply`, { id: randomUUID(), days: 0, ago: 0 }, sam);
  clock = new Date(clock.getTime() + 7000);
  expect((await say(12))[0].ranOut).toBeDefined();
  // Their own, in between, makes it something new.
  await send('POST', `/items/${tea}/supply`, { id: randomUUID(), days: 0, ago: 0 });
  expect((await say(0))[0].ranOut).toBeUndefined();
});

test('some being left, heard after a newer day it is needed by, still ends it', async () => {
  await report();
  days(1);
  await runOut();
  days(2);
  const on = addDays(today(), 15);
  await send('PUT', `/running-low/${low}/lasts`, { on, ago: 0 }, sam);
  days(1);
  const [item] = await send('PUT', `/running-low/${low}/lasts`, { days: 14, ago: 2 * 86_400 });
  expect(item.ranOut).toBeUndefined();
  expect(item.low.neededOn).toBe(on);
});
