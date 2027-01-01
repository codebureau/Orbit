import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything } from '../../shared/src/api.ts';
import { applyTo, type RoutineChange } from '../../shared/src/changes.ts';
import type { Routine } from '../../shared/src/routines.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

const DAY = 24 * 60 * 60;
const zone = 'Australia/Sydney';
let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let sam: string;
let bins: string;
let waste: string;

beforeEach(async () => {
  clock = new Date('2026-03-01T20:00:00Z'); // Already Monday 2 March in Sydney.
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = { personName: 'Alex', householdName: 'Sample House', timeZone: zone };
  alex = `orbit_device=${setUp(db, names, clock)}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES (?, 'sam')").run(home);
  sam = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, 'sam', clock).code, clock)}`;
  [bins, waste] = [randomUUID(), randomUUID()];
  await send('POST', '/routines', { id: bins, name: 'Bins', ago: 0 });
  await setPart();
});

afterEach(async () => {
  await app.close();
  db.close();
});

const later = (days: number) => {
  clock = new Date(clock.getTime() + days * DAY * 1000);
};
const send = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  payload?: object,
  cookie = alex,
) =>
  app.inject({
    method,
    url: `/api/households/${home}${path}`,
    payload,
    headers: { cookie, 'orbit-answer': 'everything' },
  });
async function after(...args: Parameters<typeof send>): Promise<Routine> {
  const reply = await send(...args);
  expect(reply.statusCode, reply.body).toBe(200);
  const [routine, ...others] = (reply.json() as Everything).routines;
  expect(others).toEqual([]);
  if (!routine) throw new Error('Gone');
  return routine;
}
const setPart = (changes: object = {}, partId = waste) =>
  after('PUT', `/routines/${bins}/parts/${partId}`, {
    version: randomUUID(),
    name: 'general waste',
    every: 1,
    unit: 'week',
    startsOn: '2026-03-05',
    ago: 0,
    ...changes,
  });
const done = (id: string, on = '2026-03-05', who = alex) =>
  after('POST', `/routines/${bins}/done`, { id, on, ago: 0 }, who);
const undo = (id: string, who = alex) => after('DELETE', `/routine-done/${id}`, { ago: 0 }, who);

test('a Routine is added once, whoever types it, and a phone from before Routines still gets Items', async () => {
  expect((await after('GET', '/items')).parts).toEqual([
    {
      id: waste,
      name: 'general waste',
      every: 1,
      unit: 'week',
      startsOn: '2026-03-05',
      until: null,
    },
  ]);
  const again = randomUUID();
  await after('POST', '/routines', { id: again, name: ' bins ', ago: 0 }, sam);
  // What Sam then says about it is about that one.
  expect(
    (await after('PUT', `/routines/${again}/cut-off`, { value: '10:00', ago: 0 }, sam)).cutOff,
  ).toBe('10:00');
  const old = await app.inject({ url: `/api/households/${home}/items`, headers: { cookie: alex } });
  expect(old.json()).toEqual([]);
});

test('Done is for a day, each Person’s own, and sent twice counts once', async () => {
  const [mine, theirs] = [randomUUID(), randomUUID()];
  for (let sent = 0; sent < 2; sent += 1) {
    expect((await done(mine)).done).toEqual(['2026-03-05']);
  }
  await done(theirs, '2026-03-05', sam);
  expect((await send('DELETE', `/routine-done/${theirs}`, { ago: 0 })).statusCode).toBe(404);
  expect((await undo(mine)).done).toEqual(['2026-03-05']);
  expect((await undo(theirs, sam)).done).toEqual([]);
  expect((await done(mine)).done).toEqual([]); // Late, and since undone.
  expect(db.prepare('SELECT count(*) n FROM routine_done').get()?.n).toBe(2);
  later(30);
  await done(randomUUID(), '2026-03-26');
  expect((await done(randomUUID(), '2026-04-02')).done).toEqual(['2026-03-26', '2026-04-02']);
});

