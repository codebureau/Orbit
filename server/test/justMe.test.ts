import type { FastifyInstance, RouteOptions } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything } from '../../shared/src/api.ts';
import { applyTo, type Change } from '../../shared/src/changes.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { setUp } from '../src/people.ts';
import type { Push } from '../src/push.ts';
import { clearReminders, planReminders, sendReminders } from '../src/reminders.ts';

// What someone marks Just me, nobody else can see, nor tell that it is there (ADR-0010).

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

test('something marked Just me is only there for whoever marked it, until it isn’t', async () => {
  const tea = await track('Tea');
  expect((await justMe('items', tea)).statusCode).toBe(200);
  const own = (await everything()).items[0];
  expect(own).toMatchObject({ name: 'Tea', justMe: true });
  expect(names(await everything(sam))).toEqual([]);
  expect((await ok('GET', '/history', sam)).happened).toEqual([]);
  await justMe('items', tea, false);
  expect(names(await everything(sam))).toEqual(['Tea']);
  expect((await everything()).items[0]).not.toHaveProperty('justMe');
});

test('someone who can invite people sees no more of it than anyone', async () => {
  await track('Tea', sam, { justMe: true });
  await routine('Bins', sam, { justMe: true });
  expect(names(await everything(alex))).toEqual([]);
  expect(names(await everything(sam))).toEqual(['Bins', 'Tea']);
});

/** Something of every kind that can be recorded, about things only Alex can see. */
async function everyKind() {
  const [item, regular] = [
    await track('Tea', alex, { justMe: true }),
    await routine('Bins', alex, { justMe: true }),
  ];
  const [low, order, held, check, photo, done, fix, alias] = Array.from({ length: 8 }, uuid);
  await ok('POST', `/items/${item}/running-low`, alex, { id: low, ago: 0 });
  await ok('POST', `/items/${item}/held-up`, alex, { id: held, until: '2026-03-20', ago: 0 });
  await ok('POST', `/items/${item}/supply`, alex, { id: check, days: 9, ago: 0 });
  await ok('POST', `/items/${item}/orders`, alex, { id: order, ago: 0 });
  await ok('PUT', `/items/${item}/photo`, alex, {
    id: photo,
    data: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64'),
    was: null,
    ago: 0,
  });
  await ok('POST', `/routines/${regular}/done`, alex, { id: done, on: '2026-03-05', ago: 0 });
  await ok('PUT', `/fixes/${fix}`, alex, {
    about: item,
    fix: { kind: 'rename', name: 'Rose tea' },
    ago: 0,
  });
  // Alex added it on two phones at once.
  await ok('POST', '/tracked', alex, { id: alias, name: 'Rose tea', ago: 0 });
  const row = db.prepare('SELECT part_id, version FROM routine_part').get();
  return { item, regular, low, order, held, check, photo, done, fix, alias, part: row?.part_id };
}

/** What each address needs, so that it is refused for what it is about and not for what was sent. */
const BODY = {
  ago: 0,
  value: null,
  days: 7,
  halves: 2,
  every: 1,
  unit: 'week',
  startsOn: '2026-03-05',
  daysBefore: 1,
  at: null,
  name: 'Mint tea',
  until: '2026-03-21',
  why: null,
  on: '2026-03-05',
  to: '2026-03-06',
  parts: null,
  everyone: true,
  daysAgo: 0,
  since: '2026-03-02',
  orders: 0,
  was: null,
  ifNone: true,
};

