import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything, Session } from '../../shared/src/api.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { setUp } from '../src/people.ts';
import type { Push } from '../src/push.ts';
import { clearReminders, planReminders, sendReminders } from '../src/reminders.ts';

// Hearing what others did, and what they gave you (ADR-0011).

const zone = 'Australia/Sydney';
const keys = { p256dh: 'k'.repeat(87), auth: 'a'.repeat(22) };

let db: Db;
let app: FastifyInstance;
let clock: Date;
let alex: string;
let sam: string;
/** Their ids. */
let ids: { alex: string; sam: string };
let home: string;
let sent: { to: string; push: Push }[];

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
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
const everything = async (): Promise<Everything> => ok('GET', '/items', alex);
const sydney = (day: string, time: string) => new Date(`${day}T${time}:00+11:00`);

beforeEach(async () => {
  clock = sydney('2026-03-02', '07:00'); // Monday
  sent = [];
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock, send });
  const token = setUp(
    db,
    { personName: 'Alex', householdName: 'Sample House', timeZone: zone },
    clock,
  );
  alex = `orbit_device=${token}`;
  home = `/api/households/${db.prepare('SELECT id FROM household').get()?.id}`;
  sam = await joins('Sam');
  const { people = [] } = await everything();
  const idOf = (name: string) => people.find((one) => one.name === name)?.id ?? '';
  ids = { alex: idOf('Alex'), sam: idOf('Sam') };
  for (const [name, cookie] of [
    ['alex', alex],
    ['sam', sam],
  ] as const) {
    const endpoint = `https://fcm.googleapis.com/fcm/send/${name}`;
    expect((await call('PUT', '/api/push', cookie, { endpoint, ...keys })).statusCode).toBeLessThan(
      300,
    );
  }
});

afterEach(async () => {
  await app.close();
  db.close();
});

async function joins(name: string): Promise<string> {
  const { code } = await ok('POST', '/invitations', alex, { name });
  const reply = await call('POST', '/api/devices', undefined, { code });
  const cookie = String(reply.headers['set-cookie']).split(';')[0] ?? '';
  await call('GET', '/api/session', cookie);
  return cookie;
}

/** What arrives if the server checks at this time: whose phone, then what it says. */
async function at(day: string, time: string) {
  clock = sydney(day, time);
  const before = sent.length;
  planReminders(db, clock);
  await sendReminders(db, () => clock, send);
  await clearReminders(db, () => clock, send);
  return sent
    .slice(before)
    .map(({ to, push }) => `${to}: ${push.title}`)
    .sort();
}

/** Reported now, lasting a week, with a 3-day Lead time: Act by Friday the 6th. */
async function low(name: string): Promise<string> {
  const [id, lowId] = [uuid(), uuid()];
  await ok('POST', '/items', alex, { id, name, lowId, ago: 0 });
  await ok('PUT', `/items/${id}/lead-time`, alex, { days: 3, ago: 0 });
  await ok('PUT', `/running-low/${lowId}/lasts`, alex, { days: 7, ago: 0 });
  return id;
}
const answer = (id: string, question: string, value: unknown, by = alex, ago = 0) =>
  ok('PUT', `/items/${id}/answers/${question}`, by, { value, ago });

/** Every Thursday from the 5th, with its own time the evening before. */
async function bins(at: string | null = '19:00', name = 'Bins'): Promise<string> {
  const id = uuid();
  await ok('POST', '/routines', alex, { id, name, ago: 0 });
  await ok('PUT', `/routines/${id}/parts/${uuid()}`, alex, {
    version: uuid(),
    name: null,
    every: 1,
    unit: 'week',
    startsOn: '2026-03-05',
    ago: 0,
  });
  await ok('PUT', `/routines/${id}/reminder`, alex, { daysBefore: 1, at, ago: 0 });
  await ok('PUT', `/routines/${id}/cut-off`, alex, { value: '10:00', ago: 0 });
  return id;
}
const assign = (id: string, value: string | null, by = alex, ago = 0) =>
  ok('PUT', `/routines/${id}/assigned`, by, { value, ago });

