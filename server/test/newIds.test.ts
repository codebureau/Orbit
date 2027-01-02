import type { FastifyInstance, RouteOptions } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything } from '../../shared/src/api.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { setUp } from '../src/people.ts';

// The phone gives new things their ids. One that belongs to something else must not be taken for it (#123).

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
let db: Db;
let app: FastifyInstance;
let clock: Date;
let alex: string;
let home: string;
let routes: { name: string; makes: Record<string, string>; ids: string[] }[];

const uuid = () => crypto.randomUUID();
const call = (method: Method, path: string, payload?: object) =>
  app.inject({
    method,
    url: `${home}${path}`,
    headers: { cookie: alex, 'orbit-answer': 'everything' },
    payload: payload && { ago: 0, ...payload },
  });
const ok = async (...given: Parameters<typeof call>): Promise<Everything> => {
  const reply = await call(...given);
  expect(reply.statusCode, `${given[0]} ${given[1]} ${reply.body}`).toBe(200);
  return reply.json();
};
const isId = (schema: unknown) => JSON.stringify(schema ?? null).includes('"format":"uuid"');

beforeEach(async () => {
  clock = new Date('2026-03-02T09:00:00+11:00');
  db = openDb(':memory:');
  routes = [];
  const onRoute = ({ method, url, config, schema }: RouteOptions) => {
    if (method === 'GET' || method === 'HEAD' || !url.includes(':householdId/')) return;
    type Fields = { properties?: Record<string, unknown> } | undefined;
    const [address, body] = [schema?.params as Fields, schema?.body as Fields];
    const properties: Record<string, unknown> = { ...address?.properties, ...body?.properties };
    routes.push({
      name: `${method} ${url.replace('/api/households/:householdId', '')}`,
      makes: config?.makes ?? {},
      ids: Object.keys(properties).filter((name) => isId(properties[name])),
    });
  };
  app = await buildApp({ db, now: () => clock, onRoute });
  const details = { personName: 'Alex', householdName: 'Sample House', timeZone: 'UTC' };
  alex = `orbit_device=${setUp(db, details, clock)}`;
  home = `/api/households/${db.prepare('SELECT id FROM household').get()?.id}`;
});
afterEach(async () => {
  await app.close();
  db.close();
});

const photo = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).toString('base64');
const pattern = { name: null, every: 1, unit: 'week', startsOn: '2026-03-05' };

/** One of everything a phone can add, and its ids by the kind of thing each is of. */
async function everyKind() {
  const kinds = [
    ...['item', 'low', 'order', 'check', 'heldUp', 'photo', 'fix', 'routine', 'done'],
    ...['part', 'partVersion', 'portion', 'portionVersion'],
  ];
  const id = Object.fromEntries(kinds.map((kind) => [kind, uuid()])) as Record<string, string>;
  await ok('POST', '/items', { id: id.item, name: 'Cat litter', lowId: id.low });
  await ok('POST', `/items/${id.item}/held-up`, { id: id.heldUp, until: '2026-03-04' });
  await ok('POST', `/items/${id.item}/orders`, { id: id.order });
  await ok('PUT', `/items/${id.item}/photo`, { id: id.photo, was: null, data: photo });
  await ok('POST', `/items/${id.item}/supply`, { id: id.check, days: 14 });
  await ok('POST', '/routines', { id: id.routine, name: 'Litter day' });
  await ok('PUT', `/routines/${id.routine}/parts/${id.part}`, {
    version: id.partVersion,
    ...pattern,
  });
  await ok('PUT', `/routines/${id.routine}/portions/${id.portion}`, {
    version: id.portionVersion,
    name: null,
    itemId: id.item,
    halves: 2,
  });
  await ok('POST', `/routines/${id.routine}/done`, { id: id.done, on: '2026-03-02' });
  await ok('PUT', `/fixes/${id.fix}`, {
    about: id.item,
    fix: { kind: 'rename', name: 'Cat sand' },
  });
  return id;
}
const wholeDatabase = () =>
  JSON.stringify(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(({ name }) => [name, db.prepare(`SELECT * FROM ${name}`).all()]),
  );