test('every address says there is no such thing, and changes nothing', async () => {
  const ids = await everyKind();
  const before = JSON.stringify(db.prepare('SELECT * FROM item').all());
  const about: Record<string, unknown[]> = {
    ':itemId': [ids.item, ids.alias],
    ':routineId': [ids.regular],
    ':thingId': [ids.item, ids.regular],
    ':lowId': [ids.low],
    ':orderId': [ids.order],
    ':heldId': [ids.held],
    ':checkId': [ids.check],
    ':photoId': [ids.photo],
    ':doneId': [ids.done],
  };
  let tried = 0;
  for (const { method, url } of routes) {
    const [, param] = url.match(/(:[a-z]+Id)/i) ?? [];
    if (!param || param === ':personId' || param === ':invitationId') continue;
    if (param === ':fixId') continue;
    expect(about, url).toHaveProperty(param);
    for (const id of about[param] ?? []) {
      const fill = (known: unknown) =>
        url
          .replace(param, String(known))
          .replace(/:(partId|portionId)/, uuid())
          .replace(':question', 'note')
          .replace(':what', 'supplier')
          .replace(':on', '2026-03-05');
      for (const extra of [{}, { value: true }, { value: 'never' }]) {
        const payload = { ...BODY, id: uuid(), version: uuid(), itemId: uuid(), ...extra };
        const given = method === 'GET' ? undefined : payload;
        const hidden = await call(method, fill(id), sam, given);
        const none = await call(method, fill(uuid()), sam, given);
        // Told only that there is no such thing, or that what was sent makes no sense for anything.
        expect(hidden.statusCode, `${method} ${url} ${hidden.body}`).toBeOneOf([400, 404]);
        if (hidden.statusCode === 400) expect(hidden.body).toBe(none.body);
        else expect(hidden.json()).toEqual({ error: 'not_found' });
        if (hidden.statusCode === 404) tried += 1;
      }
    }
  }
  // Enough of them got as far as looking for it.
  expect(tried).toBeGreaterThan(45);
  expect(JSON.stringify(db.prepare('SELECT * FROM item').all())).toBe(before);
});

test('nor can it be reached from what is sent, or by correcting it', async () => {
  const ids = await everyKind();
  const own = await routine('Compost', sam);
  expect((await uses(own, ids.item, sam)).statusCode).toBe(404);
  expect((await call('GET', `/history?of=${ids.item}`, sam)).statusCode).toBe(404);
  const fixes = [
    [ids.item, { kind: 'rename', name: 'Coal' }],
    [ids.item, { kind: 'bringBack' }],
    [ids.order, { kind: 'dates', orderedOn: '2026-03-01' }],
    [ids.low, { kind: 'notSo', what: 'low' }],
    [ids.regular, { kind: 'notDone', on: '2026-03-05' }],
  ] as const;
  for (const [about, fix] of fixes) {
    const reply = await call('PUT', `/fixes/${uuid()}`, sam, { about, fix, ago: 0 });
    expect(reply.statusCode, JSON.stringify(fix)).toBe(404);
  }
  expect((await call('DELETE', `/fixes/${ids.fix}`, sam, { ago: 0 })).statusCode).toBe(404);
  expect((await everything()).items[0]).toMatchObject({ name: 'Rose tea', id: ids.item });
});

test('everything and what has happened are the same for others with it as without', async () => {
  await track('Soap');
  await routine('Compost');
  const seen = async () => [await everything(sam), await ok('GET', '/history?most=99', sam)];
  const before = await seen();
  await everyKind();
  expect(await seen()).toEqual(before);
  // Whoever it is for has all of it.
  const { happened } = await ok('GET', '/history?most=99', alex);
  expect(happened.length).toBeGreaterThan(2);
});

test('a name is only used if whoever says it can see that', async () => {
  await track('Tea', alex, { justMe: true });
  await routine('Bins', alex, { justMe: true });
  // Not told, nor given Alex's.
  await track('Tea', sam);
  await routine('Bins', sam);
  const soap = await track('Soap', sam);
  await track('Mint tea', alex, { justMe: true });
  const rename = { about: soap, fix: { kind: 'rename', name: 'Mint tea' }, ago: 0 };
  await ok('PUT', `/fixes/${uuid()}`, sam, rename);
  expect(names(await everything(sam))).toEqual(['Bins', 'Mint tea', 'Tea']);
  expect((await everything(sam)).items.every(({ justMe }) => !justMe)).toBe(true);
});