/** The same, a minute at a time, so that everything has settled. */
async function by(day: string, from: string, minutes: number) {
  const all: string[] = [];
  const start = sydney(day, from).getTime();
  for (let minute = 0; minute <= minutes; minute++) {
    const time = new Date(start + minute * 60_000);
    const local = new Date(time.getTime() + 11 * 3_600_000).toISOString().slice(11, 16);
    all.push(...(await at(day, local)));
  }
  return all;
}
const told = (name: string) => sent.filter(({ to }) => to === name).map(({ push }) => push.title);
const last = () => sent.at(-1)?.push;
const got = (id: string, who = sam, ago = 0, given = uuid()) =>
  ok('POST', `/items/${id}/got`, who, { id: given, since: '2026-03-02', orders: 0, ago });
const order = async (id: string, who = sam, ago = 0) => {
  const orderId = uuid();
  await ok('POST', `/items/${id}/orders`, who, { id: orderId, ago });
  return orderId;
};
const assignItem = (id: string, value: string | null, by = alex) =>
  answer(id, 'assigned', value, by);
const did = async (id: string, on: string, who = sam, ago = 0) => {
  const doneId = uuid();
  await ok('POST', `/routines/${id}/done`, who, { id: doneId, on, ago });
  return doneId;
};
/** Added with nothing said about it, so it needs nobody. */
async function tracked(name: string, who = alex): Promise<string> {
  const id = uuid();
  await ok('POST', '/tracked', who, { id, name, ago: 0 });
  return id;
}
/** Low, and said so by Sam, so Alex only sees that it needs someone. */
async function lowBySam(name: string): Promise<string> {
  const id = await tracked(name);
  await ok('POST', `/items/${id}/running-low`, sam, { id: uuid(), ago: 0 });
  return id;
}

test('someone else getting what showed as needing you is told, silently, once', async () => {
  const id = await lowBySam('Cat litter');
  await at('2026-03-02', '09:00');
  await got(id);
  expect(await by('2026-03-02', '09:01', 1)).toEqual([]);
  expect(await at('2026-03-02', '09:03')).toEqual(['alex: Sam got Cat litter']);
  expect(last()).toMatchObject({ body: '', silent: true });
  expect(last()).not.toHaveProperty('reminderId');
  expect(await by('2026-03-02', '09:04', 20)).toEqual([]);
  // The next time is news again.
  await ok('POST', `/items/${id}/running-low`, sam, { id: uuid(), ago: 0 });
  await at('2026-03-02', '10:00');
  await order(id);
  expect(await by('2026-03-02', '10:01', 5)).toEqual(['alex: Sam ordered Cat litter']);
  // On its way needs nobody, so its arrival isn't news.
  await ok('PUT', `/orders/${(await everything()).items[0]?.order?.id}/arrived`, sam, {
    daysAgo: 0,
    ago: 0,
  });
  expect(await by('2026-03-02', '10:10', 5)).toEqual([]);
});

test('what an estimate had brought up counts, and what needed nobody doesn’t', async () => {
  const [soon, fine] = [await tracked('Tea'), await tracked('Soap')];
  for (const [id, days] of [
    [soon, 7],
    [fine, 90],
  ] as const) {
    await ok('PUT', `/items/${id}/lead-time`, alex, { days: 3, ago: 0 });
    await ok('PUT', `/items/${id}/answers/orderLasts`, alex, { value: days, ago: 0 });
    await ok('POST', `/items/${id}/supply`, alex, { id: uuid(), days, ago: 0 });
  }
  expect((await everything()).items.every(({ supply }) => supply)).toBe(true);
  await at('2026-03-02', '09:00');
  await order(soon);
  await order(fine);
  expect(await by('2026-03-02', '09:01', 5)).toEqual(['alex: Sam ordered Tea']);
});

test('undone within two minutes, nothing is sent, and it is still news if done after all', async () => {
  const id = await lowBySam('Tea');
  await at('2026-03-02', '09:00');
  const orderId = await order(id);
  await at('2026-03-02', '09:01');
  await ok('DELETE', `/orders/${orderId}`, sam, { everyone: false, ago: 0 });
  expect(await by('2026-03-02', '09:02', 10)).toEqual([]);
  await got(id);
  expect(await by('2026-03-02', '09:13', 5)).toEqual(['alex: Sam got Tea']);
});

