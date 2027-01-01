import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as join_ } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything } from '../../shared/src/api.ts';
import { leftNow } from '../../shared/src/counting.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { forgetLeavers } from '../src/leavers.ts';
import { setUp } from '../src/people.ts';
import { planReminders } from '../src/reminders.ts';

// What someone who leaves had marked Just me: shared, kept in case they come back, or deleted (ADR-0010).

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
let db: Db;
let app: FastifyInstance;
let clock: Date;
let alex: string;
let sam: string;
let home: string;

const uuid = () => crypto.randomUUID();
const call = (method: Method, path: string, cookie: string | undefined, payload?: object) =>
  app.inject({
    method,
    url: path.startsWith('/api/') ? path : `${home}${path}`,
    headers: { 'orbit-answer': 'everything', ...(cookie && { cookie }) },
    payload,
  });
const ok = async (...given: Parameters<typeof call>) => {
  const reply = await call(...given);
  expect(reply.statusCode, `${given[0]} ${given[1]} ${reply.body}`).toBe(200);
  return reply.json();
};
const everything = async (by = alex): Promise<Everything> => ok('GET', '/items', by);
const names = ({ items, routines }: Everything) =>
  [...items, ...routines].map(({ name }) => name).sort();
const days = (count: number) => {
  clock = new Date(clock.getTime() + count * 86_400_000);
};
async function track(name: string, by: string, more: object = {}): Promise<string> {
  const id = uuid();
  await ok('POST', '/tracked', by, { id, name, ago: 0, ...more });
  return id;
}
/** Joins on a new browser, or on one that still has what it was given before. */
async function join(name: string, before?: string): Promise<string> {
  const { code } = await ok('POST', '/invitations', alex, { name });
  const reply = await call('POST', '/api/devices', before, { code });
  expect(reply.statusCode).toBe(204);
  const cookie = String(reply.headers['set-cookie']).split(';')[0] ?? '';
  await everything(cookie); // Orbit has been opened there.
  return cookie;
}
const idOf = async (cookie: string) =>
  (await call('GET', '/api/session', cookie)).json().person?.id as string;
const leave = async (cookie: string, share?: string[]) =>
  call('DELETE', `/people/${await idOf(cookie)}`, cookie, share && { share });
const remove = async (cookie: string) => ok('DELETE', `/people/${await idOf(cookie)}`, alex);

beforeEach(async () => {
  clock = new Date('2026-03-02T07:00:00+11:00');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const details = {
    personName: 'Alex',
    householdName: 'Sample House',
    timeZone: 'Australia/Sydney',
  };
  alex = `orbit_device=${setUp(db, details, clock)}`;
  home = `/api/households/${db.prepare('SELECT id FROM household').get()?.id}`;
  sam = await join('Sam');
});
afterEach(async () => {
  await app.close();
  db.close();
});

test('someone who leaves can share some of what only they saw, with what goes with it', async () => {
  const oil = await track('Lantern oil', sam, { justMe: true });
  await ok('PUT', `/items/${oil}/answers/kind`, sam, { value: 'buy', ago: 0 });
  const filling = uuid();
  await ok('POST', '/routines', sam, {
    id: filling,
    name: 'Lantern filling',
    justMe: true,
    ago: 0,
  });
  await ok('PUT', `/routines/${filling}/portions/${uuid()}`, sam, {
    version: uuid(),
    name: null,
    itemId: oil,
    halves: 2,
    ago: 0,
  });
  await track('Ribbon', sam, { justMe: true });
  expect((await leave(sam, [oil])).statusCode).toBe(204);
  expect(names(await everything())).toEqual(['Lantern filling', 'Lantern oil']);
});

test('someone who can only use things can share theirs too', async () => {
  const ribbon = await track('Ribbon', sam, { justMe: true });
  await ok('PUT', `/people/${await idOf(sam)}/can-change`, alex, { value: false });
  expect((await leave(sam, [ribbon])).statusCode).toBe(204);
  expect(names(await everything())).toEqual(['Ribbon']);
});

test('if any can’t be shared, none is, and they are still here', async () => {
  const [ribbon, foil] = [
    await track('Ribbon', sam, { justMe: true }),
    await track('Foil', sam, { justMe: true }),
  ];
  await track('Foil', alex);
  const reply = await leave(sam, [ribbon, foil]);
  expect([reply.statusCode, reply.json()]).toEqual([400, { error: 'name_used', name: 'Foil' }]);
  expect(names(await everything())).toEqual(['Foil']);
  expect(names(await everything(sam))).toEqual(['Foil', 'Foil', 'Ribbon']);
  expect((await leave(sam, [uuid()])).statusCode).toBe(404);
  expect(names(await everything(sam))).toHaveLength(3);
});