test('something finished comes back, whatever else only someone else can see', async () => {
  const latch = await track('Gate latch', sam);
  await ok('PUT', `/items/${latch}/answers/kind`, sam, { value: 'service', ago: 0 });
  await ok('PUT', `/items/${latch}/answers/oneOff`, sam, { value: 1, ago: 0 });
  clock = sydney('2026-03-02', '08:00');
  const done = { id: uuid(), since: '2026-03-02', orders: 0, ago: 0 };
  await ok('POST', `/items/${latch}/got`, sam, done);
  await track('Gate latch', alex, { justMe: true });
  expect(names(await everything(sam))).toEqual([]);
  await ok('DELETE', `/orders/${done.id}/got`, sam, { ago: 0 });
  expect(names(await everything(sam))).toEqual(['Gate latch']);
});

test('it can’t be shown to everyone under a name they already see', async () => {
  const tea = await track('Tea', alex, { justMe: true });
  await track('tea', sam);
  expect((await justMe('items', tea, false)).json()).toEqual({ error: 'name_used' });
  expect(names(await everything(sam))).toEqual(['tea']);
});

test('only whoever marked it is reminded', async () => {
  const [tea, bins] = [await track('Tea'), await routine('Bins')];
  await ok('POST', `/items/${tea}/running-low`, alex, { id: uuid(), ago: 0 });
  await ok('PUT', `/items/${tea}/lead-time`, alex, { days: 3, ago: 0 });
  await justMe('items', tea);
  await justMe('routines', bins);
  const told = [
    ...(await at('2026-03-04', '19:00')),
    ...(await at('2026-03-06', '08:00')),
    ...(await at('2026-03-06', '18:00')),
  ];
  expect(told.length).toBeGreaterThan(1);
  expect(told.filter((one) => one.startsWith('sam'))).toEqual([]);
});

test('one already planned, or put off, says nothing once it is marked', async () => {
  const bins = await routine('Bins');
  await at('2026-03-04', '19:00');
  const { reminderId } = sent.find(({ to }) => to === 'sam')?.push ?? {};
  await call('POST', `/api/reminders/${reminderId}/later`, sam);
  await justMe('routines', bins);
  sent = [];
  await at('2026-03-04', '19:05');
  // What still shows on Sam's phone is quietly taken away.
  expect(sent.map(({ to, push }) => `${to}: ${push.title}`)).toEqual(['sam: No longer due']);
  expect(await at('2026-03-04', '21:00')).toEqual([]);
});

test('it can’t be taken from someone who has had something to do with it', async () => {
  const { people = [] } = await everything();
  const samId = people.find(({ name }) => name === 'Sam')?.id;
  const [soap, tea, bins, foil] = [
    await track('Soap', sam),
    await track('Tea'),
    await routine('Bins'),
    await track('Foil'),
  ];
  const lowId = uuid();
  await ok('POST', `/items/${tea}/running-low`, sam, { id: lowId, ago: 0 });
  await ok('POST', `/routines/${bins}/done`, sam, { id: uuid(), on: '2026-03-05', ago: 0 });
  await ok('PUT', `/items/${foil}/answers/assigned`, alex, { value: samId, ago: 0 });
  for (const [what, id] of [
    ['items', soap],
    ['items', tea],
    ['routines', bins],
    ['items', foil],
  ] as const) {
    const reply = await justMe(what, id);
    expect([reply.statusCode, reply.json()]).toEqual([400, { error: 'others_too' }]);
  }
  const others = (await everything()).items.filter((one) => one.others).map(({ name }) => name);
  expect(others).toEqual(['Soap', 'Tea']);
  expect(names(await everything(sam))).toHaveLength(4);
  // Undone, it was nothing to do with them after all.
  await ok('DELETE', `/running-low/${lowId}`, sam);
  expect((await justMe('items', tea)).statusCode).toBe(200);
  // Nor is it kept for someone who has gone.
  await call('DELETE', `/people/${samId}`, alex);
  expect((await justMe('routines', bins)).statusCode).toBe(200);
});

test('a Routine and what it uses are marked together, and only joined if both are', async () => {
  const [bins, tea, soap] = [await routine('Bins'), await track('Tea'), await track('Soap')];
  await uses(bins, tea);
  await justMe('items', tea);
  expect(names(await everything(sam))).toEqual(['Soap']);
  const apart = await uses(bins, soap);
  expect([apart.statusCode, apart.json()]).toEqual([400, { error: 'seen_apart' }]);
  await justMe('routines', bins, false);
  expect(names(await everything(sam))).toEqual(['Bins', 'Soap', 'Tea']);
  // Something else that uses it goes with it, and Sam has had something to do with that.
  const other = await routine('Compost', sam);
  await uses(other, tea, sam);
  expect((await justMe('routines', bins)).json()).toEqual({ error: 'others_too' });
});

