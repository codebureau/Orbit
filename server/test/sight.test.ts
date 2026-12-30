import type { FastifyInstance, RouteOptions } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything } from '../../shared/src/api.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { setUp } from '../src/people.ts';
import type { Push } from '../src/push.ts';
import { clearReminders, planReminders, sendReminders } from '../src/reminders.ts';

// What someone marks Only what is shared, nobody else can see, nor tell that it is there (ADR-0010).

const zone = 'Australia/Sydney';
const keys = { p256dh: 'k'.repeat(87), auth: 'a'.repeat(22) };
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

let db: Db;
let app: FastifyInstance;
let clock: Date;
let alex: string;
let sam: string;
let home: string;
let sent: { to: string; push: Push }[];
/** Every address in a Household. */
let routes: { method: Method; url: string }[];

const uuid = () => crypto.randomUUID();
const send = async ({ endpoint }: { endpoint: string }, push: Push) => {
  sent.push({ to: endpoint.split('/').at(-1) ?? '', push });
  return 'sent' as const;
};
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
const sydney = (day: string, time: string) => new Date(`${day}T${time}:00+11:00`);

beforeEach(async () => {
  clock = sydney('2026-03-02', '07:00'); // Monday
  sent = [];
  routes = [];
  db = openDb(':memory:');
  const onRoute = ({ method, url }: RouteOptions) => {
    if (method === 'HEAD' || !url.includes(':householdId/')) return;
    routes.push({
      method: method as Method,
      url: url.replace('/api/households/:householdId', ''),
    });
  };
  app = await buildApp({ db, now: () => clock, send, onRoute });
  const details = { personName: 'Alex', householdName: 'Sample House', timeZone: zone };
  alex = `orbit_device=${setUp(db, details, clock)}`;
  home = `/api/households/${db.prepare('SELECT id FROM household').get()?.id}`;
  const { code } = await ok('POST', '/invitations', alex, { name: 'Sam' });
  const joined = await call('POST', '/api/devices', undefined, { code });
  sam = String(joined.headers['set-cookie']).split(';')[0] ?? '';
  for (const [name, cookie] of [
    ['alex', alex],
    ['sam', sam],
  ] as const) {
    const endpoint = `https://fcm.googleapis.com/fcm/send/${name}`;
    await call('PUT', '/api/push', cookie, { endpoint, ...keys });
  }
});

afterEach(async () => {
  await app.close();
  db.close();
});

async function track(name: string, by = alex, more: object = {}): Promise<string> {
  const id = uuid();
  await ok('POST', '/tracked', by, { id, name, ago: 0, ...more });
  return id;
}
/** Every Thursday from the 5th, reminding at 7pm the evening before. */
async function routine(name: string, by = alex, more: object = {}): Promise<string> {
  const id = uuid();
  await ok('POST', '/routines', by, { id, name, ago: 0, ...more });
  await ok('PUT', `/routines/${id}/parts/${uuid()}`, by, {
    version: uuid(),
    name: null,
    every: 1,
    unit: 'week',
    startsOn: '2026-03-05',
    ago: 0,
  });
  await ok('PUT', `/routines/${id}/reminder`, by, { daysBefore: 1, at: '19:00', ago: 0 });
  return id;
}
const uses = (routineId: string, itemId: string, by = alex, name: string | null = null) =>
  call('PUT', `/routines/${routineId}/portions/${uuid()}`, by, {
    version: uuid(),
    name,
    itemId,
    halves: 2,
    ago: 0,
  });
const justMe = (what: 'items' | 'routines', id: string, value = true, by = alex, ago = 0) =>
  call('PUT', `/${what}/${id}/just-me`, by, { value, ago });
const names = ({ items, routines }: Everything) =>
  [...items, ...routines].map(({ name }) => name).sort();

/** What arrives if the server checks at this time: whose phone, then what it says. */
async function at(day: string, time: string) {
  clock = sydney(day, time);
  const before = sent.length;
  planReminders(db, clock);
  await sendReminders(db, () => clock, send);
  await clearReminders(db, () => clock, send);
  return sent.slice(before).map(({ to, push }) => `${to}: ${push.title}`);
}

