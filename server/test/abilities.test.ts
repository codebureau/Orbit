import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, RouteOptions } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Item, People } from '../../shared/src/api.ts';
import type { Fix } from '../../shared/src/changes.ts';
import type { History } from '../../shared/src/history.ts';
import { buildApp } from '../src/app.ts';
import { type Db, migrate, openDb } from '../src/db.ts';
import { migrations } from '../src/migrations.ts';
import { setUp } from '../src/people.ts';

// What someone can do: use things, or also change them (ADR-0010).

let db: Db;
let app: FastifyInstance;
let clock: Date;
let alex: string;
let sam: string;
let home: string;

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
const uuid = () => crypto.randomUUID();
const call = (method: Method, path: string, cookie: string | undefined, payload?: object) =>
  app.inject({
    method,
    url: path.startsWith('/api/') ? path : `${home}${path}`,
    headers: cookie ? { cookie } : {},
    payload,
  });
const people = async (): Promise<People> => (await call('GET', '/people', alex)).json();
const idOf = async (name: string) => (await people()).people.find((p) => p.name === name)?.id ?? '';
const setChange = async (name: string, value: boolean, by = alex) =>
  call('PUT', `/people/${await idOf(name)}/can-change`, by, { value });
const items = async (cookie = alex): Promise<Item[]> =>
  (await call('GET', '/items', cookie)).json();
const item = async (name: string) => {
  const found = (await items()).find((one) => one.name === name);
  if (!found) throw new Error(`No ${name}`);
  return found;
};
async function added(name: string): Promise<string> {
  const id = uuid();
  expect((await call('POST', '/tracked', alex, { id, name, ago: 0 })).statusCode).toBe(200);
  return id;
}
async function low(itemId: string, by: string): Promise<string> {
  const id = uuid();
  const reply = await call('POST', `/items/${itemId}/running-low`, by, { id, ago: 0 });
  expect(reply.statusCode).toBe(200);
  return id;
}
async function ordered(itemId: string, by: string): Promise<string> {
  const id = uuid();
  const reply = await call('POST', `/items/${itemId}/orders`, by, { id, ago: 0 });
  expect(reply.statusCode).toBe(200);
  return id;
}
const fix = (by: string, about: string, what: Fix, id = uuid()) =>
  call('PUT', `/fixes/${id}`, by, { about, fix: what, ago: 0 });
const later = (minutes = 10) => {
  clock = new Date(clock.getTime() + minutes * 60_000);
};

async function invited(name: string, canChange?: boolean): Promise<string> {
  const { code } = (await call('POST', '/invitations', alex, { name, canChange })).json();
  const reply = await call('POST', '/api/devices', undefined, { code });
  const cookie = String(reply.headers['set-cookie']).split(';')[0] ?? '';
  await call('GET', '/api/session', cookie);
  return cookie;
}

/** Every address in a Household that isn't only for looking. */
let routes: { method: Method; url: string; use: boolean }[];

beforeEach(async () => {
  clock = new Date('2026-03-02T09:00:00Z');
  db = openDb(':memory:');
  routes = [];
  const onRoute = ({ method, url, config }: RouteOptions) => {
    if (method === 'GET' || method === 'HEAD' || !url.includes(':householdId')) return;
    routes.push({
      method: method as Method,
      url: url.replace('/api/households/:householdId', ''),
      use: config?.use === true,
    });
  };
  app = await buildApp({ db, now: () => clock, onRoute });
  const details = {
    personName: 'Alex',
    householdName: 'Sample House',
    timeZone: 'Australia/Sydney',
  };
  alex = `orbit_device=${setUp(db, details, clock)}`;
  home = `/api/households/${db.prepare('SELECT id FROM household').get()?.id}`;
  sam = await invited('Sam', false);
});
afterEach(async () => {
  await app.close();
  db.close();
});