test('added Just me, it is never taken for what everyone sees of that name', async () => {
  const [theirs, bins] = [await track('Ribbon', sam), await routine('Bins', sam)];
  const [mine, routineId] = [uuid(), uuid()];
  await ok('POST', '/tracked', alex, { id: mine, name: 'ribbon', justMe: true, ago: 0 });
  await ok('PUT', `/items/${mine}/answers/note`, alex, { value: 'A surprise', ago: 0 });
  await ok('POST', '/routines', alex, { id: routineId, name: 'Bins', justMe: true, ago: 0 });
  await ok('PUT', `/routines/${routineId}/note`, alex, { value: 'A surprise', ago: 0 });
  const low = { id: uuid(), name: 'Bins', lowId: uuid(), justMe: true, ago: 0 };
  await ok('POST', '/items', alex, low);
  expect(names(await everything(sam))).toEqual(['Bins', 'Ribbon']);
  expect(JSON.stringify(await everything(sam))).not.toContain('surprise');
  expect(names(await everything())).toEqual(['Bins', 'Bins', 'Bins', 'Ribbon', 'ribbon']);
  // Named again it is still theirs alone. Without saying so, it is what everyone sees.
  const [again, plain] = [uuid(), uuid()];
  await ok('POST', '/tracked', alex, { id: again, name: 'Ribbon', justMe: true, ago: 0 });
  await ok('POST', '/tracked', alex, { id: plain, name: 'Ribbon', ago: 0 });
  const means = db.prepare('SELECT real_id FROM same_as WHERE id = ?');
  expect([means.get(again)?.real_id, means.get(plain)?.real_id]).toEqual([mine, theirs]);
  // One removed comes back beside the other.
  await ok('PUT', `/items/${mine}/removed`, alex, { ago: 0 });
  await ok('PUT', `/routines/${routineId}/removed`, alex, { ago: 0 });
  await ok('DELETE', `/items/${mine}/removed`, alex);
  await ok('DELETE', `/routines/${routineId}/removed`, alex);
  expect(names(await everything())).toHaveLength(5);
  expect(bins).not.toBe(routineId);
});

test('what was said of something as Just me is refused if everyone sees it', async () => {
  const tea = await track('Tea');
  const say = (value: string, justMe = true) =>
    app.inject({
      method: 'PUT',
      url: `${home}/items/${tea}/answers/note`,
      headers: { cookie: alex, ...(justMe && { 'orbit-just-me': 'yes' }) },
      payload: { value, ago: 0 },
    });
  await ok('POST', `/items/${tea}/running-low`, sam, { id: uuid(), ago: 0 });
  expect((await justMe('items', tea)).json()).toEqual({ error: 'others_too' });
  const reply = await say('A hamper');
  expect([reply.statusCode, reply.json()]).toEqual([400, { error: 'seen_by_all' }]);
  expect(JSON.stringify(await everything(sam))).not.toContain('hamper');
  expect((await say('Two boxes', false)).statusCode).toBe(200);
  const soap = await track('Soap', alex, { justMe: true });
  const own = await app.inject({
    method: 'PUT',
    url: `${home}/items/${soap}/answers/note`,
    headers: { cookie: alex, 'orbit-just-me': 'yes' },
    payload: { value: 'Lavender', ago: 0 },
  });
  expect(own.statusCode).toBe(200);
});

test('a new name for it never reaches whoever was reminded before', async () => {
  const bins = await routine('Bins');
  expect(await at('2026-03-04', '19:00')).toHaveLength(2);
  await justMe('routines', bins);
  await ok('PUT', `/fixes/${uuid()}`, alex, {
    about: bins,
    fix: { kind: 'rename', name: 'Surprise cake' },
    ago: 0,
  });
  await at('2026-03-04', '19:05');
  const toSam = sent.filter(({ to }) => to === 'sam').map(({ push }) => push.title);
  expect(toSam.at(-1)).toBe('No longer due');
  expect(toSam.join()).not.toContain('cake');
});

