import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Everything, Session } from '../../shared/src/api.ts';
import { applyTo, type Change } from '../../shared/src/changes.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { setUp } from '../src/people.ts';
import type { Push } from '../src/push.ts';
import { clearReminders, planReminders, sendReminders } from '../src/reminders.ts';

// Who does something, and so who is reminded (ADR-0010).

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

test('only whoever has taken it on is told in the morning, and everyone on its last day', async () => {
  const tea = await low('Tea');
  await low('Soap');
  await answer(tea, 'assigned', ids.sam);
  expect(await at('2026-03-02', '08:00')).toEqual([
    'alex: Soap: order by Friday',
    'sam: 2 things need you',
  ]);
  expect(await at('2026-03-06', '18:00')).toEqual([
    'alex: Last day for Soap',
    'alex: Last day for Tea',
    'sam: Last day for Soap',
    'sam: Last day for Tea',
  ]);
  const body = (to: string) =>
    sent.find((one) => one.to === to && one.push.title === 'Last day for Tea')?.push.body;
  expect(body('alex')).toMatch(/\. Sam was doing this\.$/);
  expect(body('sam')).not.toMatch(/was doing/);
});

test('either switch keeps the last day to whoever has taken it on', async () => {
  const [tea, soap] = [await low('Tea'), await low('Soap')];
  await answer(tea, 'assigned', ids.sam);
  await answer(soap, 'assigned', ids.alex);
  await answer(tea, 'othersToo', 'no');
  expect(await ok('PUT', '/hears-others', sam, { value: false })).toEqual({ value: false });
  expect(await at('2026-03-06', '18:00')).toEqual([
    'alex: Last day for Soap',
    'sam: Last day for Tea',
  ]);
  // Turned off, what is for anyone still reaches them.
  const session = (await call('GET', '/api/session', sam)).json() as Session;
  expect(session.state === 'signed_in' && session.households[0]?.hearsOthers).toBe(false);
});

test('a switch still says who is told, however late it was turned off', async () => {
  const tea = await low('Tea');
  await answer(tea, 'assigned', ids.sam);
  clock = sydney('2026-03-06', '18:00');
  planReminders(db, clock);
  await ok('PUT', '/hears-others', alex, { value: false });
  await sendReminders(db, () => clock, send);
  expect(sent.map(({ to }) => to)).toEqual(['sam']);
});

test('one that is for anyone again reminds everyone', async () => {
  const tea = await low('Tea');
  await answer(tea, 'assigned', ids.sam);
  await answer(tea, 'assigned', null);
  expect(await at('2026-03-02', '08:00')).toHaveLength(2);
});

test('only whoever has taken it on is asked whether an order has arrived', async () => {
  const tea = await low('Tea');
  await answer(tea, 'assigned', ids.sam);
  await ok('POST', `/items/${tea}/orders`, sam, { id: uuid(), ago: 0 });
  const arrived: string[] = [];
  for (const day of ['04', '05', '06', '07', '08', '09']) {
    arrived.push(...(await at(`2026-03-${day}`, '08:00')));
  }
  expect(arrived).toHaveLength(1);
  expect(arrived[0]).toMatch(/^sam: Tea/);
  // Handed over, it is asked of someone who hasn't been.
  await answer(tea, 'assigned', ids.alex);
  expect(await at('2026-03-10', '08:00')).toEqual([expect.stringMatching(/^alex: Tea/)]);
});

test('a Routine at its own time reminds only whoever has taken it on', async () => {
  const id = await bins();
  await assign(id, ids.sam);
  expect(await at('2026-03-04', '19:00')).toEqual(['sam: Bins: tomorrow']);
  // Nothing is kept for anyone else, however often it looks.
  await at('2026-03-04', '19:01');
  expect(db.prepare('SELECT person_id AS id FROM reminder').all()).toEqual([{ id: ids.sam }]);
  // Its Cut-off passes, and nobody else hears of it.
  expect(await at('2026-03-05', '09:59')).toEqual([]);
});

test('the same in the summary', async () => {
  const id = await bins(null);
  await assign(id, ids.sam);
  expect(await at('2026-03-04', '08:00')).toEqual(['sam: Bins: tomorrow']);
});