test('an invitation says what they can do, and it can be changed', async () => {
  expect((await people()).people).toMatchObject([
    { name: 'Alex', canChange: true },
    { name: 'Sam', canChange: false },
  ]);
  const session = async () => (await call('GET', '/api/session', sam)).json();
  expect(await session()).toMatchObject({ households: [{ canChange: false }] });
  expect((await call('POST', '/tracked', sam, { id: uuid(), name: 'Tea', ago: 0 })).json()).toEqual(
    { error: 'cannot_change' },
  );
  expect((await setChange('Sam', true)).json().people[1]).toMatchObject({ canChange: true });
  expect(await session()).toMatchObject({ households: [{ canChange: true }] });
  const reply = await call('POST', '/tracked', sam, { id: uuid(), name: 'Tea', ago: 0 });
  expect(reply.statusCode).toBe(200);
  // Unless it says otherwise, someone can change things too.
  later();
  await invited('Pat');
  expect((await people()).people[2]).toMatchObject({ name: 'Pat', canChange: true });
});

test('a new code for the same Person keeps what they can do', async () => {
  await call('POST', '/invitations', alex, { name: 'Pat', canChange: false });
  const { code } = (await call('POST', '/invitations', alex, { name: 'pat' })).json();
  expect((await people()).invited).toMatchObject([{ canChange: false }]);
  // They joined, but their phone never heard.
  await call('POST', '/api/devices', undefined, { code });
  await call('POST', '/invitations', alex, { name: 'Pat' });
  expect((await people()).invited).toMatchObject([{ canChange: false }]);
});

test('only someone who can invite people says what others can do', async () => {
  expect((await setChange('Sam', true, sam)).json()).toEqual({ error: 'not_allowed' });
  expect((await people()).people[1]).toMatchObject({ canChange: false });
  // The two are separate: someone who only uses things may still look after who is here.
  await call('PUT', `/people/${await idOf('Sam')}/can-invite`, alex, { value: true });
  expect((await call('POST', '/invitations', sam, { name: 'Pat' })).statusCode).toBe(200);
  expect(
    (await call('POST', '/tracked', sam, { id: uuid(), name: 'Tea', ago: 0 })).statusCode,
  ).toBe(403);
});

test('someone who can only use things is refused everything not known to be using them', async () => {
  const used: string[] = [];
  for (const { method, url, use } of routes) {
    if (use) used.push(`${method} ${url}`);
    else {
      // A request of the wrong shape is turned away sooner, but never let in.
      const reply = await call(method, url.replace(/:\w+/g, uuid()), sam, {});
      expect([400, 403], `${method} ${url}`).toContain(reply.statusCode);
    }
  }
  // Adding to this list lets someone who can't change things do it. Its handler must allow for that.
  expect(used.sort()).toEqual([
    'DELETE /fixes/:fixId',
    'DELETE /held-up/:heldId',
    'DELETE /invitations/:invitationId',
    'DELETE /orders/:orderId',
    'DELETE /orders/:orderId/arrived',
    'DELETE /orders/:orderId/got',
    'DELETE /people/:personId',
    'DELETE /routine-done/:doneId',
    'DELETE /running-low/:lowId',
    'DELETE /running-low/:lowId/got-it',
    'DELETE /running-low/:lowId/lasts',
    'POST /invitations',
    'POST /items/:itemId/count',
    'POST /items/:itemId/got',
    'POST /items/:itemId/held-up',
    'POST /items/:itemId/orders',
    'POST /items/:itemId/running-low',
    'POST /items/:itemId/supply',
    'POST /routines/:routineId/done',
    'PUT /fixes/:fixId',
    'PUT /hears-dealt',
    'PUT /hears-given',
    'PUT /hears-others',
    'PUT /held-up/:heldId/why',
    'PUT /orders/:orderId/arrived',
    'PUT /orders/:orderId/expected',
    'PUT /orders/:orderId/facts/:what',
    'PUT /orders/:orderId/kept',
    'PUT /people/:personId/can-change',
    'PUT /people/:personId/can-invite',
    'PUT /people/:personId/sees-all',
    'PUT /running-low/:lowId/got-it',
    'PUT /running-low/:lowId/lasts',
  ]);
});