test('what was removed is never shown or hidden with the rest, nor joined to it again', async () => {
  const [bins, tea, soap] = [await routine('Bins'), await track('Tea'), await track('Soap')];
  await uses(bins, tea, alex, 'Miso');
  await uses(bins, soap, alex, 'Tofu');
  await justMe('routines', bins);
  expect(names(await everything(sam))).toEqual([]);
  await ok('PUT', `/routines/${bins}/removed`, alex, { ago: 0 });
  // The phone can only say that this one goes, so only this one does.
  await justMe('items', tea, false);
  expect(names(await everything(sam))).toEqual(['Tea']);
  await ok('DELETE', `/routines/${bins}/removed`, alex);
  expect(names(await everything(sam))).toEqual(['Tea']);
  expect(names(await everything())).toEqual(['Bins', 'Soap', 'Tea']);
  const now = async () =>
    (await everything()).routines[0]?.portions?.flatMap((one) => (one.until ? [] : [one.itemId]));
  expect(await now()).toEqual([soap]);
  // The same if it is the other half that comes back, and by What has happened.
  await ok('PUT', `/items/${soap}/removed`, alex, { ago: 0 });
  await justMe('routines', bins, false);
  expect(names(await everything(sam))).toEqual(['Bins', 'Tea']);
  await ok('PUT', `/fixes/${uuid()}`, alex, { about: soap, fix: { kind: 'bringBack' }, ago: 0 });
  expect(names(await everything(sam))).toEqual(['Bins', 'Tea']);
  expect(await now()).toEqual([]);
  // Undone at once, with nothing said in between, it goes with it as before.
  await uses(bins, tea, alex, 'Miso');
  await ok('PUT', `/items/${tea}/removed`, alex, { ago: 0 });
  await ok('DELETE', `/items/${tea}/removed`, alex);
  expect(await now()).toEqual([tea]);
  // And by undoing its removal.
  await ok('PUT', `/items/${tea}/removed`, alex, { ago: 0 });
  await justMe('routines', bins);
  await ok('DELETE', `/items/${tea}/removed`, alex);
  expect(await now()).toEqual([]);
  // One still removed is left as it is, as it may match again by the time it is back.
  const foil = await track('Foil', alex, { justMe: true });
  await uses(bins, foil, alex, 'Miso');
  await ok('PUT', `/items/${foil}/removed`, alex, { ago: 0 });
  await justMe('routines', bins, false);
  await ok('PUT', `/routines/${bins}/removed`, alex, { ago: 0 });
  await ok('DELETE', `/routines/${bins}/removed`, alex);
  await justMe('routines', bins);
  await ok('DELETE', `/items/${foil}/removed`, alex);
  expect(await now()).toEqual([foil]);
});

test('nobody is left with two of one name just for them', async () => {
  await track('Tea', alex, { justMe: true });
  const shared = uuid();
  await ok('POST', '/tracked', alex, { id: shared, name: 'Tea 2', ago: 0 });
  await ok('PUT', `/fixes/${uuid()}`, alex, {
    about: shared,
    fix: { kind: 'rename', name: 'tea' },
    ago: 0,
  });
  expect((await justMe('items', shared)).json()).toEqual({ error: 'name_used' });
});

test('a late mark never leaves half of what goes together Just me', async () => {
  const [bins, tea] = [await routine('Bins'), await track('Tea')];
  clock = sydney('2026-03-02', '12:00');
  await justMe('routines', bins);
  await justMe('routines', bins, false);
  await uses(bins, tea);
  clock = sydney('2026-03-02', '12:10');
  expect((await justMe('items', tea, true, alex, 3600)).statusCode).toBe(200);
  expect(names(await everything(sam))).toEqual(['Bins', 'Tea']);
});