/** Kim sees only what is shared with her. */
let kim: string;
let kimsId: string;
const people = async (by = alex) => (await ok('GET', '/people', by)).people;
const share = (what: 'items' | 'routines', id: string, value = true, by = alex, ago = 0) =>
  call('PUT', `/${what}/${id}/shared/${kimsId}`, by, { value, ago });
const topic = (what: 'items' | 'routines', id: string, value: string) =>
  what === 'items'
    ? ok('PUT', `/items/${id}/answers/topic`, alex, { value, ago: 0 })
    : ok('PUT', `/routines/${id}/topic`, alex, { value, ago: 0 });
const assign = (id: string, question: string, value: string | null) =>
  ok('PUT', `/items/${id}/answers/${question}`, alex, { value, ago: 0 });
const kimSees = async () => names(await everything(kim));

beforeEach(async () => {
  const { code } = await ok('POST', '/invitations', alex, { name: 'Kim', seesAll: false });
  const joined = await call('POST', '/api/devices', undefined, { code });
  kim = String(joined.headers['set-cookie']).split(';')[0] ?? '';
  kimsId = (await people()).find(({ name }: { name: string }) => name === 'Kim').id;
  const endpoint = 'https://fcm.googleapis.com/fcm/send/kim';
  await call('PUT', '/api/push', kim, { endpoint, ...keys });
});

test('someone who sees only what is shared sees nothing until something is', async () => {
  const [tea, bins] = [await track('Tea'), await routine('Bins')];
  expect(await kimSees()).toEqual([]);
  expect((await ok('GET', '/history', kim)).happened).toEqual([]);
  await share('items', tea);
  expect(await kimSees()).toEqual(['Tea']);
  await share('routines', bins);
  expect(await kimSees()).toEqual(['Bins', 'Tea']);
  await share('items', tea, false);
  expect(await kimSees()).toEqual(['Bins']);
  expect(names(await everything(sam))).toEqual(['Bins', 'Tea']);
});

test('nothing can be read or done about the rest, in the same words as if it weren’t there', async () => {
  const [tea, bins] = [await track('Tea'), await routine('Bins')];
  const lowId = uuid();
  await ok('POST', `/items/${tea}/running-low`, alex, { id: lowId, ago: 0 });
  for (const [method, path, sent] of [
    ['POST', `/items/${tea}/running-low`, { id: uuid(), ago: 0 }],
    ['POST', `/items/${tea}/orders`, { id: uuid(), ago: 0 }],
    ['PUT', `/running-low/${lowId}/got-it`, { id: uuid(), ago: 0 }],
    ['POST', `/routines/${bins}/done`, { id: uuid(), on: '2026-03-05', ago: 0 }],
    ['PUT', `/items/${tea}/removed`, { ago: 0 }],
    ['PUT', `/items/${tea}/shared/${kimsId}`, { value: true, ago: 0 }],
    ['PUT', `/routines/${bins}/just-me`, { value: true, ago: 0 }],
    ['PUT', `/fixes/${uuid()}`, { about: tea, fix: { kind: 'rename', name: 'Mine' }, ago: 0 }],
    ['GET', `/history?of=${tea}`, undefined],
  ] as const) {
    const reply = await call(method, path, kim, sent);
    expect([reply.statusCode, reply.json().error], path).toEqual([404, 'not_found']);
  }
});

test('Assigned to them, or its Topic Shared, is enough', async () => {
  const [tea, soap, bins] = [await track('Tea'), await track('Soap'), await routine('Bins')];
  await assign(tea, 'assigned', kimsId);
  expect(await kimSees()).toEqual(['Tea']);
  await assign(tea, 'assigned', null);
  expect(await kimSees()).toEqual([]);
  await topic('items', soap, 'House');
  await topic('routines', bins, 'house');
  await ok('PUT', `/people/${kimsId}/topics`, alex, { topic: 'House', value: true });
  expect(await kimSees()).toEqual(['Bins', 'Soap']);
  // Anything added to it later too.
  await topic('items', tea, 'House');
  expect(await kimSees()).toEqual(['Bins', 'Soap', 'Tea']);
  await ok('PUT', `/people/${kimsId}/topics`, alex, { topic: 'HOUSE', value: false });
  expect(await kimSees()).toEqual([]);
});