test('adding, setting up and removing are refused, and change nothing', async () => {
  const itemId = await added('Cat litter');
  const routineId = uuid();
  await call('POST', '/routines', alex, { id: routineId, name: 'Bins', ago: 0 });
  const everything = () =>
    app.inject({
      url: `${home}/items`,
      headers: { cookie: alex, 'orbit-answer': 'everything' },
    });
  const before = (await everything()).json();
  const part = { version: uuid(), name: null, every: 1, unit: 'week', startsOn: '2026-03-05' };
  const tries: [Method, string, object?][] = [
    ['POST', '/tracked', { id: uuid(), name: 'Tea', ago: 0 }],
    ['POST', '/items', { id: uuid(), name: 'Tea', lowId: uuid(), ago: 0 }],
    ['PUT', `/items/${itemId}/lead-time`, { days: 3, ago: 0 }],
    ['PUT', `/items/${itemId}/answers/note`, { value: 'Green bag', ago: 0 }],
    ['PUT', `/items/${itemId}/photo`, { id: null, was: null, ago: 0 }],
    ['PUT', `/items/${itemId}/removed`, { ago: 0 }],
    ['DELETE', `/items/${itemId}/removed`],
    ['POST', '/routines', { id: uuid(), name: 'Window clean', ago: 0 }],
    ['PUT', `/routines/${routineId}/parts/${uuid()}`, { ...part, ago: 0 }],
    ['PUT', `/routines/${routineId}/note`, { value: 'Green bin', ago: 0 }],
    ['PUT', `/routines/${routineId}/topic`, { value: 'House', ago: 0 }],
    ['PUT', `/routines/${routineId}/cut-off`, { value: '09:00', ago: 0 }],
    ['PUT', `/routines/${routineId}/once/2026-03-05`, { to: '2026-03-06', parts: null, ago: 0 }],
    ['PUT', `/routines/${routineId}/removed`, { ago: 0 }],
  ];
  for (const [method, path, sent] of tries) {
    const reply = await call(method, path, sam, sent);
    expect([reply.statusCode, reply.json()], path).toEqual([403, { error: 'cannot_change' }]);
  }
  for (const what of [{ kind: 'rename', name: 'Litter' }, { kind: 'bringBack' }] as Fix[]) {
    expect((await fix(sam, itemId, what)).statusCode).toBe(403);
  }
  expect((await everything()).json()).toEqual(before);
});

test('they can say what is running low, ordered, arrived and done, and undo it', async () => {
  const itemId = await added('Cat litter');
  const lowId = await low(itemId, sam);
  const ok = async (method: Method, path: string, sent?: object) =>
    expect((await call(method, path, sam, sent)).statusCode, `${method} ${path}`).toBe(200);
  await ok('PUT', `/running-low/${lowId}/lasts`, { days: 7, ago: 0 });
  const orderId = await ordered(itemId, sam);
  await ok('PUT', `/orders/${orderId}/expected`, { on: '2026-03-05', ago: 0 });
  await ok('PUT', `/orders/${orderId}/facts/supplier`, { value: 'Example Pets', ago: 0 });
  await ok('PUT', `/orders/${orderId}/arrived`, { daysAgo: 0, ago: 0 });
  expect(await item('Cat litter')).toMatchObject({ low: null, order: null });
  await ok('DELETE', `/orders/${orderId}/arrived`, { ago: 0 });
  await ok('DELETE', `/orders/${orderId}`, { everyone: false, ago: 0 });
  expect(await item('Cat litter')).toMatchObject({ low: { id: lowId }, order: null });
  await ok('PUT', `/orders/${orderId}/kept`, { ago: 0 });
  await ok('DELETE', `/orders/${orderId}`, { everyone: true, ago: 0 });
  await ok('PUT', `/running-low/${lowId}/got-it`, { ago: 0 });
  await ok('DELETE', `/running-low/${lowId}/got-it`, { ago: 0 });
  await ok('DELETE', `/running-low/${lowId}`);
  expect(await item('Cat litter')).toMatchObject({ low: null, order: null });
  await ok('POST', `/items/${itemId}/supply`, { id: uuid(), days: 14, ago: 0 });
  await ok('POST', `/items/${itemId}/count`, { id: uuid(), halves: 6, ago: 0 });

  const [routineId, doneId] = [uuid(), uuid()];
  await call('POST', '/routines', alex, { id: routineId, name: 'Bins', ago: 0 });
  await ok('POST', `/routines/${routineId}/done`, { id: doneId, on: '2026-03-02', ago: 0 });
  await ok('DELETE', `/routine-done/${doneId}`, { ago: 0 });
});