test('nobody is sent what it used to use', async () => {
  const [bins, tea] = [await routine('Bins'), await track('Tea')];
  const portion = uuid();
  await ok('PUT', `/routines/${bins}/portions/${portion}`, alex, {
    version: uuid(),
    name: null,
    itemId: tea,
    halves: 2,
    ago: 0,
  });
  clock = sydney('2026-03-06', '12:00');
  await ok('DELETE', `/routines/${bins}/portions/${portion}`, alex, { ago: 0 });
  await justMe('items', tea);
  expect(JSON.stringify(await everything(sam))).not.toContain(tea);
  expect(JSON.stringify(await everything())).toContain(portion);
});

test('it counts that someone else did the same, just after', async () => {
  const [tea, soap, bins] = [await track('Tea'), await track('Soap'), await routine('Bins')];
  const foil = await track('Foil');
  for (const by of [alex, sam]) {
    await ok('POST', `/items/${tea}/running-low`, by, { id: uuid(), ago: 0 });
    await ok('POST', `/items/${foil}/orders`, by, { id: uuid(), ago: 0 });
  }
  await track('Soap', sam);
  const { parts = [] } = (await everything(sam)).routines[0] ?? {};
  await ok('DELETE', `/routines/${bins}/parts/${parts[0]?.id}`, sam, { ago: 0 });
  for (const [what, id] of [
    ['items', tea],
    ['items', foil],
    ['items', soap],
    ['routines', bins],
  ] as const) {
    expect((await justMe(what, id)).json(), id).toEqual({ error: 'others_too' });
  }
});

test('an emoji someone else gave it counts until it is taken away', async () => {
  const bins = await routine('Bins');
  await ok('PUT', `/routines/${bins}/emoji`, sam, { value: '♻️', ago: 0 });
  expect((await justMe('routines', bins)).json()).toEqual({ error: 'others_too' });
  await ok('PUT', `/routines/${bins}/emoji`, sam, { value: null, ago: 0 });
  expect((await justMe('routines', bins)).statusCode).toBe(200);
});

test('what someone else took back doesn’t count', async () => {
  const bins = await routine('Bins');
  for (const value of ['By the gate', null]) {
    await ok('PUT', `/routines/${bins}/note`, sam, { value, ago: 0 });
  }
  expect((await justMe('routines', bins)).statusCode).toBe(200);
});

test('what was said later stands, whichever arrives first', async () => {
  const tea = await track('Tea');
  clock = sydney('2026-03-02', '12:00');
  await justMe('items', tea);
  await justMe('items', tea, false, alex, 3600);
  expect(names(await everything(sam))).toEqual([]);
  // Sent again, it is the same.
  expect((await justMe('items', tea)).statusCode).toBe(200);
});

test('someone who can only use things can’t mark any of them', async () => {
  const tea = await track('Tea');
  const { people = [] } = await everything();
  const samId = people.find(({ name }) => name === 'Sam')?.id;
  await call('PUT', `/people/${samId}/can-change`, alex, { value: false });
  expect((await justMe('items', tea, true, sam)).statusCode).toBe(403);
});