test('changing the pattern keeps the old one for the days it applied, and late changes lose', async () => {
  later(8); // 10 March.
  const changed = await setPart({ every: 2, startsOn: '2026-03-12' });
  expect(changed.parts.map(({ every, until }) => [every, until])).toEqual([
    [1, '2026-03-10'],
    [2, null],
  ]);
  expect(await setPart({ every: 4, startsOn: '2026-03-19', ago: DAY })).toEqual(changed);
  // A correction the same day leaves nothing of the mistake.
  const fixed = await setPart({ every: 2, startsOn: '2026-03-19' });
  expect(fixed.parts.map(({ startsOn }) => startsOn)).toEqual(['2026-03-05', '2026-03-19']);
  const removed = await after('DELETE', `/routines/${bins}/parts/${waste}`, { ago: 0 });
  expect(removed.parts.filter(({ until }) => !until)).toEqual([]);
  expect((await setPart({ ago: DAY })).parts).toEqual(removed.parts);
});

test('a change sent twice, or in a slow request, is right', async () => {
  const version = randomUUID();
  const first = await setPart({ version, every: 2 });
  expect(await setPart({ version, every: 2 })).toEqual(first);
  expect((await setPart({ every: 4, ago: 3 })).parts.at(-1)?.every).toBe(4);
});

test('when to be reminded and the Cut-off are kept, and a late answer does not replace a newer one', async () => {
  const remind = (daysBefore: number, at: string | null, ago = 0) =>
    after('PUT', `/routines/${bins}/reminder`, { daysBefore, at, ago });
  expect((await remind(1, '19:00')).remind).toEqual({ daysBefore: 1, at: '19:00' });
  expect((await remind(0, null)).remind).toEqual({ daysBefore: 0, at: null });
  expect((await remind(1, '20:00', DAY)).remind).toEqual({ daysBefore: 0, at: null });
  const cutOff = (value: string, ago = 0) =>
    after('PUT', `/routines/${bins}/cut-off`, { value, ago });
  await cutOff('10:00');
  expect((await cutOff('never', DAY)).cutOff).toBe('10:00');
  expect((await cutOff('never')).cutOff).toBe('never');
});

test('nothing is made up from a request that makes no sense, or from another Household', async () => {
  const part = {
    version: randomUUID(),
    name: null,
    every: 1,
    unit: 'week',
    startsOn: '2026-03-05',
    ago: 0,
  };
  for (const [path, payload] of [
    [`/routines/${bins}/parts/${waste}`, { ...part, every: 0 }],
    [`/routines/${bins}/parts/${waste}`, { ...part, unit: 'fortnight' }],
    [`/routines/${bins}/parts/${waste}`, { ...part, startsOn: '2026-02-30' }],
    [`/routines/${bins}/parts/${waste}`, { ...part, name: '  ' }],
    [`/routines/${bins}/cut-off`, { value: '25:00', ago: 0 }],
    [`/routines/${bins}/reminder`, { daysBefore: 0, at: 'soon', ago: 0 }],
    [`/routines/${bins}/reminder`, { daysBefore: 9, at: null, ago: 0 }],
  ] as const) {
    expect((await send('PUT', path, payload)).statusCode, JSON.stringify(payload)).toBe(400);
  }
  db.exec("INSERT INTO household VALUES ('other', 'Example Flat', 'UTC', '2026-03-02')");
  db.prepare(
    "INSERT INTO household_person (household_id, person_id) VALUES ('other', 'sam')",
  ).run();
  const theirs = await app.inject({
    method: 'POST',
    url: `/api/households/other/routines/${bins}/done`,
    payload: { id: randomUUID(), on: '2026-03-05', ago: 0 },
    headers: { cookie: sam },
  });
  expect(theirs.statusCode).toBe(404);
});

test('removing keeps the records and can be undone by whoever did it', async () => {
  await done(randomUUID());
  const gone = await send('PUT', `/routines/${bins}/removed`, { ago: 0 });
  expect((gone.json() as Everything).routines).toEqual([]);
  const notTheirs = await send('DELETE', `/routines/${bins}/removed`, undefined, sam);
  expect((notTheirs.json() as Everything).routines).toEqual([]);
  expect((await after('DELETE', `/routines/${bins}/removed`)).done).toEqual(['2026-03-05']);
});