test('just this once, they see it until a week after', async () => {
  const [tea, bins] = [await track('Tea'), await routine('Bins')];
  await assign(tea, 'assignedOnce', kimsId);
  await ok('PUT', `/routines/${bins}/assigned/2026-03-05`, alex, { value: kimsId, ago: 0 });
  expect(await kimSees()).toEqual(['Bins', 'Tea']);
  clock = sydney('2026-03-05', '09:00');
  await ok('POST', `/items/${tea}/got`, kim, {
    id: uuid(),
    since: '2026-03-02',
    orders: 0,
    ago: 0,
  });
  await ok('POST', `/routines/${bins}/done`, kim, { id: uuid(), on: '2026-03-05', ago: 0 });
  clock = sydney('2026-03-11', '09:00');
  expect(await kimSees()).toEqual(['Bins', 'Tea']);
  clock = sydney('2026-03-13', '12:00');
  expect(await kimSees()).toEqual([]);
});

test('what it is linked with goes with it, from either half, and nothing says how else', async () => {
  const [food, fern] = [await track('Fern food'), await routine('Fern feeding')];
  expect((await uses(fern, food)).statusCode).toBe(200);
  await share('items', food);
  expect(await kimSees()).toEqual(['Fern feeding', 'Fern food']);
  const mine = await everything(kim);
  expect(mine.items[0]).not.toHaveProperty('seenBy');
  expect((await everything()).items[0]).toMatchObject({ seenBy: [kimsId], sharedWith: [kimsId] });
  await share('routines', fern, false);
  expect(await kimSees()).toEqual([]);
});

test('Just me is still nobody else’s, and takes back that it was shared', async () => {
  const tea = await track('Tea');
  await share('items', tea);
  expect((await justMe('items', tea)).statusCode).toBe(200);
  expect(await kimSees()).toEqual([]);
  await share('items', tea);
  await justMe('items', tea, false);
  expect(await kimSees()).toEqual([]);
});

test('a name already used by something hidden is never given away', async () => {
  await track('Tea');
  await routine('Bins');
  const tea = await track('Tea', kim);
  const soap = await track('Soap', kim);
  expect(await kimSees()).toEqual(['Soap', 'Tea']);
  const rename = await call('PUT', `/fixes/${uuid()}`, kim, {
    about: soap,
    fix: { kind: 'rename', name: 'Bins' },
    ago: 0,
  });
  expect(rename.statusCode).toBe(200);
  expect((await justMe('items', tea, true, kim)).statusCode).toBe(200);
  expect((await justMe('items', tea, false, kim)).statusCode).toBe(200);
  // One they do see is still theirs to be told of.
  const again = { about: soap, fix: { kind: 'rename', name: 'Tea' }, ago: 0 };
  expect((await call('PUT', `/fixes/${uuid()}`, kim, again)).json().error).toBe('name_used');
  expect(names(await everything())).toEqual(['Bins', 'Bins', 'Tea', 'Tea']);
});

test('only what they see is brought up with them', async () => {
  const [bins, compost] = [await routine('Bins'), await routine('Compost')];
  await share('routines', bins);
  expect(await at('2026-03-04', '19:00')).toEqual(
    expect.arrayContaining(['kim: Bins: tomorrow', 'alex: Compost: tomorrow']),
  );
  expect(sent.some(({ to, push }) => to === 'kim' && push.title.includes('Compost'))).toBe(false);
  // No longer theirs to see, so what takes its place doesn't name it.
  await share('routines', bins, false);
  expect(await at('2026-03-04', '19:05')).toEqual(['kim: No longer due']);
  expect(compost).toBeTruthy();
});

test('whoever can invite people sees everything, and only they say who does', async () => {
  const sees = (id: string, value: boolean, by = alex) =>
    call('PUT', `/people/${id}/sees-all`, by, { value });
  const [me] = await people();
  expect((await sees(me.id, false)).json().error).toBe('inviter_sees_all');
  expect((await sees(kimsId, true, sam)).statusCode).toBe(403);
  await track('Tea');
  await ok('PUT', `/people/${kimsId}/can-invite`, alex, { value: true });
  expect(await kimSees()).toEqual(['Tea']);
  await ok('PUT', `/people/${kimsId}/can-invite`, alex, { value: false });
  expect((await sees(kimsId, false)).statusCode).toBe(200);
  expect(await kimSees()).toEqual([]);
});