test('someone who can only use things can change and remove what only they see, and nothing else', async () => {
  const [tea, bins] = [await track('Tea'), await routine('Bins')];
  const oil = await track('Lantern oil', sam, { justMe: true });
  const filling = await routine('Lantern filling', sam, { justMe: true });
  const { people = [] } = await everything();
  const samId = people.find(({ name }) => name === 'Sam')?.id;
  await call('PUT', `/people/${samId}/can-change`, alex, { value: false });
  const before = await everything();
  const refused = async (...given: Parameters<typeof call>) => {
    const reply = await call(...given);
    expect([reply.statusCode, reply.json().error], given[1]).toEqual([403, 'cannot_change']);
  };
  const fix = (about: string, what: object, id = uuid()) =>
    [`/fixes/${id}`, sam, { about, fix: what, ago: 0 }] as const;

  // Set up, corrected, linked, taken away and brought back.
  await ok('PUT', `/items/${oil}/lead-time`, sam, { days: 3, ago: 0 });
  await ok('PUT', `/items/${oil}/answers/note`, sam, { value: 'Top shelf', ago: 0 });
  await ok('PUT', `/routines/${filling}/once/2026-03-05`, sam, {
    to: '2026-03-06',
    parts: null,
    ago: 0,
  });
  expect((await uses(filling, oil, sam)).statusCode).toBe(200);
  const renamed = uuid();
  await ok('PUT', ...fix(oil, { kind: 'rename', name: 'Lamp oil' }, renamed));
  expect((await everything(sam)).items.map(({ name }) => name)).toContain('Lamp oil');
  await ok('DELETE', `/fixes/${renamed}`, sam, { ago: 0 });
  await ok('PUT', `/items/${oil}/removed`, sam, { ago: 0 });
  expect(names(await everything(sam))).toEqual(['Bins', 'Lantern filling', 'Tea']);
  await ok('PUT', ...fix(oil, { kind: 'bringBack' }));
  await ok('PUT', `/routines/${filling}/removed`, sam, { ago: 0 });
  await ok('DELETE', `/routines/${filling}/removed`, sam);
  expect((await everything(sam)).items.find(({ id }) => id === oil)).toMatchObject({
    leadDays: 3,
    note: 'Top shelf',
  });

  // Showing it to everyone, or adding anything, is for someone who can change things.
  for (const [what, id] of [
    ['items', oil],
    ['routines', filling],
  ] as const) {
    const reply = await justMe(what, id, false, sam);
    expect(reply.statusCode).toBe(403);
  }
  // Whatever of theirs is named with it.
  const naming = { justMe: true, also: oil, ago: 0 };
  await refused('POST', '/tracked', sam, { id: uuid(), name: 'Ribbon', ...naming });
  await refused('POST', '/tracked', sam, { id: uuid(), name: oil, ago: 0 });
  await refused('POST', '/routines', sam, { id: uuid(), name: 'Ribbon', ...naming });
  await refused('PUT', `/items/${tea}/lead-time`, sam, { days: 3, also: oil, ago: 0 });
  await refused('PUT', `/items/${tea}/removed`, sam, { ago: 0 });
  await refused('PUT', `/items/${uuid()}/lead-time`, sam, { days: 3, also: oil, ago: 0 });
  await refused('PUT', `/routines/${bins}/note`, sam, { value: oil, ago: 0 });
  await refused('PUT', ...fix(tea, { kind: 'rename', name: 'Lantern tea' }));
  expect((await uses(filling, tea, sam)).statusCode).toBe(403);
  expect((await uses(bins, oil, sam)).statusCode).toBe(403);
  expect(await everything()).toEqual(before);
  expect(names(await everything(sam))).toEqual(['Bins', 'Lantern filling', 'Lantern oil', 'Tea']);
  // Alex, who can change things, still can't tell it is there.
  expect((await call('PUT', `/items/${oil}/removed`, alex, { ago: 0 })).statusCode).toBe(404);
});

test('someone who can only use things can’t change what everyone sees by moving a day of their own', async () => {
  const [litter, litterDay, own] = [
    await track('Cat litter'),
    await routine('Litter day', sam),
    await routine('Lantern filling', sam, { justMe: true }),
  ];
  await ok('POST', `/items/${litter}/count`, alex, { id: uuid(), halves: 40, ago: 0 });
  const portion = uuid();
  await ok('PUT', `/routines/${litterDay}/portions/${portion}`, sam, {
    version: uuid(),
    name: null,
    itemId: litter,
    halves: 2,
    ago: 0,
  });
  clock = sydney('2026-03-06', '09:00');
  await ok('DELETE', `/routines/${litterDay}/portions/${portion}`, sam, { ago: 0 });
  await ok('PUT', `/routines/${litterDay}/just-me`, sam, { value: true, ago: 0 });
  const { people = [] } = await everything();
  const samId = people.find(({ name }) => name === 'Sam')?.id;
  await call('PUT', `/people/${samId}/can-change`, alex, { value: false });
  const before = await everything();
  const move = (id: string) =>
    call('PUT', `/routines/${id}/once/2026-03-05`, sam, { to: '2026-03-07', parts: null, ago: 0 });
  expect((await move(litterDay)).statusCode).toBe(403);
  expect(await everything()).toEqual(before);
  expect((await move(own)).statusCode).toBe(200);
});