test('one undone, or hidden, between being decided and being sent isn’t told', async () => {
  const id = await lowBySam('Tea');
  await at('2026-03-02', '09:00');
  const orderId = await order(id);
  await at('2026-03-02', '09:01');
  clock = sydney('2026-03-02', '09:04');
  planReminders(db, clock);
  await ok('DELETE', `/orders/${orderId}`, sam, { everyone: false, ago: 0 });
  await sendReminders(db, () => clock, send);
  expect(told('alex')).toEqual([]);
});

test('whatever they do meanwhile is in the same one, but not for ever', async () => {
  const names = ['Tea', 'Soap', 'Foil', 'Twine'];
  const items = [];
  for (const name of names) items.push(await lowBySam(name));
  const routine = await bins(null);
  await at('2026-03-05', '09:00'); // Thursday
  sent = [];
  const [tea = '', soap = '', foil = '', twine = ''] = items;
  await got(tea);
  await at('2026-03-05', '09:01');
  await got(soap);
  await did(routine, '2026-03-05');
  expect(await by('2026-03-05', '09:02', 1)).toEqual([]);
  expect(await at('2026-03-05', '09:04')).toEqual(['alex: Sam got Tea and Soap, and did Bins']);
  // One every minute and a half would otherwise keep it waiting.
  await got(foil);
  await at('2026-03-05', '09:10');
  for (const time of ['09:11', '09:13', '09:14', '09:16', '09:17', '09:19']) {
    const id = await tracked(`Ribbon ${time.replace(':', '')}`);
    await assignItem(id, ids.alex, alex);
    await at('2026-03-05', time);
    await got(id);
  }
  expect(told('alex')).toHaveLength(1);
  const [next] = await at('2026-03-05', '09:20');
  expect(next).toMatch(/^alex: Sam dealt with \d things$/);
  expect(last()?.body).toMatch(/^Got Foil, /);
  expect((await everything()).items.find(({ id }) => id === twine)?.low).not.toBeNull();
});

test('nothing is told of your own, even if someone else did it too', async () => {
  const [tea, routine] = [await lowBySam('Tea'), await bins(null)];
  await at('2026-03-05', '09:00');
  sent = [];
  await got(tea, alex);
  await did(routine, '2026-03-05');
  await did(routine, '2026-03-05', alex);
  expect(await by('2026-03-05', '09:01', 6)).toEqual(['sam: Alex got Tea']);
});

test('what is someone else’s job is theirs, unless you said it was low or were nudged', async () => {
  const [tea, soap, foil] = [await lowBySam('Tea'), await tracked('Soap'), await low('Foil')];
  await ok('POST', `/items/${soap}/running-low`, alex, { id: uuid(), ago: 0 });
  for (const id of [tea, soap, foil]) await assignItem(id, ids.sam, sam);
  await at('2026-03-02', '09:00');
  await got(tea);
  await got(soap);
  expect(await by('2026-03-02', '09:01', 5)).toEqual(['alex: Sam got Soap']);
  // Reported by nobody, but its last day was told to everyone.
  db.prepare('UPDATE running_low SET reported_by = ? WHERE item_id = ?').run(ids.sam, foil);
  expect(await at('2026-03-06', '18:00')).toContain('alex: Last day for Foil');
  await order(foil);
  expect(await by('2026-03-06', '18:01', 5)).toEqual(['alex: Sam ordered Foil']);
});

test('what is yours is told whenever it is dealt with', async () => {
  const [tea, routine] = [await tracked('Tea'), await bins(null)];
  await assignItem(tea, ids.alex, alex);
  await assign(routine, ids.alex);
  await at('2026-03-02', '09:00');
  const orderId = await order(tea);
  await did(routine, '2026-03-05');
  expect(await by('2026-03-02', '09:01', 5)).toEqual(['alex: Sam ordered Tea and did Bins']);
  await ok('PUT', `/orders/${orderId}/arrived`, sam, { daysAgo: 0, ago: 0 });
  expect(await by('2026-03-02', '10:00', 5)).toEqual(['alex: Sam got Tea']);
});