test('nobody can share what is someone else’s by removing them, and they are told nothing', async () => {
  const ribbon = await track('Ribbon', sam, { justMe: true });
  const samId = await idOf(sam);
  const reply = await call('DELETE', `/people/${samId}`, alex, { share: [ribbon] });
  expect([reply.statusCode, reply.json()]).toEqual([404, { error: 'not_found' }]);
  expect(JSON.stringify(await remove(sam))).not.toContain('Ribbon');
  expect(names(await everything())).toEqual([]);
});

test('someone who comes back on a device they had is who they were', async () => {
  const samId = await idOf(sam);
  await track('Ribbon', sam, { justMe: true });
  await remove(sam);
  expect((await call('GET', '/items', sam)).statusCode).toBe(401);
  days(29);
  forgetLeavers(db, clock);
  const back = await join('sam', sam);
  expect(await idOf(back)).toBe(samId);
  expect(names(await everything(back))).toEqual(['Ribbon']);
  expect(names(await everything())).toEqual([]);
  // Being back, nothing of theirs is waiting to be deleted.
  days(40);
  forgetLeavers(db, clock);
  expect(names(await everything(back))).toEqual(['Ribbon']);
});

test('nobody else can come back as them', async () => {
  const samId = await idOf(sam);
  await track('Ribbon', sam, { justMe: true });
  await remove(sam);
  // Alex uses Sam's name on another browser, and then on Alex's own.
  for (const before of [undefined, alex]) {
    const other = await join('Sam', before);
    expect(await idOf(other)).not.toBe(samId);
    expect(names(await everything(other))).toEqual([]);
    await remove(other);
  }
  // Someone else is given the browser Sam had.
  const robin = await join('Robin', sam);
  expect(await idOf(robin)).not.toBe(samId);
  expect(names(await everything(robin))).toEqual([]);
});

test('a device they had signed out before they left is not enough', async () => {
  const samId = await idOf(sam);
  await track('Ribbon', sam, { justMe: true });
  const code = (await call('POST', '/api/device-codes', sam, {})).json().code;
  const reply = await call('POST', '/api/devices', undefined, { code });
  const lost = String(reply.headers['set-cookie']).split(';')[0] ?? '';
  const known = (await call('GET', '/api/devices', sam)).json() as {
    id: string;
    current: boolean;
  }[];
  await call('DELETE', `/api/devices/${known.find(({ current }) => !current)?.id}`, sam);
  await remove(sam);
  expect(await idOf(await join('Sam', lost))).not.toBe(samId);
});

test('whoever sent an invitation can’t use it again to be who it brought back', async () => {
  const samId = await idOf(sam);
  await track('Ribbon', sam, { justMe: true });
  await remove(sam);
  const { code } = await ok('POST', '/invitations', alex, { name: 'Sam' });
  const use = (before?: string) => call('POST', '/api/devices', before, { code });
  const cookieOf = (reply: Awaited<ReturnType<typeof use>>) =>
    String(reply.headers['set-cookie']).split(';')[0] ?? '';
  // Sam's answer was lost, so nothing has been opened there.
  const first = cookieOf(await use(sam));
  for (const other of [undefined, alex]) expect((await use(other)).statusCode).toBe(403);
  // Sam can try again.
  const second = cookieOf(await use(sam));
  expect((await call('GET', '/items', first)).statusCode).toBe(401);
  expect(await idOf(second)).toBe(samId);
  expect(names(await everything(second))).toEqual(['Ribbon']);
  expect((await use(sam)).statusCode).toBe(403);
});

test('a lost answer at the end of the 30 days starts them again', async () => {
  const samId = await idOf(sam);
  await track('Ribbon', sam, { justMe: true });
  await remove(sam);
  days(29.5);
  const { code } = await ok('POST', '/invitations', alex, { name: 'Sam' });
  expect((await call('POST', '/api/devices', sam, { code })).statusCode).toBe(204);
  days(0.75);
  forgetLeavers(db, clock);
  // The same code still works there, and so does a new one.
  expect((await call('POST', '/api/devices', sam, { code })).statusCode).toBe(204);
  const again = await ok('POST', '/invitations', alex, { name: 'Sam' });
  forgetLeavers(db, clock);
  const reply = await call('POST', '/api/devices', sam, { code: again.code });
  const back = String(reply.headers['set-cookie']).split(';')[0] ?? '';
  expect(await idOf(back)).toBe(samId);
  expect(names(await everything(back))).toEqual(['Ribbon']);
});