test('the phone works out the same as the server', async () => {
  let phone: Everything = (await send('GET', '/items')).json();
  const both = async (change: object, ...request: Parameters<typeof send>) => {
    const full = { id: 'c', at: clock.getTime(), routineId: bins, ...change } as RoutineChange;
    phone = applyTo(phone, full, zone);
    expect((await send(...request)).json()).toEqual(phone);
  };
  const recycling = {
    id: randomUUID(),
    name: 'recycling',
    every: 2,
    unit: 'week',
    startsOn: '2026-03-12',
  };
  const { id, ...rest } = recycling;
  const set = (changes: object) => {
    const version = randomUUID();
    return both(
      { kind: 'setPart', version, part: { ...recycling, ...changes } },
      'PUT',
      `/routines/${bins}/parts/${id}`,
      { version, ...rest, ...changes, ago: 0 },
    );
  };
  await set({});
  await set({ every: 4 });
  const remind = { daysBefore: 1, at: '19:00' };
  await both({ kind: 'remind', remind }, 'PUT', `/routines/${bins}/reminder`, {
    ...remind,
    ago: 0,
  });
  await both({ kind: 'cutOff', value: '10:00' }, 'PUT', `/routines/${bins}/cut-off`, {
    value: '10:00',
    ago: 0,
  });
  await both({ kind: 'note', value: 'Side gate' }, 'PUT', `/routines/${bins}/note`, {
    value: 'Side gate',
    ago: 0,
  });
  await both({ kind: 'topic', value: '' }, 'PUT', `/routines/${bins}/topic`, { value: '', ago: 0 });
  await both({ kind: 'topic', value: 'Home', ifNone: true }, 'PUT', `/routines/${bins}/topic`, {
    value: 'Home',
    ifNone: true,
    ago: 0,
  });
  await both({ kind: 'emoji', value: '♻️' }, 'PUT', `/routines/${bins}/emoji`, {
    value: '♻️',
    ago: 0,
  });
  later(11);
  const doneId = randomUUID();
  await both({ kind: 'done', doneId, on: '2026-03-12' }, 'POST', `/routines/${bins}/done`, {
    id: doneId,
    on: '2026-03-12',
    ago: 0,
  });
  await set({ every: 1, startsOn: '2026-03-19' });
  await both({ kind: 'undoDone', doneId, on: '2026-03-12' }, 'DELETE', `/routine-done/${doneId}`, {
    ago: 0,
  });
  await both({ kind: 'removePart', partId: id }, 'DELETE', `/routines/${bins}/parts/${id}`, {
    ago: 0,
  });
  await both({ kind: 'removeRoutine' }, 'PUT', `/routines/${bins}/removed`, { ago: 0 });
});

test('a note can be changed and taken away, and a late one doesn’t replace a newer one', async () => {
  const note = (value: unknown, ago = 0) => send('PUT', `/routines/${bins}/note`, { value, ago });
  const now = async () =>
    (await after('PUT', `/routines/${bins}/note`, { value: 'x', ago: 60 })).note;
  await note(' With  food \n');
  expect(await now()).toBe('With food');
  later(1);
  await note(null);
  expect(await now()).toBeUndefined();
  // Carried over from an Item: only if this one has none.
  const carry = (value: string) =>
    after('PUT', `/routines/${bins}/note`, { value, ifNone: true, ago: 0 });
  expect((await carry('First')).note).toBe('First');
  expect((await carry('Second')).note).toBe('First');
  for (const wrong of ['x'.repeat(501), 5]) {
    expect((await note(wrong)).statusCode).toBe(400);
  }
});