test('they can’t take back what someone else said', async () => {
  const itemId = await added('Cat litter');
  const lowId = await low(itemId, alex);
  const orderId = await ordered(itemId, alex);
  for (const everyone of [true, false]) {
    const reply = await call('DELETE', `/orders/${orderId}`, sam, { everyone, ago: 0 });
    expect(reply.statusCode).toBe(403);
  }
  expect((await call('DELETE', `/running-low/${lowId}`, sam)).statusCode).toBe(403);
  expect(await item('Cat litter')).toMatchObject({ low: { id: lowId }, order: { id: orderId } });
  // Someone who can change things can.
  await setChange('Sam', true);
  await call('DELETE', `/orders/${orderId}`, sam, { everyone: true, ago: 0 });
  await call('DELETE', `/running-low/${lowId}`, sam);
  expect(await item('Cat litter')).toMatchObject({ low: null, order: null });
});

test('a Got it of theirs can’t be used to take back an order or an arrival', async () => {
  const itemId = await added('Tea');
  await low(itemId, alex);
  const theirs = await ordered(itemId, alex);
  const got = (orderId: string) => call('DELETE', `/orders/${orderId}/got`, sam, { ago: 0 });
  const arrived = (orderId: string, by: string) =>
    call('PUT', `/orders/${orderId}/arrived`, by, { daysAgo: 0, ago: 0 });
  const record = (orderId: string) =>
    db.prepare('SELECT * FROM item_order WHERE id = ?').get(orderId);
  await arrived(theirs, sam);
  const before = record(theirs);
  expect((await got(theirs)).statusCode).toBe(403);
  expect(record(theirs)).toEqual(before);

  later();
  const mine = await ordered(itemId, sam);
  await arrived(mine, alex);
  expect((await got(mine)).json()).toEqual({ error: 'added_since' });
  expect(record(mine)).toMatchObject({ undone_at: null, given_up: 0 });

  later();
  const own = uuid();
  const sent = { id: own, since: '2026-03-01', orders: 9, ago: 0 };
  await call('POST', `/items/${itemId}/got`, sam, { ...sent, knew: [theirs, mine] });
  expect((await got(own)).statusCode).toBe(200);
  expect(record(own)?.undone_at).not.toBeNull();
  // Sent again because the answer was lost.
  expect((await got(own)).statusCode).toBe(200);
});

test('what someone else has added to is not taken back with it', async () => {
  const itemId = await added('Tea');
  const undoLow = (lowId: string) => call('DELETE', `/running-low/${lowId}`, sam);
  const undoOrder = (orderId: string) =>
    call('DELETE', `/orders/${orderId}`, sam, { everyone: false, ago: 0 });
  const since = [400, { error: 'added_since' }];
  const said = async (reply: ReturnType<typeof undoLow>) => {
    const { statusCode, json } = await reply;
    return [statusCode, json()];
  };
  const lowId = await low(itemId, sam);
  await call('PUT', `/running-low/${lowId}/lasts`, alex, { days: 7, ago: 0 });
  expect(await said(undoLow(lowId))).toEqual(since);
  const expected = await ordered(itemId, sam);
  await call('PUT', `/orders/${expected}/expected`, alex, { on: '2026-03-05', ago: 0 });
  expect(await said(undoOrder(expected))).toEqual(since);
  expect((await fix(sam, expected, { kind: 'notSo', what: 'order' })).statusCode).toBe(403);
  await call('PUT', `/orders/${expected}/arrived`, alex, { daysAgo: 0, ago: 0 });

  later();
  const priced = await ordered(itemId, sam);
  await call('PUT', `/orders/${priced}/facts/price`, alex, { value: 4, ago: 0 });
  expect(await said(undoOrder(priced))).toEqual(since);
  // Once that is taken back too, only theirs is left.
  await call('PUT', `/orders/${priced}/facts/price`, alex, { value: null, ago: 0 });
  expect((await undoOrder(priced)).statusCode).toBe(200);
});