test('once they are back, only the devices they have then can bring them back again', async () => {
  const samId = await idOf(sam);
  await track('Ribbon', sam, { justMe: true });
  const { code } = (await call('POST', '/api/device-codes', sam, {})).json();
  const reply = await call('POST', '/api/devices', undefined, { code });
  const tablet = String(reply.headers['set-cookie']).split(';')[0] ?? '';
  expect(await idOf(tablet)).toBe(samId);
  await remove(sam);
  const phone = await join('Sam', sam);
  expect(await idOf(phone)).toBe(samId);
  days(5);
  await remove(phone);
  const other = await join('Sam', tablet);
  expect(await idOf(other)).not.toBe(samId);
  await remove(other);
  expect(await idOf(await join('Sam', phone))).toBe(samId);
});

test('a device they sign out after leaving, being somewhere else too, can’t bring them back', async () => {
  const samId = await idOf(sam);
  db.exec("INSERT INTO household VALUES ('other', 'Shed', 'UTC', '2026-03-02')");
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES ('other', ?)").run(
    samId,
  );
  const { code } = (await call('POST', '/api/device-codes', sam, {})).json();
  const reply = await call('POST', '/api/devices', undefined, { code });
  const lost = String(reply.headers['set-cookie']).split(';')[0] ?? '';
  await call('GET', '/api/session', lost);
  await remove(sam);
  const known = (await call('GET', '/api/devices', sam)).json() as {
    id: string;
    current: boolean;
  }[];
  await call('DELETE', `/api/devices/${known.find(({ current }) => !current)?.id}`, sam);
  expect(await idOf(await join('Sam', lost))).not.toBe(samId);
});

test('someone who left two places can come back to both on the same device', async () => {
  const samId = await idOf(sam);
  db.exec("INSERT INTO household VALUES ('other', 'Shed', 'UTC', '2026-03-02')");
  const [alexId, ribbon] = [await idOf(alex), await track('Ribbon', sam, { justMe: true })];
  const join2 = db.prepare(
    "INSERT INTO household_person (household_id, person_id, can_invite) VALUES ('other', ?, ?)",
  );
  join2.run(samId, 0);
  join2.run(alexId, 1);
  const shed = '/api/households/other';
  await ok('POST', `${shed}/tracked`, sam, { id: uuid(), name: 'Twine', ago: 0, justMe: true });
  await remove(sam);
  await ok('DELETE', `${shed}/people/${samId}`, alex);
  days(10);

  const first = await join('Sam', sam);
  expect(await idOf(first)).toBe(samId);
  // Signing in again there, with a code from the same device, changes nothing about that.
  const own = (await call('POST', '/api/device-codes', first, {})).json().code;
  const signedIn = await call('POST', '/api/devices', first, { code: own });
  const second = String(signedIn.headers['set-cookie']).split(';')[0] ?? '';
  await everything(second);

  const { code } = await ok('POST', `${shed}/invitations`, alex, { name: 'Sam' });
  const reply = await call('POST', '/api/devices', second, { code });
  const both = String(reply.headers['set-cookie']).split(';')[0] ?? '';
  expect(await idOf(both)).toBe(samId);
  expect(names(await ok('GET', `${shed}/items`, both))).toEqual(['Twine']);
  expect((await everything(both)).items.map(({ id }) => id)).toEqual([ribbon]);
});

test('being given something new to sign in with doesn’t start the 30 days again', async () => {
  const samId = await idOf(sam);
  db.exec("INSERT INTO household VALUES ('other', 'Shed', 'UTC', '2026-03-02')");
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES ('other', ?)").run(
    samId,
  );
  await track('Ribbon', sam, { justMe: true });
  await remove(sam);
  days(20);
  const { code } = (await call('POST', '/api/device-codes', sam, {})).json();
  await call('POST', '/api/devices', sam, { code });
  days(10);
  forgetLeavers(db, clock);
  expect(db.prepare('SELECT * FROM leaver_device').all()).toEqual([]);
  expect(db.prepare('SELECT name FROM item').all()).toEqual([]);
});