/** What to send to each address that adds something, about an Item and Routine of its own. */
const adding = (item: string, low: string, routine: string): Record<string, object> => ({
  'POST /tracked': { name: 'Soap' },
  'POST /items': { name: 'Soap' },
  [`POST /items/${item}/running-low`]: {},
  [`POST /items/${item}/held-up`]: { until: '2026-03-04' },
  [`POST /items/${item}/orders`]: {},
  [`POST /items/${item}/got`]: { since: '2026-03-01', orders: 0 },
  [`PUT /running-low/${low}/got-it`]: {},
  [`POST /items/${item}/supply`]: { days: 7 },
  [`POST /items/${item}/count`]: { halves: 4 },
  [`PUT /items/${item}/photo`]: { was: null, data: photo },
  'POST /routines': { name: 'Bins' },
  [`PUT /routines/${routine}/parts/:partId`]: pattern,
  [`PUT /routines/${routine}/portions/:portionId`]: { name: null, itemId: item, halves: 2 },
  [`POST /routines/${routine}/done`]: { on: '2026-03-05' },
  'PUT /fixes/:fixId': { about: item, fix: { kind: 'rename', name: 'Lemon tea' } },
});

test('an id that belongs to anything else is refused everywhere, and changes nothing', async () => {
  const taken = await everyKind();
  taken.household = home.split('/').at(-1) ?? '';
  taken.person = String(db.prepare('SELECT id FROM person').get()?.id);
  await ok('POST', '/invitations', { name: 'Robin' });
  taken.invitation = String(db.prepare('SELECT id FROM invitation').get()?.id);
  const [tea, low, bins] = [uuid(), uuid(), uuid()];
  await ok('POST', '/items', { id: tea, name: 'Tea', lowId: low });
  await ok('POST', '/routines', { id: bins, name: 'Tea making' });
  // Someone else had already added it, so this one means that.
  taken.alias = uuid();
  await ok('POST', '/tracked', { id: taken.alias, name: 'Cat sand' });
  const before = wholeDatabase();
  const sent = adding(tea, low, bins);
  const tried: string[] = [];
  for (const [address, about] of Object.entries(sent)) {
    const name = address.replace(tea, ':itemId').replace(low, ':lowId').replace(bins, ':routineId');
    const makes = routes.find((route) => route.name === name)?.makes ?? {};
    tried.push(name);
    for (const [field, made] of Object.entries(makes)) {
      for (const [kind, id] of Object.entries(taken)) {
        // One sent before, unless it is part of another Routine.
        const again = kind === made && made !== 'part' && made !== 'portion';
        if (again || (kind === 'alias' && made === 'item')) continue;
        const ids = Object.fromEntries(Object.keys(makes).map((one) => [one, uuid()]));
        const given = { ...ids, [field]: id };
        const [method, path = ''] = address.split(' ');
        const at = path.replace(/:(\w+)$/, (_, param: string) => given[param] ?? '');
        // In an address, one that is free can't be sent beside it to hide it.
        const hiding = path.includes(':') ? { ...given, ...ids, version: given.version } : given;
        const reply = await call(method as Method, at, { ...hiding, ...about });
        expect([reply.statusCode, reply.json()], `${name}: ${field} of ${kind}`).toEqual([
          400,
          { error: 'id_used' },
        ]);
      }
    }
  }
  expect(wholeDatabase()).toBe(before);
  // All that add something were tried.
  const adds = routes.filter(({ makes }) => Object.keys(makes).length > 0);
  expect(tried.sort()).toEqual(adds.map(({ name }) => name).sort());
});

test('every id sent to an address is known to be of something new, or already there', () => {
  /** These say which thing is meant. */
  const refers: Record<string, string[]> = {
    'DELETE /fixes/:fixId': ['fixId'],
    'POST /items/:itemId/held-up': ['lowId'],
    'PUT /items/:itemId/answers/:question': ['order'],
    'POST /items/:itemId/got': ['knew'],
    'PUT /running-low/:lowId/got-it': ['knew'],
    'POST /routines': ['insteadOf'],
    'PUT /items/:itemId/photo': ['was'],
    'PUT /routines/:routineId/once/:on': ['parts'],
    'PUT /routines/:routineId/portions/:portionId': ['itemId'],
  };
  for (const { name, makes, ids } of routes) {
    const known = [...Object.keys(makes), ...(refers[name] ?? [])];
    expect(known, name).toEqual(expect.arrayContaining(ids));
    // Any other word could be one that something else is sent, such as a unit or a name.
    expect(ids, name).toEqual(expect.arrayContaining(Object.keys(makes)));
  }
});