test('whoever undoes a report, someone else’s Got it stands', async () => {
  const itemId = await added('Tea');
  for (const able of [false, true]) {
    await setChange('Sam', able);
    const lowId = await low(itemId, sam);
    await call('PUT', `/running-low/${lowId}/got-it`, alex, { ago: 0 });
    const reply = await call('DELETE', `/running-low/${lowId}`, sam);
    expect(reply.json()).toEqual({ error: 'added_since' });
    const row = db.prepare('SELECT undone_at, got_at FROM running_low WHERE id = ?').get(lowId);
    expect(row).toMatchObject({ undone_at: null, got_at: expect.any(String) });
    later();
  }
});

test('undoing the report that added something leaves it, once they can’t change things', async () => {
  await setChange('Sam', true);
  const [id, lowId] = [uuid(), uuid()];
  const add = (sent: object) => call('POST', '/items', sam, { name: 'Tea', ago: 0, ...sent });
  await add({ id, lowId });
  await setChange('Sam', false);
  for (const _ of ['once', 'again']) {
    expect((await call('DELETE', `/running-low/${lowId}`, sam)).statusCode).toBe(200);
    expect(await item('Tea')).toMatchObject({ id, low: null });
  }
});

test('their “not done” says nothing of a Done someone else sends late', async () => {
  const routineId = uuid();
  await call('POST', '/routines', alex, { id: routineId, name: 'Bins', ago: 0 });
  const on = '2026-03-02';
  const did = (by: string, ago: number) =>
    call('POST', `/routines/${routineId}/done`, by, { id: uuid(), on, ago });
  const standing = () =>
    db
      .prepare(
        `SELECT person.name FROM routine_done JOIN person ON person.id = done_by
         WHERE undone_at IS NULL`,
      )
      .all()
      .map(({ name }) => name);
  await did(sam, 0);
  await fix(sam, routineId, { kind: 'notDone', on });
  await did(alex, 600);
  // Their own late one is still the one they took back.
  await did(sam, 600);
  expect(standing()).toEqual(['Alex']);
  // Someone who can change things does speak for everyone.
  later();
  await fix(alex, routineId, { kind: 'notDone', on });
  await did(sam, 300);
  expect(standing()).toEqual([]);
});

test('having said the same as someone else, they take back only their own', async () => {
  const itemId = await added('Cat litter');
  const theirs = await low(itemId, alex);
  const order = await ordered(itemId, alex);
  const [mine, also] = [await low(itemId, sam), await ordered(itemId, sam)];
  // Even asking for it to go for everyone.
  const reply = await call('DELETE', `/orders/${also}`, sam, { everyone: true, ago: 0 });
  expect(reply.statusCode).toBe(200);
  expect((await call('DELETE', `/running-low/${mine}`, sam)).statusCode).toBe(200);
  expect(await item('Cat litter')).toMatchObject({ low: { id: theirs }, order: { id: order } });
});