test('how much is left of what everyone sees stays the same when what used it is deleted', async () => {
  const tea = await track('Tea', alex);
  await ok('PUT', `/items/${tea}/answers/kind`, alex, { value: 'buy', ago: 0 });
  const [filling, portion] = [uuid(), uuid()];
  await ok('POST', '/routines', sam, { id: filling, name: 'Lantern filling', ago: 0 });
  await ok('PUT', `/routines/${filling}/parts/${uuid()}`, sam, {
    version: uuid(),
    name: 'Lantern glass',
    every: 1,
    unit: 'day',
    startsOn: '2026-03-02',
    ago: 0,
  });
  await ok('PUT', `/routines/${filling}/portions/${portion}`, sam, {
    version: uuid(),
    name: 'Lantern oil',
    itemId: tea,
    halves: 2,
    ago: 0,
  });
  await ok('PUT', `/routines/${filling}/note`, sam, { value: 'Lantern on the porch', ago: 0 });
  await ok('PUT', `/routines/${filling}/emoji`, sam, { value: '🏮', ago: 0 });
  await ok('POST', `/items/${tea}/count`, alex, { id: uuid(), halves: 20, ago: 0 });
  for (const on of ['2026-03-03', '2026-03-04']) {
    days(1);
    await ok('POST', `/routines/${filling}/done`, sam, { id: uuid(), on, ago: 0 });
  }
  days(1);
  await ok('DELETE', `/routines/${filling}/portions/${portion}`, sam, { ago: 0 });
  await ok('PUT', `/routines/${filling}/just-me`, sam, { value: true, ago: 0 });
  await ok('PUT', `/routines/${filling}/assigned/2026-03-06`, sam, {
    value: await idOf(sam),
    ago: 0,
  });
  await remove(sam);
  days(29);
  const left = async () => {
    const [item] = (await everything()).items;
    return item?.supply?.count && leftNow(item.supply.count, item.uses ?? [], '2026-04-10');
  };
  expect(await left()).toBe(14);
  days(1);
  forgetLeavers(db, clock);
  expect(await left()).toBe(14);
  expect(names(await everything())).toEqual(['Tea']);
  expect(wholeDatabase()).not.toContain('Lantern');
  expect(wholeDatabase()).not.toContain('🏮');
  expect(db.prepare('SELECT * FROM routine_turn').all()).toEqual([]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

test('what is deleted can’t be read in the file either', async () => {
  const dir = mkdtempSync(join_(tmpdir(), 'orbit-leaving-'));
  const own = openDb(dir);
  const details = { personName: 'Alex', householdName: 'Sample House', timeZone: 'UTC' };
  setUp(own, details, clock);
  const alexId = String(own.prepare('SELECT id FROM person').get()?.id);
  own.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  own
    .prepare(
      `INSERT INTO item (id, household_id, name, created_at, created_by, only_for)
       SELECT 'ribbon', id, 'Lantern ribbon', '2026-03-02', ?, 'sam' FROM household`,
    )
    .run(alexId);
  own.exec("INSERT INTO leaver SELECT id, 'sam', '2026-01-01' FROM household");
  const inFiles = () =>
    readdirSync(dir).some((name) => readFileSync(join_(dir, name)).includes('Lantern ribbon'));
  expect(inFiles()).toBe(true);
  own.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  // Something else is reading at the time, so it is put away the next time.
  own.exec('PRAGMA busy_timeout = 50');
  const reader = new DatabaseSync(join_(dir, 'orbit.sqlite'));
  reader.exec('BEGIN');
  reader.prepare('SELECT count(*) FROM item').get();
  forgetLeavers(own, clock);
  expect(inFiles()).toBe(true);
  reader.close();
  forgetLeavers(own, clock);
  expect(inFiles()).toBe(false);
  own.close();
  rmSync(dir, { recursive: true });
});

test('too late, they are someone new', async () => {
  const samId = await idOf(sam);
  await track('Ribbon', sam, { justMe: true });
  await remove(sam);
  days(30);
  const back = await join('Sam', sam); // Before it has been deleted.
  expect(await idOf(back)).not.toBe(samId);
  expect(names(await everything(back))).toEqual([]);
});

test('the days are counted from when they left, however often they are removed', async () => {
  await track('Ribbon', sam, { justMe: true });
  const samId = await idOf(sam);
  await remove(sam);
  days(20);
  await ok('DELETE', `/people/${samId}`, alex);
  days(10);
  forgetLeavers(db, clock);
  expect(db.prepare('SELECT name FROM item').all()).toEqual([]);
});

/** Every table, with what is in it. */
const wholeDatabase = () =>
  JSON.stringify(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(({ name }) => [name, db.prepare(`SELECT * FROM ${name}`).all()]),
  );

test('after 30 days nothing is left of what only they saw, and all else stays', async () => {
  const tea = await track('Tea', sam);
  await ok('POST', `/items/${tea}/running-low`, sam, { id: uuid(), ago: 0 });
  const oil = await track('Lantern oil', sam, { justMe: true });
  await ok('PUT', `/items/${oil}/answers/kind`, sam, { value: 'buy', ago: 0 });
  await ok('PUT', `/items/${oil}/answers/kind`, sam, { value: 'buy', ago: 0 });
  await ok('PUT', `/items/${oil}/answers/barcode`, sam, { value: '2000000000015', ago: 0 });
  await ok('PUT', `/items/${oil}/lead-time`, sam, { days: 3, ago: 0 });
  await ok('PUT', `/items/${oil}/photo`, sam, {
    id: uuid(),
    was: null,
    data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).toString('base64'),
    undo: false,
    ago: 0,
  });
  const [low, order, filling, done] = [uuid(), uuid(), uuid(), uuid()];
  await ok('POST', `/items/${oil}/running-low`, sam, { id: low, ago: 0 });
  await ok('POST', `/items/${oil}/orders`, sam, { id: order, ago: 0 });
  await ok('PUT', `/orders/${order}/facts/supplier`, sam, { value: 'Example Lamps', ago: 0 });
  await ok('PUT', `/orders/${order}/arrived`, sam, { daysAgo: 0, ago: 0 });
  await ok('POST', '/routines', sam, {
    id: filling,
    name: 'Lantern filling',
    justMe: true,
    ago: 0,
  });
  await ok('PUT', `/routines/${filling}/parts/${uuid()}`, sam, {
    version: uuid(),
    name: null,
    every: 1,
    unit: 'day',
    startsOn: '2026-03-02',
    ago: 0,
  });
  await ok('PUT', `/routines/${filling}/reminder`, sam, { daysBefore: 0, at: '07:30', ago: 0 });
  await ok('PUT', `/routines/${filling}/portions/${uuid()}`, sam, {
    version: uuid(),
    name: null,
    itemId: oil,
    halves: 2,
    ago: 0,
  });
  const [part] = (await everything(sam)).routines[0]?.parts ?? [];
  await call('PUT', '/api/push', sam, {
    endpoint: 'https://fcm.googleapis.com/fcm/send/sam',
    p256dh: 'k'.repeat(87),
    auth: 'a'.repeat(22),
  });
  clock = new Date('2026-03-02T07:31:00+11:00');
  planReminders(db, clock);
  // A part set up twice at once, which is one.
  await ok('PUT', `/routines/${filling}/parts/${uuid()}`, sam, {
    version: uuid(),
    name: null,
    every: 1,
    unit: 'day',
    startsOn: '2026-03-02',
    ago: 0,
  });
  await ok('POST', `/routines/${filling}/done`, sam, { id: done, on: '2026-03-02', ago: 0 });
  await ok('PUT', `/routines/${filling}/once/2026-03-03`, sam, {
    to: '2026-03-04',
    parts: [part?.id],
    ago: 0,
  });
  await ok('POST', `/items/${oil}/supply`, sam, { id: uuid(), days: 10, ago: 0 });
  // Said twice, then put right.
  const again = uuid();
  await ok('POST', `/items/${oil}/running-low`, sam, { id: again, ago: 0 });
  await ok('POST', `/items/${oil}/running-low`, sam, { id: uuid(), ago: 0 });
  await ok('POST', `/items/${oil}/held-up`, sam, { id: uuid(), until: '2026-03-09', ago: 0 });
  await ok('PUT', `/fixes/${uuid()}`, sam, {
    about: again,
    fix: { kind: 'notSo', what: 'low' },
    ago: 0,
  });
  const filled =
    'item_answer past_answer running_low item_order order_fact supply_check held_up photo';
  expect(db.prepare('SELECT 1 FROM reminder WHERE routine_id = ?').get(filling)).toBeDefined();
  const more = 'routine_part routine_portion routine_done routine_once same_as fix';
  for (const table of `${filled} ${more}`.split(' ')) {
    expect(db.prepare(`SELECT 1 FROM ${table}`).get(), table).toBeDefined();
  }
  const samId = await idOf(sam);
  await remove(sam);

  days(29);
  forgetLeavers(db, clock);
  expect(wholeDatabase()).toContain('Lantern oil');
  days(1);
  forgetLeavers(db, clock);
  const left = wholeDatabase();
  for (const trace of ['Lantern', 'Example Lamps', oil, low, again, order, filling, done]) {
    expect(left).not.toContain(trace);
  }
  expect(db.prepare('SELECT * FROM same_as').all()).toEqual([]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(db.prepare('SELECT * FROM leaver').all()).toEqual([]);
  expect(db.prepare('SELECT * FROM leaver_device').all()).toEqual([]);
  // What they did that everyone saw is still theirs.
  expect(names(await everything())).toEqual(['Tea']);
  const { reported_by } = db.prepare('SELECT reported_by FROM running_low').get() ?? {};
  expect(reported_by).toBe(samId);
});