test('one of the same kind is only ever itself', async () => {
  const { item, portion, routine } = await everyKind();
  const [tea, bins, own] = [uuid(), uuid(), uuid()];
  await ok('POST', '/items', { id: tea, name: 'Tea', lowId: uuid() });
  await ok('POST', '/routines', { id: bins, name: 'Tea making' });
  const using = { name: null, itemId: tea, halves: 2 };
  await ok('PUT', `/routines/${bins}/portions/${own}`, { version: uuid(), ...using });

  // Said to be Tea, and to be what another Routine uses.
  await call('POST', '/items', { id: item, name: 'Tea', lowId: uuid() });
  await call('PUT', `/routines/${bins}/portions/${portion}`, { version: uuid(), ...using });

  const { items } = await ok('PUT', `/items/${item}/lead-time`, { days: 3 });
  expect(items.find(({ id }) => id === item)?.leadDays).toBe(3);
  clock = new Date(clock.getTime() + 60_000);
  const { routines } = await ok('DELETE', `/routines/${routine}/portions/${portion}`, {});
  expect(routines.find(({ id }) => id === routine)?.portions?.every(({ until }) => until)).toBe(
    true,
  );
});

test('an id that already means something can’t be given to another', async () => {
  const [tea, meant] = [uuid(), uuid()];
  await ok('POST', '/tracked', { id: tea, name: 'Tea' });
  await ok('POST', '/tracked', { id: meant, name: 'Tea' });
  const { items } = await ok('POST', '/items', { id: meant, name: 'Soap', lowId: uuid() });
  expect(items).toMatchObject([{ id: tea, name: 'Tea', low: {} }]);
});

test('a Routine two phones set up keeps what both say of it', async () => {
  const [one, other, part, same] = [uuid(), uuid(), uuid(), uuid()];
  await ok('POST', '/routines', { id: one, name: 'Bins' });
  await ok('PUT', `/routines/${one}/parts/${part}`, { version: uuid(), ...pattern });
  await ok('POST', '/routines', { id: other, name: 'Bins' });
  for (const [routine, given] of [
    [other, same],
    [other, same],
    [one, same],
    [other, part],
  ]) {
    const path = `/routines/${routine}/parts/${given}`;
    await ok('PUT', path, { version: uuid(), ...pattern, every: 2 });
  }
  const { routines } = await ok('GET', '/items');
  expect(routines).toMatchObject([{ id: one, parts: [{ id: part, every: 2 }] }]);
});

test('a word can’t be the id of a correction, which is then looked for in all that is sent', async () => {
  const tea = uuid();
  await ok('POST', '/tracked', { id: tea, name: 'Tea' });
  const fix = { about: tea, fix: { kind: 'rename', name: 'Green tea' } };
  expect((await call('PUT', '/fixes/week', fix)).statusCode).toBe(400);
});

test('everything can still be sent twice', async () => {
  const [tea, low, bins] = [uuid(), uuid(), uuid()];
  await ok('POST', '/items', { id: tea, name: 'Tea', lowId: low });
  await ok('POST', '/routines', { id: bins, name: 'Tea making' });
  for (const [address, about] of Object.entries(adding(tea, low, bins))) {
    const [method, path = ''] = address.split(' ');
    const url = path.replace(/:\w+$/, uuid());
    const given = { id: uuid(), version: uuid(), ...(path === '/items' && { lowId: uuid() }) };
    await ok(method as Method, url, { ...given, ...about });
    const once = wholeDatabase();
    await ok(method as Method, url, { ...given, ...about });
    expect(wholeDatabase(), address).toBe(once);
  }
});