test('what it is to do with is kept, even as nothing in particular, and a late one doesn’t replace it', async () => {
  const topic = (value: unknown, ago = 0) => send('PUT', `/routines/${bins}/topic`, { value, ago });
  const now = async () => (await topic('Late', 60)).json().routines[0].topic;
  expect((await after('GET', '/items')).topic).toBeUndefined();
  await topic(' garden ');
  expect(await now()).toBe('Garden');
  later(1);
  await topic('');
  expect(await now()).toBe('');
  later(1);
  await topic(null);
  expect(await now()).toBeUndefined();
  for (const wrong of ['x'.repeat(21), ' ', 5]) {
    expect((await topic(wrong)).statusCode).toBe(400);
  }
  // Someone else's note, set at another time, is not touched.
  await send('PUT', `/routines/${bins}/note`, { value: 'Lids shut', ago: 0 }, sam);
  await topic('Home');
  expect(await after('GET', '/items')).toMatchObject({ note: 'Lids shut', topic: 'Home' });
});

test('an emoji can be given, changed and taken away, and a late one doesn’t replace it', async () => {
  const emoji = (value: unknown, ago = 0) => send('PUT', `/routines/${bins}/emoji`, { value, ago });
  const now = async () => (await emoji('🚗', 60)).json().routines[0].emoji;
  expect((await after('GET', '/items')).emoji).toBeUndefined();
  await emoji(' 🗑 ');
  expect(await now()).toBe('🗑️');
  for (const wrong of ['Bin', '🗑️♻️', '', 5]) {
    expect((await emoji(wrong)).statusCode, String(wrong)).toBe(400);
  }
  later(1);
  await emoji(null);
  expect(await now()).toBeUndefined();
});

test('one occurrence can be moved or swapped, and a late change doesn’t replace a newer one', async () => {
  let phone: Everything = (await send('GET', '/items')).json();
  const once = async (to: string, parts: string[] | null, ago = 0) => {
    const instead = { to, parts, ago };
    const routine = await after('PUT', `/routines/${bins}/once/2026-03-05`, instead);
    if (ago === 0) {
      const change = { kind: 'once', once: { on: '2026-03-05', to, parts } } as const;
      phone = applyTo(phone, { ...change, id: 'c', at: clock.getTime(), routineId: bins }, zone);
      expect(phone.routines).toEqual([routine]);
    }
    return routine.once;
  };
  await once('2026-03-06', null);
  later(1);
  await once('2026-03-07', [waste]);
  expect(await once('2026-03-04', null, 3600)).toEqual([
    { on: '2026-03-05', to: '2026-03-07', parts: [waste] },
  ]);
  await once('2026-03-05', null);
  for (const [on, to, parts] of [
    ['2026-03-05', '2026-06-05', null],
    ['2026-03-05', 'tomorrow', null],
    ['yesterday', '2026-03-05', null],
    ['2026-03-05', '2026-03-05', []],
    ['2026-03-05', '2026-03-05', ['not an id']],
  ]) {
    const reply = await send('PUT', `/routines/${bins}/once/${on}`, { to, parts, ago: 0 });
    expect(reply.statusCode).toBe(400);
  }
});

test('two phones that set up the same Routine don’t double its parts', async () => {
  await setPart({ name: 'recycling' }, '00000000-0000-4000-8000-000000000001');
  const theirs = '00000000-0000-4000-8000-000000000002';
  const both = await setPart({ name: ' Recycling ', every: 2 }, theirs);
  const now = () => both.parts.filter(({ until }) => !until);
  expect(now().map(({ id, every }) => [id, every])).toEqual([
    [waste, 1],
    ['00000000-0000-4000-8000-000000000001', 2],
  ]);
  // What the second phone then says about its own is about that one.
  const swapped = { to: '2026-03-05', parts: [theirs], ago: 0 };
  expect((await after('PUT', `/routines/${bins}/once/2026-03-05`, swapped)).once).toMatchObject([
    { parts: ['00000000-0000-4000-8000-000000000001'] },
  ]);
  const left = await after('DELETE', `/routines/${bins}/parts/${theirs}`, { ago: 0 });
  expect(left.parts.filter(({ until }) => !until).map(({ id }) => id)).toEqual([waste]);
  // Once removed, one with that name is new.
  const again = await setPart({ name: 'recycling' }, '00000000-0000-4000-8000-000000000003');
  expect(again.parts.some(({ id }) => id === '00000000-0000-4000-8000-000000000003')).toBe(true);
});