test('Topics shared are only told to whoever sees everything, and only they share one', async () => {
  await ok('PUT', `/people/${kimsId}/topics`, alex, { topic: 'House', value: true });
  const topicsOf = async (by: string) =>
    (await people(by)).find((one: { id: string }) => one.id === kimsId).topics;
  expect(await topicsOf(alex)).toEqual(['House']);
  expect(await topicsOf(kim)).toEqual([]);
  const own = await call('PUT', `/people/${kimsId}/topics`, kim, { topic: 'Car', value: true });
  expect(own.statusCode).toBe(403);
});

test('sharing said earlier but sent later doesn’t undo what was said since', async () => {
  const tea = await track('Tea');
  await share('items', tea);
  await share('items', tea, false, alex, 600);
  expect(await kimSees()).toEqual(['Tea']);
});

test('someone who leaves and comes back starts with nothing shared', async () => {
  const tea = await track('Tea');
  await share('items', tea);
  await ok('PUT', `/people/${kimsId}/topics`, alex, { topic: 'House', value: true });
  await call('DELETE', `/people/${kimsId}`, alex);
  for (const table of ['shared_with', 'topic_shared']) {
    expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n, table).toBe(0);
  }
});

test('a Routine Assigned to them is theirs to see, and what is linked later comes with what is shared', async () => {
  const [bins, fern, food] = [
    await routine('Bins'),
    await routine('Fern feeding'),
    await track('Fern food'),
  ];
  await ok('PUT', `/routines/${bins}/assigned`, alex, { value: kimsId, ago: 0 });
  expect(await kimSees()).toEqual(['Bins']);
  await share('items', food);
  expect(await kimSees()).toEqual(['Bins', 'Fern food']);
  expect((await uses(fern, food)).statusCode).toBe(200);
  expect(await kimSees()).toEqual(['Bins', 'Fern feeding', 'Fern food']);
});

test('what has happened to the rest isn’t told, and what has happened to theirs is', async () => {
  const [tea, soap, bins, compost] = [
    await track('Tea'),
    await track('Soap'),
    await routine('Bins'),
    await routine('Compost'),
  ];
  for (const id of [tea, soap]) {
    await ok('POST', `/items/${id}/running-low`, alex, { id: uuid(), ago: 0 });
  }
  clock = sydney('2026-03-05', '09:00');
  for (const id of [bins, compost]) {
    await ok('POST', `/routines/${id}/done`, alex, { id: uuid(), on: '2026-03-05', ago: 0 });
  }
  await share('items', soap);
  await share('routines', compost);
  const text = JSON.stringify(await ok('GET', '/history', kim));
  for (const [name, id] of [
    ['Soap', soap],
    ['Compost', compost],
  ] as const) {
    expect(text).toContain(name);
    expect(text).toContain(id);
  }
  for (const hidden of ['Tea', tea, 'Bins', bins]) expect(text).not.toContain(hidden);
});

test('renaming to, or bringing back, a name that something hidden has says nothing of it', async () => {
  await track('Tea');
  const soap = await track('Soap', kim);
  const fix = (about: string, what: object) =>
    call('PUT', `/fixes/${uuid()}`, kim, { about, fix: what, ago: 0 });
  expect((await fix(soap, { kind: 'rename', name: 'Tea' })).statusCode).toBe(200);

  const latch = await track('Gate latch', kim);
  await ok('PUT', `/items/${latch}/answers/kind`, kim, { value: 'service', ago: 0 });
  await ok('PUT', `/items/${latch}/answers/oneOff`, kim, { value: 1, ago: 0 });
  const got = uuid();
  await ok('POST', `/items/${latch}/got`, kim, { id: got, since: '2026-03-02', orders: 0, ago: 0 });
  expect(await kimSees()).toEqual(['Tea']);
  await track('Gate latch');
  expect((await fix(got, { kind: 'notSo', what: 'order' })).statusCode).toBe(200);
  expect(await kimSees()).toEqual(['Gate latch', 'Tea']);
});