test('taken on after its reminder, it is replaced for everyone else', async () => {
  const id = await bins();
  expect(await at('2026-03-04', '19:00')).toHaveLength(2);
  clock = sydney('2026-03-04', '19:05');
  await assign(id, ids.sam, sam);
  // In case it is undone.
  expect(await at('2026-03-04', '19:05')).toEqual([]);
  expect(await at('2026-03-04', '19:06')).toEqual(['alex: Bins: Sam is doing this']);
  expect(sent.at(-1)?.push.over).toBe(true);
  expect(await at('2026-03-04', '19:07')).toEqual([]);
});

test('given to someone after its time, it still reaches them, but not whoever gave it', async () => {
  const id = await bins();
  await assign(id, ids.alex);
  expect(await at('2026-03-04', '19:00')).toEqual(['alex: Bins: tomorrow']);
  clock = sydney('2026-03-04', '19:30');
  await assign(id, ids.sam);
  expect(await at('2026-03-04', '19:31')).toEqual([
    'alex: Bins: Sam is doing this',
    'sam: Bins: tomorrow',
  ]);
  expect(await at('2026-03-04', '19:35')).toEqual([]);
});

test('someone who takes it on after its time has just seen it', async () => {
  const id = await bins();
  await assign(id, ids.alex);
  expect(await at('2026-03-04', '19:00')).toHaveLength(1);
  clock = sydney('2026-03-04', '19:30');
  await assign(id, ids.sam, sam);
  expect(await at('2026-03-04', '19:31')).toEqual(['alex: Bins: Sam is doing this']);
});

test('handed back the same evening, it reminds the others again', async () => {
  for (const [name, back] of [
    ['Bins', (id: string) => assign(id, null, sam)],
    ['Compost', (id: string) => assign(id, ids.alex, sam)],
    ['Recycling', () => call('DELETE', `/people/${ids.sam}`, alex)],
  ] as const) {
    clock = sydney('2026-03-02', '07:00');
    const id = await bins('19:00', name);
    await at('2026-03-04', '19:00');
    clock = sydney('2026-03-04', '19:05');
    await assign(id, ids.sam, sam);
    expect(await at('2026-03-04', '19:06')).toEqual([`alex: ${name}: Sam is doing this`]);
    expect(await at('2026-03-04', '19:07')).toEqual([]);
    clock = sydney('2026-03-04', '19:20');
    await back(id);
    expect(await at('2026-03-04', '19:21')).toContain(`alex: ${name}: tomorrow`);
    expect(await at('2026-03-04', '19:22')).toEqual([]);
    await ok('POST', `/routines/${id}/done`, alex, { id: uuid(), on: '2026-03-05', ago: 0 });
    await at('2026-03-04', '19:30');
  }
});

test('it does however soon it is, and whatever became of another device', async () => {
  const code = await ok('POST', '/api/device-codes', alex);
  const tablet = await call('POST', '/api/devices', undefined, { code: code.code });
  const cookie = String(tablet.headers['set-cookie']).split(';')[0] ?? '';
  const endpoint = 'https://fcm.googleapis.com/fcm/send/tablet';
  await call('PUT', '/api/push', cookie, { endpoint, ...keys });
  const id = await bins();
  expect(await at('2026-03-04', '19:00')).toHaveLength(3);
  await call('DELETE', '/api/push', cookie);
  clock = sydney('2026-03-04', '19:05');
  await assign(id, ids.sam, sam);
  expect(await at('2026-03-04', '19:06')).toEqual(['alex: Bins: Sam is doing this']);
  await assign(id, null, sam);
  expect(await at('2026-03-04', '19:06')).toEqual(['alex: Bins: tomorrow']);
});

test('someone who had put theirs away isn’t told again for a slip', async () => {
  const id = await bins();
  await at('2026-03-04', '19:00');
  const { reminderId } = sent.find(({ to }) => to === 'alex')?.push ?? {};
  await call('POST', `/api/reminders/${reminderId}/gone`, alex);
  await assign(id, ids.sam, sam);
  await at('2026-03-04', '19:01');
  await assign(id, null, sam);
  expect(await at('2026-03-04', '19:02')).toEqual([]);
});

test('taken on and handed straight back, nobody is told twice', async () => {
  const id = await bins();
  await at('2026-03-04', '19:00');
  clock = sydney('2026-03-04', '19:05');
  await assign(id, ids.sam, sam);
  expect(await at('2026-03-04', '19:05')).toEqual([]);
  await assign(id, null, sam);
  expect(await at('2026-03-04', '19:06')).toEqual([]);
});