test('they can put right what they recorded, and nothing else', async () => {
  const itemId = await added('Cat litter');
  const [never, moved] = [
    { kind: 'notSo', what: 'low' },
    { kind: 'dates', orderedOn: '2026-03-01' },
  ] as const satisfies Fix[];
  const theirs = await low(itemId, alex);
  expect((await fix(sam, theirs, never)).json()).toEqual({ error: 'cannot_change' });
  const order = await ordered(itemId, alex);
  expect((await fix(sam, order, moved)).statusCode).toBe(403);
  // Alex ordered it, but Sam said when it came.
  await call('PUT', `/orders/${order}/arrived`, sam, { daysAgo: 0, ago: 0 });
  expect((await fix(sam, order, moved)).statusCode).toBe(403);
  expect((await fix(sam, order, { kind: 'notSo', what: 'order' })).statusCode).toBe(403);
  expect((await fix(sam, order, { ...moved, arrivedOn: '2026-03-02' })).statusCode).toBe(403);
  expect((await fix(sam, order, { kind: 'dates', arrivedOn: null })).statusCode).toBe(200);

  later();
  const mine = await low(itemId, sam);
  const own = await ordered(itemId, sam);
  const id = uuid();
  expect((await fix(sam, own, moved, id)).statusCode).toBe(200);
  expect((await item('Cat litter')).order?.orderedOn).toBe('2026-03-01');
  expect((await call('DELETE', `/fixes/${id}`, sam, { ago: 0 })).statusCode).toBe(200);
  expect((await item('Cat litter')).order?.orderedOn).toBe('2026-03-02');
  expect((await fix(sam, mine, never)).statusCode).toBe(200);
  expect((await fix(sam, own, { kind: 'notSo', what: 'order' })).statusCode).toBe(200);
  expect(await item('Cat litter')).toMatchObject({ low: null, order: null });

  // Not once Alex has added to it.
  later();
  const again = await ordered(itemId, sam);
  await call('PUT', `/orders/${again}/arrived`, alex, { daysAgo: 0, ago: 0 });
  expect((await fix(sam, again, { kind: 'notSo', what: 'order' })).statusCode).toBe(403);
});

test('a day two People did is not one of theirs to take back', async () => {
  const routineId = uuid();
  await call('POST', '/routines', alex, { id: routineId, name: 'Bins', ago: 0 });
  const did = (by: string) =>
    call('POST', `/routines/${routineId}/done`, by, { id: uuid(), on: '2026-03-02', ago: 0 });
  const yours = async () =>
    (await call('GET', '/history', sam))
      .json()
      .happened.map((one: { yours: string[] }) => one.yours);
  await did(sam);
  expect(await yours()).toEqual([['it']]);
  await did(alex);
  expect(await yours()).toEqual([[]]);
  const never: Fix = { kind: 'notDone', on: '2026-03-02' };
  expect((await fix(sam, routineId, never)).statusCode).toBe(403);
  await fix(alex, routineId, never);
  later();
  await did(sam);
  expect((await fix(sam, routineId, never)).statusCode).toBe(200);
});

test('a rename they made while they could stays once they can’t', async () => {
  const itemId = await added('Cat litter');
  await setChange('Sam', true);
  const id = uuid();
  await fix(sam, itemId, { kind: 'rename', name: 'Litter' }, id);
  await setChange('Sam', false);
  expect((await call('DELETE', `/fixes/${id}`, sam, { ago: 0 })).statusCode).toBe(403);
  expect(await item('Litter')).toMatchObject({ id: itemId });
});

test('what has happened says which of it is theirs', async () => {
  const itemId = await added('Cat litter');
  const history = async (by: string): Promise<History> =>
    (await call('GET', '/history', by)).json();
  const yours = async (by: string) =>
    Object.fromEntries((await history(by)).happened.map((one) => [one.kind, one.yours]));
  await low(itemId, alex);
  const orderId = await ordered(itemId, sam);
  await call('POST', `/items/${itemId}/supply`, sam, { id: uuid(), days: 14, ago: 0 });
  expect(await yours(sam)).toEqual({ low: [], order: ['it', 'ordered'], left: ['it'] });
  expect(await yours(alex)).toEqual({ low: ['it'], order: [], left: [] });
  await call('PUT', `/orders/${orderId}/arrived`, alex, { daysAgo: 0, ago: 0 });
  expect(await yours(sam)).toMatchObject({ order: ['ordered'] });
  expect(await yours(alex)).toMatchObject({ order: ['arrived'] });
});

test('everyone who was here before can still change things', () => {
  const old = new DatabaseSync(':memory:');
  migrate(old, migrations.slice(0, 23));
  old.exec(`INSERT INTO person (id, name, created_at) VALUES ('p', 'Alex', '2026-03-02');
    INSERT INTO household VALUES ('h', 'Sample House', 'UTC', '2026-03-02');
    INSERT INTO household_person (household_id, person_id) VALUES ('h', 'p');`);
  migrate(old);
  expect(old.prepare('SELECT can_change FROM household_person').get()).toEqual({ can_change: 1 });
  old.close();
});