test('no longer theirs to see before they could be told of it, they aren’t', async () => {
  const [tea, soap] = [await track('Tea'), await track('Soap')];
  for (const id of [tea, soap]) {
    await share('items', id);
    await ok('POST', `/items/${id}/running-low`, sam, { id: uuid(), ago: 0 });
  }
  await at('2026-03-02', '09:00');
  for (const id of [tea, soap])
    await ok('POST', `/items/${id}/orders`, sam, { id: uuid(), ago: 0 });
  await at('2026-03-02', '09:01');
  clock = sydney('2026-03-02', '09:04');
  planReminders(db, clock);
  await share('items', tea, false);
  await sendReminders(db, () => clock, send);
  expect(sent.filter(({ to }) => to === 'kim').map(({ push }) => push.title)).toEqual([
    'Sam ordered Soap',
  ]);
});

const HOUR = 3_600_000;
const later = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};

test('just this once and then moved, it is theirs until a week after the day it moved to', async () => {
  const id = uuid();
  await ok('POST', '/routines', alex, { id, name: 'Window clean', ago: 0 });
  await ok('PUT', `/routines/${id}/parts/${uuid()}`, alex, {
    version: uuid(),
    name: null,
    every: 12,
    unit: 'week',
    startsOn: '2026-03-05',
    ago: 0,
  });
  await ok('PUT', `/routines/${id}/reminder`, alex, { daysBefore: 0, at: '09:00', ago: 0 });
  await ok('PUT', `/routines/${id}/assigned/2026-03-05`, alex, { value: kimsId, ago: 0 });
  await ok('PUT', `/routines/${id}/once/2026-03-05`, alex, {
    to: '2026-03-25',
    parts: null,
    ago: 0,
  });
  clock = sydney('2026-03-24', '12:00');
  expect(await kimSees()).toEqual(['Window clean']);
  // Given over two weeks before, it is still only theirs.
  expect(await at('2026-03-25', '09:00')).toEqual(['kim: Window clean: today']);
  clock = sydney('2026-03-31', '12:00');
  expect(await kimSees()).toEqual(['Window clean']);
  clock = sydney('2026-04-03', '12:00');
  expect(await kimSees()).toEqual([]);
});

test('what is brought back is linked as it was, and seen by whoever sees the other half now', async () => {
  const [food, fern] = [await track('Fern food'), await routine('Fern feeding')];
  await share('routines', fern);
  await uses(fern, food);
  const both = ['Fern feeding', 'Fern food'];
  const remove = async (path: string) => {
    later(HOUR);
    await ok('PUT', `/${path}/removed`, alex, { ago: 0 });
    later(HOUR);
  };
  // Twice, as the first answer may be lost.
  const bringBack = async (path: string) => {
    for (let time = 0; time < 2; time++) await ok('DELETE', `/${path}/removed`, alex);
    const [routine] = (await everything()).routines;
    expect(routine?.portions).toMatchObject([{ itemId: food, until: null }]);
  };
  await remove(`items/${food}`);
  await bringBack(`items/${food}`);
  expect(await kimSees()).toEqual(both);

  // No longer Shared while one was gone, and it isn't Shared again by coming back.
  await remove(`routines/${fern}`);
  expect(await kimSees()).toEqual([]);
  await share('items', food, false);
  await bringBack(`routines/${fern}`);
  expect(await kimSees()).toEqual([]);

  await remove(`items/${food}`);
  await share('routines', fern);
  expect(await kimSees()).toEqual(['Fern feeding']);
  await bringBack(`items/${food}`);
  expect(await kimSees()).toEqual(both);
});

test('what they removed is theirs to bring back for a week', async () => {
  const tea = await track('Tea');
  await topic('items', tea, 'Kitchen');
  await ok('PUT', `/people/${kimsId}/topics`, alex, { topic: 'Kitchen', value: true });
  await ok('PUT', `/items/${tea}/removed`, kim, { ago: 0 });
  later(6 * 24 * HOUR);
  expect((await call('GET', `/history?of=${tea}`, kim)).statusCode).toBe(200);
  later(2 * 24 * HOUR);
  expect((await call('GET', `/history?of=${tea}`, kim)).statusCode).toBe(404);
});