test('a reminder still on the phone says who did it, and nothing else is sent there', async () => {
  const id = await bins();
  expect(await at('2026-03-04', '19:00')).toEqual(['alex: Bins: tomorrow', 'sam: Bins: tomorrow']);
  clock = sydney('2026-03-04', '19:05');
  await did(id, '2026-03-05');
  expect(await by('2026-03-04', '19:06', 10)).toEqual([
    'alex: Bins: done by Sam',
    'sam: Bins: done',
  ]);
});

test('on a phone it had been dismissed from, it is told', async () => {
  const id = await bins();
  await at('2026-03-04', '19:00');
  const push = sent.find(({ to }) => to === 'alex')?.push;
  await call('POST', `/api/reminders/${push?.reminderId}/gone`, alex);
  await did(id, '2026-03-05');
  expect(await by('2026-03-04', '19:06', 10)).toEqual(['sam: Bins: done', 'alex: Sam did Bins']);
});

test('what arrives over four hours late isn’t told, and what arrives sooner is', async () => {
  const [tea, soap] = [await lowBySam('Tea'), await lowBySam('Soap')];
  await at('2026-03-03', '15:00');
  sent = [];
  await got(tea, sam, 4 * 3600 + 60);
  await got(soap, sam, 3 * 3600);
  expect(await by('2026-03-03', '15:01', 5)).toEqual(['alex: Sam got Soap']);
});

test('what only someone else sees is never told of', async () => {
  const id = uuid();
  await ok('POST', '/tracked', sam, { id, name: 'Ribbon', justMe: true, ago: 0 });
  await ok('POST', `/items/${id}/running-low`, sam, { id: uuid(), ago: 0 });
  await at('2026-03-02', '09:00');
  await got(id);
  expect(await by('2026-03-02', '09:01', 5)).toEqual([]);
});

test('a service is booked and done, and a One-off is told though it has gone', async () => {
  const [clean, door] = [await lowBySam('Window clean'), await lowBySam('Gate latch')];
  for (const id of [clean, door]) await answer(id, 'kind', 'service');
  await answer(door, 'oneOff', 1);
  await at('2026-03-02', '09:00');
  await order(clean);
  await got(door);
  expect((await everything()).items.map(({ name }) => name)).toEqual(['Window clean']);
  expect(await by('2026-03-02', '09:01', 5)).toEqual([
    'alex: Sam did Gate latch and booked Window clean',
  ]);
});

test('given something, you are told, with a sound, and whether it is just this once', async () => {
  const [tea, routine] = [await tracked('Tea'), await bins(null)];
  await assignItem(tea, ids.alex, sam);
  await assign(routine, ids.alex, sam);
  expect(await by('2026-03-02', '09:00', 1)).toEqual([]);
  expect(await by('2026-03-02', '09:02', 8)).toEqual(['alex: Sam gave you Tea and Bins']);
  expect(last()).toMatchObject({ body: '' });
  expect(last()).not.toHaveProperty('silent');
  await ok('PUT', `/routines/${routine}/assigned/2026-03-05`, alex, { value: ids.sam, ago: 0 });
  expect(await by('2026-03-02', '10:00', 5)).toEqual(['sam: Alex gave you Bins']);
  expect(last()?.body).toBe('Just this once.');
  // Back to whose it usually is.
  await did(routine, '2026-03-05');
  expect(await by('2026-03-05', '11:00', 5)).not.toContain('alex: Sam gave you Bins');
});

test('taking something on yourself, or having it taken back at once, tells nobody', async () => {
  const [tea, soap] = [await tracked('Tea'), await tracked('Soap')];
  await assignItem(tea, ids.alex, alex);
  await assignItem(soap, ids.alex, sam);
  await at('2026-03-02', '09:00');
  await assignItem(soap, null, sam);
  expect(await by('2026-03-02', '09:01', 5)).toEqual([]);
  // Saying again what is so already is no news.
  await assignItem(tea, ids.alex, sam);
  expect(await by('2026-03-02', '09:10', 5)).toEqual([]);
});

test('given a linked pair, you are told once', async () => {
  const [item, routine] = [await tracked('Lantern oil'), await bins(null, 'Lantern filling')];
  await ok('PUT', `/routines/${routine}/portions/${uuid()}`, alex, {
    version: uuid(),
    name: null,
    itemId: item,
    halves: 2,
    ago: 0,
  });
  await assignItem(item, ids.alex, sam);
  await assign(routine, ids.alex, sam);
  // Both were said, though saying either is enough.
  expect(await by('2026-03-02', '09:00', 5)).toEqual([
    expect.stringMatching(/^alex: Sam gave you Lantern (oil|filling)$/),
  ]);
});