test('someone who has seen it isn’t told because someone else says so too', async () => {
  const id = await bins();
  await assign(id, ids.alex);
  await at('2026-03-04', '19:00');
  clock = sydney('2026-03-04', '19:30');
  await assign(id, ids.sam, sam);
  await at('2026-03-04', '19:31');
  await assign(id, ids.sam);
  expect(await at('2026-03-04', '20:01')).toEqual([]);
});

test('it can’t be put off by someone it has gone from', async () => {
  const [id, tea] = [await bins(), await low('Tea')];
  await at('2026-03-04', '19:00');
  await assign(id, ids.sam, sam);
  const put = async (title: string) => {
    const one = sent.findLast(({ to, push }) => to === 'alex' && push.title === title);
    return call('POST', `/api/reminders/${one?.push.reminderId}/later`, alex);
  };
  expect((await put('Bins: tomorrow')).statusCode).toBe(409);
  await answer(tea, 'assigned', ids.sam);
  await at('2026-03-06', '18:00');
  await ok('PUT', '/hears-others', alex, { value: false });
  expect((await put('Last day for Tea')).statusCode).toBe(409);
});

test('asked for again, it isn’t if someone else has since taken it on', async () => {
  const id = await bins();
  await at('2026-03-04', '19:00');
  const { reminderId } = sent.find(({ to }) => to === 'alex')?.push ?? {};
  expect((await call('POST', `/api/reminders/${reminderId}/later`, alex)).statusCode).toBeLessThan(
    300,
  );
  await assign(id, ids.sam, sam);
  const after = await at('2026-03-04', '21:00');
  expect(after.filter((one) => one.startsWith('alex') && !one.includes('Sam is'))).toEqual([]);
});

test('leaving hands everything back to anyone', async () => {
  const [tea, id] = [await low('Tea'), await bins()];
  await answer(tea, 'assigned', ids.sam);
  await assign(id, ids.sam);
  await call('DELETE', `/people/${ids.sam}`, alex);
  const now = await everything();
  expect(now.people?.map(({ name }) => name)).toEqual(['Alex']);
  expect(now.items[0]).not.toHaveProperty('assigned');
  expect(now.routines[0]).not.toHaveProperty('assigned');
  // Said offline before then, and only now sent.
  await answer(tea, 'assigned', ids.sam);
  const late = (await assign(id, ids.sam)) as Everything;
  expect(late.items[0]).not.toHaveProperty('assigned');
  expect(late.routines[0]).not.toHaveProperty('assigned');
  expect(await at('2026-03-02', '08:00')).toEqual(['alex: Tea: order by Friday']);
  // With nobody else here there is nothing to choose.
  const session = (await call('GET', '/api/session', alex)).json();
  expect(session.households[0]).not.toHaveProperty('hearsOthers');
});

test('someone who isn’t in the Household can’t be given anything', async () => {
  const [tea, id] = [await low('Tea'), await bins()];
  await answer(tea, 'assigned', ids.sam);
  await assign(id, ids.sam);
  // Neither someone else's id, nor something that isn't one.
  await answer(tea, 'assigned', uuid());
  await assign(id, uuid());
  for (const path of [`/items/${tea}/answers/assigned`, `/routines/${id}/assigned`]) {
    expect((await call('PUT', path, alex, { value: 'Sam', ago: 0 })).statusCode).toBe(400);
  }
  const now = await everything();
  expect([now.items[0]?.assigned, now.routines[0]?.assigned]).toEqual([ids.sam, ids.sam]);
});

test('what was said later stands, whichever arrives first', async () => {
  const [tea, id] = [await low('Tea'), await bins()];
  clock = sydney('2026-03-02', '12:00');
  await answer(tea, 'assigned', ids.sam);
  await assign(id, ids.sam);
  await answer(tea, 'assigned', ids.alex, sam, 3600);
  const now = (await assign(id, ids.alex, sam, 3600)) as Everything;
  expect([now.items[0]?.assigned, now.routines[0]?.assigned]).toEqual([ids.sam, ids.sam]);
});

const turn = (id: string, on: string, value: string | null, by = alex, ago = 0) =>
  ok('PUT', `/routines/${id}/assigned/${on}`, by, { value, ago });
const tellAll = (id: string, daysBefore: number, at: string) =>
  ok('PUT', `/routines/${id}/tell-all`, alex, { value: { daysBefore, at }, ago: 0 });