test('two that the same people see never have one name, however they come back', async () => {
  await ok('PUT', `/people/${kimsId}/sees-all`, alex, { value: true });
  const fix = (about: string, what: object, fixId = uuid()) =>
    call('PUT', `/fixes/${fixId}`, alex, { about, fix: what, ago: 0 });
  const remove = async (id: string) => {
    later(HOUR);
    await ok('PUT', `/items/${id}/removed`, alex, { ago: 0 });
    later(HOUR);
  };
  const first = await track('Tea');
  await remove(first);
  const second = await track('Tea');
  await remove(second);
  expect((await fix(first, { kind: 'bringBack' })).statusCode).toBe(200);
  expect((await fix(second, { kind: 'bringBack' })).json().error).toBe('name_used');

  const [toCoffee, toCocoa] = [uuid(), uuid()];
  await fix(first, { kind: 'rename', name: 'Coffee' }, toCoffee);
  later(HOUR);
  await track('Tea');
  later(HOUR);
  await fix(first, { kind: 'rename', name: 'Cocoa' }, toCocoa);
  await call('DELETE', `/fixes/${toCocoa}`, alex, { ago: 0 });
  expect((await call('DELETE', `/fixes/${toCoffee}`, alex, { ago: 0 })).statusCode).not.toBe(200);
  expect(names(await everything())).toEqual(['Coffee', 'Tea']);
});

test('what it used to use isn’t told, not even that there was something', async () => {
  const [food, fern] = [await track('Fern food'), await routine('Fern feeding')];
  const portion = uuid();
  const said = { version: uuid(), name: 'First fern', itemId: food, halves: 2, ago: 0 };
  await ok('PUT', `/routines/${fern}/portions/${portion}`, alex, said);
  clock = sydney('2026-03-05', '09:00');
  await ok('POST', `/routines/${fern}/done`, alex, { id: uuid(), on: '2026-03-05', ago: 0 });
  clock = sydney('2026-03-06', '09:00');
  await ok('DELETE', `/routines/${fern}/portions/${portion}`, alex, { ago: 0 });
  await share('routines', fern);
  expect(JSON.stringify(await everything())).toContain('First fern');
  const text = JSON.stringify(await everything(kim));
  expect(text).toContain('Fern feeding');
  for (const hidden of ['First fern', food]) expect(text).not.toContain(hidden);
});

test('what they remove themselves they can bring back, however it was theirs to see', async () => {
  const tea = await track('Tea');
  await topic('items', tea, 'Kitchen');
  await ok('PUT', `/people/${kimsId}/topics`, alex, { topic: 'Kitchen', value: true });
  // Sent again, as the first answer may be lost.
  for (let time = 0; time < 2; time++) await ok('PUT', `/items/${tea}/removed`, kim, { ago: 0 });
  await ok('DELETE', `/items/${tea}/removed`, kim);
  expect(await kimSees()).toEqual(['Tea']);
  await ok('PUT', `/people/${kimsId}/topics`, alex, { topic: 'Kitchen', value: false });
  expect(await kimSees()).toEqual([]);
});

test('what turns out to be a Routine is still seen by whoever saw it', async () => {
  const [shared, added] = [await track('Window clean'), await track('Gutter clean', kim)];
  await share('items', shared);
  for (const [name, insteadOf] of [
    ['Window clean', shared],
    ['Gutter clean', added],
  ] as const) {
    await ok('POST', '/routines', alex, { id: uuid(), name, insteadOf, ago: 0 });
  }
  expect((await everything(kim)).routines.map(({ name }) => name)).toEqual([
    'Gutter clean',
    'Window clean',
  ]);
});

test('one of two of a name can be removed and brought back, renamed and named again', async () => {
  const [tea] = [await track('Tea'), await track('Tea', kim)];
  later(HOUR);
  await ok('PUT', `/items/${tea}/removed`, alex, { ago: 0 });
  await ok('DELETE', `/items/${tea}/removed`, alex);
  expect(names(await everything())).toEqual(['Tea', 'Tea']);
  await ok('PUT', `/items/${tea}/removed`, alex, { ago: 0 });
  const fix = (about: string, what: object, fixId = uuid()) =>
    call('PUT', `/fixes/${fixId}`, alex, { about, fix: what, ago: 0 });
  later(HOUR);
  expect((await fix(tea, { kind: 'bringBack' })).statusCode).toBe(200);
  expect((await fix(tea, { kind: 'rename', name: 'tea' })).statusCode).toBe(200);
  const renamed = uuid();
  later(HOUR);
  expect((await fix(tea, { kind: 'rename', name: 'Mint tea' }, renamed)).statusCode).toBe(200);
  await ok('DELETE', `/fixes/${renamed}`, alex, { ago: 0 });
  expect(names(await everything())).toEqual(['Tea', 'tea']);
  // One added since still stands in its way.
  await ok('PUT', `/items/${tea}/removed`, alex, { ago: 0 });
  later(HOUR);
  const sams = (await everything()).items[0]?.id;
  await ok('PUT', `/items/${sams}/removed`, alex, { ago: 0 });
  later(HOUR);
  await track('Tea');
  expect((await fix(tea, { kind: 'bringBack' })).json().error).toBe('name_used');
});