test('each has its own switch, for that Person alone', async () => {
  const [tea, soap] = [await lowBySam('Tea'), await tracked('Soap')];
  await ok('PUT', '/hears-dealt', alex, { value: false });
  await at('2026-03-02', '09:00');
  await got(tea);
  await assignItem(soap, ids.alex, sam);
  expect(await by('2026-03-02', '09:01', 5)).toEqual(['alex: Sam gave you Soap']);
  await ok('PUT', '/hears-dealt', alex, { value: true });
  await ok('PUT', '/hears-given', alex, { value: false });
  // What was done while it was off stays unsaid.
  expect(await by('2026-03-02', '09:10', 5)).toEqual([]);
  await assignItem(soap, null, sam);
  await at('2026-03-02', '09:20');
  await assignItem(soap, ids.alex, sam);
  await ok('POST', `/items/${tea}/running-low`, sam, { id: uuid(), ago: 0 });
  await at('2026-03-02', '09:21');
  await got(tea);
  expect(await by('2026-03-02', '09:22', 5)).toEqual(['alex: Sam got Tea']);
  const session: Session = await ok('GET', '/api/session', alex);
  if (session.state !== 'signed_in') throw new Error('Signed out');
  expect(session.households[0]).toMatchObject({ hearsDealt: true, hearsGiven: false });
});

test('after an update, nothing done or given before it is told', async () => {
  const [tea, soap] = [await lowBySam('Tea'), await tracked('Soap')];
  await got(tea);
  await assignItem(soap, ids.alex, sam);
  expect(await by('2026-03-02', '13:00', 5)).toEqual([]);
});

test('if the phone can’t be reached at once, it still comes, once', async () => {
  const id = await lowBySam('Tea');
  await at('2026-03-02', '09:00');
  await got(id);
  await at('2026-03-02', '09:01');
  clock = sydney('2026-03-02', '09:04');
  planReminders(db, clock);
  await sendReminders(
    db,
    () => clock,
    async () => 'failed',
  );
  expect(await by('2026-03-02', '09:05', 5)).toEqual(['alex: Sam got Tea']);
});

test('someone who leaves is told nothing, and nothing stands in the way of coming back', async () => {
  const id = await lowBySam('Tea');
  await at('2026-03-02', '09:00');
  await got(id, alex);
  await at('2026-03-02', '09:01');
  await call('DELETE', `/people/${ids.sam}`, sam);
  expect(await by('2026-03-02', '09:02', 5)).toEqual([]);
  expect(db.prepare('SELECT count(*) AS n FROM watched WHERE person_id = ?').get(ids.sam)?.n).toBe(
    0,
  );
});

test('if more was done before it could be sent, only the last of it is told', async () => {
  const id = await tracked('Tea');
  await assignItem(id, ids.alex, alex);
  await at('2026-03-02', '09:00');
  const orderId = await order(id);
  await at('2026-03-02', '09:01');
  clock = sydney('2026-03-02', '09:04');
  planReminders(db, clock);
  await sendReminders(
    db,
    () => clock,
    async () => 'failed',
  );
  await ok('PUT', `/orders/${orderId}/arrived`, sam, { daysAgo: 0, ago: 0 });
  expect(await by('2026-03-02', '09:05', 5)).toEqual(['alex: Sam got Tea']);
});

test('taken back and given again is news again', async () => {
  const id = await tracked('Tea');
  await assignItem(id, ids.alex, sam);
  expect(await by('2026-03-02', '09:00', 5)).toEqual(['alex: Sam gave you Tea']);
  await assignItem(id, null, sam);
  await at('2026-03-02', '09:10');
  await assignItem(id, ids.alex, sam);
  expect(await by('2026-03-02', '09:11', 5)).toEqual(['alex: Sam gave you Tea']);
});

test('what was done before it became yours isn’t told', async () => {
  const id = await tracked('Tea');
  await got(id);
  await assignItem(id, ids.alex, alex);
  expect(await by('2026-03-02', '09:00', 5)).toEqual([]);
});