test('just this once lasts until it is next got, and Undo brings it back', async () => {
  const tea = await low('Tea');
  await answer(tea, 'assigned', ids.alex);
  await answer(tea, 'assignedOnce', ids.sam);
  expect(await at('2026-03-02', '08:00')).toEqual(['sam: Tea: order by Friday']);
  const [item] = (await everything()).items;
  const lowId = item?.low?.id;
  clock = sydney('2026-03-02', '09:00');
  const orderId = uuid();
  await ok('PUT', `/running-low/${lowId}/got-it`, sam, { id: orderId, ago: 0 });
  expect((await everything()).items[0]).not.toHaveProperty('assignedOnce');
  await ok('DELETE', `/orders/${orderId}/got`, sam, { ago: 0 });
  expect((await everything()).items[0]?.assignedOnce).toBe(ids.sam);
});

test('it lasts while an order is on its way, and ends when that arrives', async () => {
  const tea = await low('Tea');
  await answer(tea, 'assignedOnce', ids.sam);
  const orderId = uuid();
  await ok('POST', `/items/${tea}/orders`, sam, { id: orderId, ago: 0 });
  expect((await everything()).items[0]?.assignedOnce).toBe(ids.sam);
  clock = sydney('2026-03-04', '09:00');
  await ok('PUT', `/orders/${orderId}/arrived`, sam, { daysAgo: 0, ago: 0 });
  expect((await everything()).items[0]).not.toHaveProperty('assignedOnce');
});

test('a Routine just this once reminds them for that time only', async () => {
  const id = await bins();
  await assign(id, ids.sam);
  await turn(id, '2026-03-05', ids.alex);
  expect(await at('2026-03-04', '19:00')).toEqual(['alex: Bins: tomorrow']);
  expect(await at('2026-03-11', '19:00')).toEqual(['sam: Bins: tomorrow']);
  // Anyone, just this once.
  await turn(id, '2026-03-19', '');
  expect(await at('2026-03-18', '19:00')).toEqual(['alex: Bins: tomorrow', 'sam: Bins: tomorrow']);
  // The next is as usual again, once that is taken back.
  await turn(id, '2026-03-26', ids.alex);
  await turn(id, '2026-03-26', null);
  expect(await at('2026-03-25', '19:00')).toEqual(['sam: Bins: tomorrow']);
});

test('the same in the summary, and swapped after its reminder', async () => {
  const id = await bins(null);
  await assign(id, ids.sam);
  await turn(id, '2026-03-05', ids.alex);
  expect(await at('2026-03-04', '08:00')).toEqual(['alex: Bins: tomorrow']);
  const own = await bins('19:00', 'Compost');
  expect(await at('2026-03-11', '19:00')).toHaveLength(2);
  clock = sydney('2026-03-11', '19:05');
  await turn(own, '2026-03-12', ids.sam, sam);
  // In case it is undone.
  expect(await at('2026-03-11', '19:05')).toEqual([]);
  expect(await at('2026-03-11', '19:06')).toEqual(['alex: Compost: Sam is doing this']);
});

test('one still not done tells everyone once, and is replaced when it is', async () => {
  const id = await bins();
  await assign(id, ids.sam);
  await tellAll(id, 1, '21:00');
  expect(await at('2026-03-04', '19:00')).toEqual(['sam: Bins: tomorrow']);
  expect(await at('2026-03-04', '20:59')).toEqual([]);
  expect(await at('2026-03-04', '21:00')).toEqual([
    'alex: Bins: not marked as done yet',
    'sam: Bins: not marked as done yet',
  ]);
  const said = (to: string) => sent.findLast((one) => one.to === to)?.push;
  expect(said('alex')?.body).toMatch(/^Sam was doing this\. Tomorrow\. Until about 10am/);
  expect(said('sam')?.body).toMatch(/^Tomorrow\./);
  // In place of the first, on the same phone.
  expect(new Set(sent.map(({ push }) => push.tag)).size).toBe(1);
  expect(said('alex')?.done?.on).toBe('2026-03-05');
  expect(await at('2026-03-04', '21:05')).toEqual([]);
  clock = sydney('2026-03-04', '21:10');
  await ok('POST', `/routines/${id}/done`, alex, { id: uuid(), on: '2026-03-05', ago: 0 });
  expect(await at('2026-03-04', '21:11')).toEqual(['alex: Bins: done', 'sam: Bins: done by Alex']);
});