test('only someone who sees everything says who else sees something', async () => {
  const tea = await track('Tea', kim);
  expect((await share('items', tea, true, kim)).json().error).toBe('cannot_change');
});

test('Shared before it was marked Just me but sent after, it isn’t Shared', async () => {
  const tea = await track('Tea');
  later(HOUR);
  await justMe('items', tea);
  await justMe('items', tea, false);
  await share('items', tea, true, alex, 600);
  expect(await kimSees()).toEqual([]);
  await share('items', tea);
  expect(await kimSees()).toEqual(['Tea']);
});

test('a Topic stops being Shared whatever its capitals', async () => {
  await topic('items', await track('Tea'), 'Café');
  await ok('PUT', `/people/${kimsId}/topics`, alex, { topic: 'Café', value: true });
  expect(await kimSees()).toEqual(['Tea']);
  await ok('PUT', `/people/${kimsId}/topics`, alex, { topic: 'CAFÉ', value: false });
  expect(await kimSees()).toEqual([]);
});

test('Shared with them again, they are reminded again', async () => {
  const bins = await routine('Bins');
  await share('routines', bins);
  await at('2026-03-04', '19:00');
  await share('routines', bins, false);
  expect(await at('2026-03-04', '19:05')).toEqual(['kim: No longer due']);
  await share('routines', bins);
  expect(await at('2026-03-04', '19:10')).toEqual(['kim: Bins: tomorrow']);
});

test('two of one name seen by the same people because of a Topic count as two', async () => {
  await ok('PUT', `/people/${kimsId}/topics`, alex, { topic: 'House', value: true });
  for (const what of ['items', 'routines'] as const) {
    const add = () => (what === 'items' ? track('Tea') : routine('Bins'));
    const first = await add();
    await topic(what, first, 'House');
    await ok('PUT', `/${what}/${first}/removed`, alex, { ago: 0 });
    await topic(what, await add(), 'House');
    const fix = { about: first, fix: { kind: 'bringBack' }, ago: 0 };
    expect((await call('PUT', `/fixes/${uuid()}`, alex, fix)).json().error).toBe('name_used');
  }
});

test('sharing one thing never shows something removed that it was linked with', async () => {
  const [food, fern] = [await track('Fern food'), await routine('Fern feeding')];
  await uses(fern, food);
  await ok('PUT', `/routines/${fern}/removed`, alex, { ago: 0 });
  await share('items', food);
  expect(await kimSees()).toEqual(['Fern food']);
  expect(JSON.stringify(await ok('GET', '/history', kim))).not.toContain('Fern feeding');
  expect((await call('DELETE', `/routines/${fern}/removed`, kim)).statusCode).toBe(404);
});

test('what they removed can still stop being Shared, but not start', async () => {
  const [soap, tea] = [await track('Soap'), await track('Tea')];
  await share('items', soap);
  await ok('PUT', `/items/${soap}/removed`, kim, { ago: 0 });
  expect((await share('items', soap, false)).statusCode).toBe(200);
  later(8 * 24 * HOUR);
  expect((await call('GET', `/history?of=${soap}`, kim)).statusCode).toBe(404);
  await ok('PUT', `/items/${tea}/removed`, alex, { ago: 0 });
  expect((await share('items', tea)).statusCode).toBe(404);
});

test('Just me can be taken back though someone else has one of that name, unless the same people see both', async () => {
  const tea = await track('Tea');
  await track('Tea', kim);
  await justMe('items', tea);
  expect((await justMe('items', tea, false)).statusCode).toBe(200);
  await justMe('items', tea);
  await ok('PUT', `/people/${kimsId}/sees-all`, alex, { value: true });
  expect((await justMe('items', tea, false)).json().error).toBe('name_used');
});