test('a new id can’t be used to tell whether something only someone else sees is there', async () => {
  const filling = await routine('Lantern filling', sam, { justMe: true });
  const oil = await track('Lantern oil', sam, { justMe: true });
  await uses(filling, oil, sam);
  const kept = db
    .prepare(
      `SELECT part_id AS id FROM routine_part UNION SELECT version FROM routine_part
       UNION SELECT portion_id FROM routine_portion UNION SELECT version FROM routine_portion`,
    )
    .all();
  expect(kept).toHaveLength(4);
  for (const id of [filling, oil, ...kept.map((one) => String(one.id))]) {
    const reply = await call('POST', '/tracked', alex, { id, name: 'Soap', ago: 0 });
    expect([reply.statusCode, reply.json()]).toEqual([404, { error: 'not_found' }]);
  }
});

test('an Item that turns out to be a Routine is only gone once that is there', async () => {
  const oil = await track('Lantern oil', sam, { justMe: true });
  const { people = [] } = await everything();
  const samId = people.find(({ name }) => name === 'Sam')?.id;
  const may = (value: boolean) => call('PUT', `/people/${samId}/can-change`, alex, { value });
  await may(false);
  const given = { id: uuid(), name: 'Lantern oil', justMe: true, insteadOf: oil, ago: 0 };
  expect((await call('POST', '/routines', sam, given)).statusCode).toBe(403);
  expect((await everything(sam)).items.map(({ id }) => id)).toEqual([oil]);
  await may(true);
  await ok('POST', '/routines', sam, given);
  const now = await everything(sam);
  expect([now.items, now.routines.map(({ id }) => id)]).toEqual([[], [given.id]]);
  // Brought back since, and then sent again because the answer was lost.
  await ok('DELETE', `/items/${oil}/removed`, sam);
  await ok('POST', '/routines', sam, given);
  expect((await everything(sam)).items.map(({ id }) => id)).toEqual([oil]);
  // Nobody can be rid of what they can't see.
  const theirs = { ...given, id: uuid(), name: 'Pond care', justMe: undefined };
  expect((await call('POST', '/routines', alex, theirs)).statusCode).toBe(404);
  expect((await everything(sam)).items).toHaveLength(1);
});

test('the phone works out the same as the server', async () => {
  const [bins, tea] = [await routine('Bins'), await track('Tea')];
  await uses(bins, tea);
  let phone = await everything();
  const both = async (change: object, server: Promise<Everything>) => {
    phone = applyTo(phone, { id: 'c', at: clock.getTime(), ...change } as Change, zone);
    // Two of one name are in the order of their ids.
    const by = (one: { id: string; name: string }, other: { id: string; name: string }) =>
      one.name.localeCompare(other.name) || (one.id < other.id ? -1 : 1);
    phone = { ...phone, items: [...phone.items].sort(by), routines: [...phone.routines].sort(by) };
    expect(await server).toEqual(phone);
  };
  const said = async (...given: Parameters<typeof justMe>) => (await justMe(...given)).json();
  await both({ kind: 'justMe', itemId: tea, value: true }, said('items', tea));
  await both({ kind: 'justMe', routineId: bins, value: false }, said('routines', bins, false));
  const shared = uuid();
  await both(
    { kind: 'track', itemId: shared, name: 'Soap' },
    ok('POST', '/tracked', alex, { id: shared, name: 'Soap', ago: 0 }),
  );
  const [soap, compost] = [uuid(), uuid()];
  await both(
    { kind: 'track', itemId: soap, name: 'Soap', justMe: true },
    ok('POST', '/tracked', alex, { id: soap, name: 'Soap', justMe: true, ago: 0 }),
  );
  await both(
    { kind: 'addRoutine', routineId: compost, name: 'Compost', justMe: true },
    ok('POST', '/routines', alex, { id: compost, name: 'Compost', justMe: true, ago: 0 }),
  );
  const care = uuid();
  await both(
    { kind: 'addRoutine', routineId: care, name: 'Soap', insteadOf: shared },
    ok('POST', '/routines', alex, { id: care, name: 'Soap', insteadOf: shared, ago: 0 }),
  );
});