test('nobody is told of one that is done, or that was never anyone’s', async () => {
  const id = await bins();
  await tellAll(id, 1, '21:00');
  expect(await at('2026-03-04', '19:00')).toHaveLength(2);
  expect(await at('2026-03-04', '21:00')).toEqual([]);
  await assign(id, ids.sam);
  expect(await at('2026-03-11', '19:00')).toEqual(['sam: Bins: tomorrow']);
  await ok('POST', `/routines/${id}/done`, sam, { id: uuid(), on: '2026-03-12', ago: 0 });
  expect(await at('2026-03-11', '21:00')).toEqual(['sam: Bins: done']);
});

test('someone who doesn’t want to hear of others’ isn’t told, but is of their own', async () => {
  const id = await bins();
  await assign(id, ids.sam);
  await tellAll(id, 1, '21:00');
  for (const by of [alex, sam]) await ok('PUT', '/hears-others', by, { value: false });
  await at('2026-03-04', '19:00');
  expect(await at('2026-03-04', '21:00')).toEqual(['sam: Bins: not marked as done yet']);
});

test('given to someone, or set, after that time tells nobody that night', async () => {
  const [id, other] = [await bins(), await bins('19:00', 'Compost')];
  await tellAll(id, 1, '21:00');
  await assign(other, ids.sam);
  await at('2026-03-04', '19:00');
  clock = sydney('2026-03-04', '21:30');
  await assign(id, ids.sam);
  await tellAll(other, 1, '21:00');
  const late = (await at('2026-03-04', '21:31')).filter((one) => one.includes('not marked'));
  expect(late).toEqual([]);
  // The next time, both do.
  await at('2026-03-11', '19:00');
  expect(await at('2026-03-11', '21:00')).toHaveLength(4);
});

test('nobody is told of one that is for anyone by the time it is sent', async () => {
  const id = await bins();
  await assign(id, ids.sam);
  await tellAll(id, 1, '21:00');
  await at('2026-03-04', '19:00');
  clock = sydney('2026-03-04', '21:00');
  planReminders(db, clock);
  await assign(id, null);
  sent = [];
  await sendReminders(db, () => clock, send);
  expect(sent).toEqual([]);
  // Nor of one only given to someone while a phone couldn't be reached.
  const own = await bins('19:00', 'Compost');
  await tellAll(own, 1, '21:00');
  clock = sydney('2026-03-11', '21:00');
  planReminders(db, clock);
  await assign(own, ids.sam);
  await sendReminders(db, () => clock, send);
  expect(sent.filter(({ push }) => push.title.startsWith('Compost: not'))).toEqual([]);
});

test('it can be put off by someone it doesn’t belong to', async () => {
  const id = await bins();
  await assign(id, ids.sam);
  await tellAll(id, 1, '20:00');
  await at('2026-03-04', '19:00');
  await at('2026-03-04', '20:00');
  const { reminderId } = sent.find(({ to }) => to === 'alex')?.push ?? {};
  const later = await call('POST', `/api/reminders/${reminderId}/later`, alex);
  expect(later.statusCode).toBe(204);
  expect(await at('2026-03-04', '22:00')).toEqual(['alex: Bins: not marked as done yet']);
});

/** Bins, Assigned to Sam, with everyone told at 9pm the evening before. */
async function told(name = 'Bins'): Promise<string> {
  const id = await bins('19:00', name);
  await assign(id, ids.sam);
  await tellAll(id, 1, '21:00');
  return id;
}

test('nobody gets both at once', async () => {
  await told();
  // The server was off until both were due.
  expect(await at('2026-03-04', '21:30')).toEqual([
    'alex: Bins: not marked as done yet',
    'sam: Bins: not marked as done yet',
  ]);
  // Put off until the same moment.
  await at('2026-03-11', '19:00');
  const { reminderId } = sent.findLast(({ push }) => push.title === 'Bins: tomorrow')?.push ?? {};
  expect((await call('POST', `/api/reminders/${reminderId}/later`, sam)).statusCode).toBe(204);
  expect(await at('2026-03-11', '21:00')).toEqual([
    'alex: Bins: not marked as done yet',
    'sam: Bins: not marked as done yet',
  ]);
  expect(await at('2026-03-11', '21:01')).toEqual([]);
});

test('the ordinary one still comes if that one has nothing to say', async () => {
  const id = await told();
  clock = sydney('2026-03-04', '21:30');
  planReminders(db, clock);
  await turn(id, '2026-03-05', '');
  await at('2026-03-04', '21:31');
  await at('2026-03-04', '21:32');
  // Alex, who said so, has just seen it.
  expect(sent.map(({ to, push }) => `${to}: ${push.title}`)).toEqual(['sam: Bins: tomorrow']);
});

test('someone left on their own isn’t told that theirs isn’t done', async () => {
  const id = await told();
  await assign(id, ids.alex);
  await call('DELETE', `/people/${ids.sam}`, alex);
  expect(await at('2026-03-04', '19:00')).toEqual(['alex: Bins: tomorrow']);
  expect(await at('2026-03-04', '21:00')).toEqual([]);
});

test('handed back after everyone was told, it doesn’t remind them again', async () => {
  const id = await told();
  await at('2026-03-04', '19:00');
  await at('2026-03-04', '21:00');
  clock = sydney('2026-03-04', '21:10');
  await assign(id, null, sam);
  expect(await at('2026-03-04', '21:11')).toEqual([]);
  // Someone who doesn't want to hear of others' wasn't told, so they are now.
  const other = await told('Compost');
  await ok('PUT', '/hears-others', alex, { value: false });
  await at('2026-03-11', '19:00');
  await at('2026-03-11', '21:00');
  clock = sydney('2026-03-11', '21:10');
  await assign(other, null, sam);
  expect(await at('2026-03-11', '21:11')).toEqual(['alex: Compost: tomorrow']);
});

test('taken on after everyone was told, the others see that, and hear if it comes back', async () => {
  const id = await told();
  await at('2026-03-04', '19:00');
  await at('2026-03-04', '21:00');
  clock = sydney('2026-03-04', '21:10');
  await assign(id, ids.alex);
  expect(await at('2026-03-04', '21:11')).toEqual(['sam: Bins: Alex is doing this']);
  expect(await at('2026-03-04', '21:12')).toEqual([]);
  await assign(id, null);
  expect(await at('2026-03-04', '21:13')).toEqual(['sam: Bins: tomorrow']);
  expect(await at('2026-03-04', '21:14')).toEqual([]);
});

test('given back soon after everyone was told, it still reminds them', async () => {
  const id = await told();
  await at('2026-03-04', '19:00');
  await at('2026-03-04', '21:00');
  clock = sydney('2026-03-04', '21:02');
  await assign(id, ids.alex);
  expect(await at('2026-03-04', '21:03')).toEqual(['sam: Bins: Alex is doing this']);
  clock = sydney('2026-03-04', '21:05');
  await assign(id, ids.sam);
  expect(await at('2026-03-04', '21:06')).toEqual([
    'alex: Bins: Sam is doing this',
    'sam: Bins: tomorrow',
  ]);
  expect(await at('2026-03-04', '21:07')).toEqual([]);
  // The same for someone who wasn't told, as they don't want to hear of others'.
  const other = await told('Compost');
  await ok('PUT', '/hears-others', alex, { value: false });
  await at('2026-03-11', '19:00');
  await at('2026-03-11', '21:00');
  clock = sydney('2026-03-11', '21:05');
  await assign(other, ids.alex, sam);
  expect(await at('2026-03-11', '21:06')).toContain('alex: Compost: tomorrow');
});

test('a reminder moved to after everyone was told still comes', async () => {
  for (const [name, daysBefore, time, day, says] of [
    ['Bins', 1, '22:00', '2026-03-04', 'tomorrow'],
    ['Compost', 0, '07:00', '2026-03-05', 'today'],
  ] as const) {
    clock = sydney('2026-03-02', '07:00');
    const id = await told(name);
    await at('2026-03-04', '19:00');
    await at('2026-03-04', '21:00');
    clock = sydney('2026-03-04', '21:05');
    await ok('PUT', `/routines/${id}/reminder`, alex, { daysBefore, at: time, ago: 0 });
    expect(await at('2026-03-04', '21:06')).toEqual([]);
    const came = (await at(day, time)).filter((one) => one.includes(name));
    expect(came).toEqual([`sam: ${name}: ${says}`]);
    await ok('POST', `/routines/${id}/done`, alex, { id: uuid(), on: '2026-03-05', ago: 0 });
  }
});

test('it does even if they put off hearing that it isn’t done', async () => {
  const id = await told();
  await at('2026-03-04', '19:00');
  await at('2026-03-04', '21:00');
  const { reminderId } = sent.findLast(({ to }) => to === 'sam')?.push ?? {};
  expect((await call('POST', `/api/reminders/${reminderId}/later`, sam)).statusCode).toBe(204);
  await ok('PUT', `/routines/${id}/reminder`, alex, { daysBefore: 1, at: '22:00', ago: 0 });
  expect(await at('2026-03-04', '22:00')).toEqual(['sam: Bins: tomorrow']);
});

test('a time that no longer comes in between says nothing', async () => {
  const id = await bins();
  await assign(id, ids.sam);
  await tellAll(id, 1, '21:00');
  await ok('PUT', `/routines/${id}/reminder`, alex, { daysBefore: 0, at: '07:00', ago: 0 });
  expect(await at('2026-03-04', '21:00')).toEqual([]);
  await ok('PUT', `/routines/${id}/tell-all`, alex, { value: null, ago: 0 });
  expect((await everything()).routines[0]).not.toHaveProperty('tellAll');
});

test('leaving gives back what was theirs just once', async () => {
  const [tea, id] = [await low('Tea'), await bins()];
  await answer(tea, 'assignedOnce', ids.sam);
  await turn(id, '2026-03-05', ids.sam);
  await call('DELETE', `/people/${ids.sam}`, alex);
  await answer(tea, 'assignedOnce', ids.sam);
  const now = (await turn(id, '2026-03-05', ids.sam)) as Everything;
  expect(now.items[0]).not.toHaveProperty('assignedOnce');
  expect(now.routines[0]).not.toHaveProperty('turns');
});

test('what was said later of one time stands', async () => {
  const id = await bins();
  clock = sydney('2026-03-02', '12:00');
  await turn(id, '2026-03-05', ids.sam);
  const now = (await turn(id, '2026-03-05', ids.alex, sam, 3600)) as Everything;
  expect(now.routines[0]?.turns).toEqual([{ on: '2026-03-05', assigned: ids.sam }]);
  for (const value of ['Sam', 7]) {
    const path = `/routines/${id}/assigned/2026-03-05`;
    expect((await call('PUT', path, alex, { value, ago: 0 })).statusCode).toBe(400);
  }
});

test('the phone works out the same as the server', async () => {
  const [tea, id] = [await low('Tea'), await bins()];
  let phone = await everything();
  const both = async (change: object, server: Promise<Everything>) => {
    phone = applyTo(phone, { id: 'c', at: clock.getTime(), ...change } as Change, zone);
    expect(await server).toEqual(phone);
  };
  await both(
    { kind: 'answer', itemId: tea, question: 'assigned', value: ids.sam },
    answer(tea, 'assigned', ids.sam),
  );
  await both(
    { kind: 'answer', itemId: tea, question: 'othersToo', value: 'no' },
    answer(tea, 'othersToo', 'no'),
  );
  await both({ kind: 'assigned', routineId: id, value: ids.sam }, assign(id, ids.sam));
  await both(
    { kind: 'turn', routineId: id, on: '2026-03-05', value: '' },
    turn(id, '2026-03-05', ''),
  );
  await both(
    { kind: 'turn', routineId: id, on: '2026-03-05', value: null },
    turn(id, '2026-03-05', null),
  );
  await both(
    { kind: 'tellAll', routineId: id, value: { daysBefore: 1, at: '21:00' } },
    tellAll(id, 1, '21:00'),
  );
  await both(
    { kind: 'answer', itemId: tea, question: 'assignedOnce', value: ids.alex },
    answer(tea, 'assignedOnce', ids.alex),
  );
  const { low: its, supply } = phone.items[0] ?? {};
  clock = sydney('2026-03-02', '09:00');
  const orderId = uuid();
  await both(
    { kind: 'gotIt', itemId: tea, lowId: its?.id, orderId },
    ok('PUT', `/running-low/${its?.id}/got-it`, alex, { id: orderId, ago: 0 }),
  );
  await both(
    {
      kind: 'undoGotIt',
      itemId: tea,
      lowId: its?.id,
      orderId,
      low: its,
      supply,
      assignedOnce: ids.alex,
    },
    ok('DELETE', `/running-low/${its?.id}/got-it`, alex, { ago: 0 }),
  );
  expect(phone.people).toHaveLength(2);
});
