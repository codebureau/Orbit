import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';
import { isPushService, type Outcome, type Push, pushKeys } from '../src/push.ts';
import { TEST_DELAY_MS } from '../src/pushRoutes.ts';
import { clearReminders, planReminders, sendReminders, startReminders } from '../src/reminders.ts';

const keys = { p256dh: 'k'.repeat(87), auth: 'a'.repeat(22) };

let db: Db;
let app: FastifyInstance;
let clock: Date;
let phone: string;
let home: string;
let sent: { to: string; push: Push; keep: number }[];
let outcome: (to: string) => Outcome;

const send = async ({ endpoint }: { endpoint: string }, push: Push, keep: number) => {
  const to = endpoint.split('/').at(-1) ?? '';
  const result = outcome(to);
  if (result === 'sent') sent.push({ to, push, keep });
  return result;
};
const start = () => buildApp({ db, now: () => clock, send });

beforeEach(async () => {
  clock = sydney('2026-03-02', '07:00'); // Monday
  sent = [];
  outcome = () => 'sent';
  db = openDb(':memory:');
  app = await start();
  phone = `orbit_device=${setUp(
    db,
    { personName: 'Alex', householdName: 'Sample House', timeZone: 'Australia/Sydney' },
    clock,
  )}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
});

afterEach(async () => {
  vi.useRealTimers();
  await app.close();
  db.close();
});

function sydney(day: string, time: string): Date {
  return new Date(`${day}T${time}:00+11:00`);
}
const call = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
  cookie = phone,
) => app.inject({ method, url, payload, headers: { cookie } });
const turnOn = (name: string, cookie = phone) =>
  call(
    'PUT',
    '/api/push',
    { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, ...keys },
    cookie,
  );
const anotherDevice = (person: string) =>
  `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, person, clock).code, clock)}`;
const alex = () => String(db.prepare("SELECT id FROM person WHERE name = 'Alex'").get()?.id);

/** Reports something new, lasting `lasts` days, with a 3-day Lead time. */
async function low(name: string, lasts: number): Promise<Item> {
  const [id, lowId] = [randomUUID(), randomUUID()];
  const items = `/api/households/${home}`;
  await call('POST', `${items}/items`, { id, name, lowId, ago: 0 });
  await call('PUT', `${items}/items/${id}/lead-time`, { days: 3, ago: 0 });
  const reply = await call('PUT', `${items}/running-low/${lowId}/lasts`, { days: lasts, ago: 0 });
  const item = reply.json().find((i: Item) => i.id === id);
  expect(item.low.lastsDays).toBe(lasts);
  return item;
}
const gotIt = (item: Item) =>
  call('PUT', `/api/households/${home}/running-low/${item.low?.id}/got-it`, { ago: 0 });

/** What arrives if the server checks at this time. */
async function at(day: string, time: string) {
  clock = sydney(day, time);
  const before = sent.length;
  planReminders(db, clock);
  await sendReminders(db, () => clock, send);
  await clearReminders(db, () => clock, send);
  return sent.slice(before).map(({ to, push }) => `${to}: ${push.title}`);
}

test('one summary at 8am, on each of the Person’s devices that has notifications on', async () => {
  const tablet = anotherDevice(alex());
  anotherDevice(alex()); // Never turned on.
  await turnOn('phone');
  await turnOn('tablet', tablet);
  await low('Tea', 7);
  expect(await at('2026-03-02', '07:59')).toEqual([]);
  expect((await at('2026-03-02', '08:00')).sort()).toEqual([
    'phone: Tea: order by Friday',
    'tablet: Tea: order by Friday',
  ]);
  expect(sent[0]?.keep).toBe(4 * 60 * 60);
  expect(await at('2026-03-02', '08:01')).toEqual([]);
  expect(await at('2026-03-02', '11:00')).toEqual([]);
  expect(await at('2026-03-03', '08:00')).toHaveLength(2);
});

test('nothing is sent when there is nothing to say, even if something is reported soon after', async () => {
  await turnOn('phone');
  expect(await at('2026-03-02', '08:00')).toEqual([]);
  await low('Tea', 7);
  expect(await at('2026-03-02', '09:00')).toEqual([]);
  expect(await at('2026-03-03', '08:00')).toHaveLength(1);
});

test('one nudge for each Item at 6pm on its Act by date, unless it has been dealt with', async () => {
  await turnOn('phone');
  await low('Tea', 7);
  await low('Soap', 7);
  const done = await low('Cat litter', 7);
  expect(await at('2026-03-05', '18:00')).toEqual([]);
  await gotIt(done);
  expect(await at('2026-03-06', '17:59')).toEqual([]);
  expect((await at('2026-03-06', '18:00')).sort()).toEqual([
    'phone: Last day for Soap',
    'phone: Last day for Tea',
  ]);
  expect(await at('2026-03-06', '20:00')).toEqual([]);
  // Then quiet: overdue shows only in the app.
  expect(await at('2026-03-07', '08:00')).toEqual([]);
  expect(await at('2026-03-07', '18:00')).toEqual([]);
});

test('a restart neither loses nor repeats one', async () => {
  await turnOn('phone');
  await turnOn('tablet', anotherDevice(alex()));
  await low('Tea', 7);
  // The server stops with one phone told and the other not.
  outcome = (to) => (to === 'phone' ? 'sent' : 'failed');
  expect(await at('2026-03-02', '08:00')).toEqual(['phone: Tea: order by Friday']);
  await app.close();
  app = await start();
  outcome = () => 'sent';
  expect(await at('2026-03-02', '08:05')).toEqual(['tablet: Tea: order by Friday']);
  expect(await at('2026-03-02', '08:06')).toEqual([]);
  // Off at 8am: late is fine, but not hours late.
  expect(await at('2026-03-03', '11:30')).toHaveLength(2);
  expect(sent.at(-1)?.keep).toBe(30 * 60);
  expect(await at('2026-03-04', '12:00')).toEqual([]);
});

test('one that cannot be sent is given up when it is too old to matter', async () => {
  await turnOn('phone');
  await low('Tea', 7);
  outcome = () => 'failed';
  expect(await at('2026-03-02', '08:00')).toEqual([]);
  outcome = () => 'sent';
  expect(await at('2026-03-02', '12:00')).toEqual([]);
});

test('what was dealt with before it could be sent is not mentioned', async () => {
  await turnOn('phone');
  const tea = await low('Tea', 7);
  outcome = () => 'failed';
  await at('2026-03-02', '08:00');
  await gotIt(tea);
  outcome = () => 'sent';
  expect(await at('2026-03-02', '08:01')).toEqual([]);
  await low('Soap', 7);
  expect(await at('2026-03-02', '08:02')).toEqual([]);
});

test('Remind me later brings it back once, in two hours, if it still matters', async () => {
  await turnOn('phone');
  const tea = await low('Tea', 7);
  await at('2026-03-06', '18:00');
  const later = (id = sent.at(-1)?.push.reminderId, cookie = phone) =>
    call('POST', `/api/reminders/${id}/later`, undefined, cookie);
  clock = sydney('2026-03-06', '18:10');
  expect((await later()).statusCode).toBe(204);
  expect((await later()).statusCode).toBe(204);
  expect(await at('2026-03-06', '20:09')).toEqual([]);
  expect(await at('2026-03-06', '20:10')).toEqual(['phone: Last day for Tea']);
  expect(await at('2026-03-06', '20:11')).toEqual([]);
  expect((await later()).statusCode).toBe(204);
  await gotIt(tea);
  expect(await at('2026-03-06', '22:20')).toEqual([]);
  expect((await later(randomUUID())).statusCode).toBe(404);
});

test('one put off past midnight still arrives, and says how things are by then', async () => {
  await turnOn('phone');
  await low('Tea', 7);
  await at('2026-03-06', '18:00');
  clock = sydney('2026-03-06', '22:30');
  await call('POST', `/api/reminders/${sent.at(-1)?.push.reminderId}/later`);
  expect(await at('2026-03-07', '00:30')).toEqual(['phone: Tea: too late to arrive in time']);
});

test('a summary put off past midnight also arrives', async () => {
  await turnOn('phone');
  await low('Tea', 7);
  await at('2026-03-06', '08:00');
  clock = sydney('2026-03-06', '22:30');
  await call('POST', `/api/reminders/${sent.at(-1)?.push.reminderId}/later`);
  expect(await at('2026-03-07', '03:00')).toEqual(['phone: Tea: too late to arrive in time']);
});

test('each has its own tag, so one Item’s nudge does not replace another’s', async () => {
  await turnOn('phone');
  await low('Tea', 7);
  await low('Soap', 7);
  await at('2026-03-06', '08:00');
  expect(sent[0]?.push.body.split('\n')).toHaveLength(2);
  await at('2026-03-06', '18:00');
  expect(new Set(sent.map(({ push }) => push.tag)).size).toBe(3);
});

test('a slow push service is not sent the same one again meanwhile', async () => {
  await turnOn('phone');
  await low('Tea', 7);
  clock = sydney('2026-03-02', '08:00');
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const slow = vi.fn(() => new Promise<Outcome>(() => {}));
  const stop = startReminders(db, () => clock, slow, 1000);
  await vi.advanceTimersByTimeAsync(5000);
  expect(slow).toHaveBeenCalledTimes(1);
  stop();
});

test('one Person’s reminders are not another’s', async () => {
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  db.exec(`INSERT INTO household VALUES ('other', 'Other House', 'Europe/London', '2026-03-02');
    INSERT INTO household_person (household_id, person_id) VALUES ('other', 'sam');`);
  const samPhone = anotherDevice('sam');
  await turnOn('phone');
  await turnOn('sam', samPhone);
  await low('Tea', 7);
  expect(await at('2026-03-02', '08:00')).toEqual(['phone: Tea: order by Friday']);
  const id = sent[0]?.push.reminderId;
  expect((await call('POST', `/api/reminders/${id}/later`, undefined, samPhone)).statusCode).toBe(
    404,
  );
  // 8am in London, with nothing there to mention.
  expect(await at('2026-03-02', '19:00')).toEqual([]);
});

test('a phone that has gone is forgotten, and one refusal is not tried again', async () => {
  await turnOn('phone');
  await low('Tea', 7);
  outcome = () => 'refused';
  await at('2026-03-02', '08:00');
  outcome = () => 'sent';
  expect(await at('2026-03-02', '08:01')).toEqual([]);
  expect((await call('GET', '/api/push')).json().endpoint).toMatch(/phone$/);
  outcome = () => 'gone';
  await at('2026-03-03', '08:00');
  expect((await call('GET', '/api/push')).json().endpoint).toBeNull();
  // Turned on again soon after, it still gets that morning's.
  outcome = () => 'sent';
  await turnOn('again');
  expect(await at('2026-03-03', '08:05')).toEqual(['again: Tea: order by Friday']);
});

test('an old address that has gone does not turn off the new one', async () => {
  await turnOn('old');
  await low('Tea', 7);
  clock = sydney('2026-03-02', '08:00');
  planReminders(db, clock);
  await sendReminders(
    db,
    () => clock,
    async () => {
      await turnOn('new');
      return 'gone';
    },
  );
  expect((await call('GET', '/api/push')).json().endpoint).toMatch(/new$/);
});

test('notifications follow the phone, not whoever used it before', async () => {
  const again = anotherDevice(alex());
  await turnOn('phone');
  await turnOn('phone', again);
  expect((await call('GET', '/api/push')).json().endpoint).toBeNull();
  await low('Tea', 7);
  expect(await at('2026-03-02', '08:00')).toHaveLength(1);
  await call('DELETE', '/api/push', undefined, again);
  expect(await at('2026-03-03', '08:00')).toEqual([]);
});

test('a test arrives after there has been time to lock the phone', async () => {
  expect((await call('POST', '/api/push/test')).statusCode).toBe(409);
  await turnOn('phone');
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  expect((await call('POST', '/api/push/test')).json()).toEqual({ seconds: 10 });
  await vi.advanceTimersByTimeAsync(TEST_DELAY_MS - 1);
  expect(sent).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(sent.map(({ push }) => push.tag)).toEqual(['test']);
  // Not if they have been turned off meanwhile.
  await call('POST', '/api/push/test');
  await call('DELETE', '/api/push');
  await vi.advanceTimersByTimeAsync(TEST_DELAY_MS);
  expect(sent).toHaveLength(1);
  await turnOn('phone');
  outcome = () => 'gone';
  await call('POST', '/api/push/test');
  await vi.advanceTimersByTimeAsync(TEST_DELAY_MS);
  expect((await call('GET', '/api/push')).json().endpoint).toBeNull();
});

test('the server only ever contacts real push services', async () => {
  for (const good of [
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/abc',
  ]) {
    expect(isPushService(good)).toBe(true);
  }
  for (const endpoint of [
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://127.0.0.1/abc',
    'https://fcm.googleapis.com.evil.test/abc',
    'https://fcm.googleapis.com@127.0.0.1/abc',
    'https://evil.test/https://fcm.googleapis.com/',
  ]) {
    const reply = await call('PUT', '/api/push', { endpoint, ...keys });
    expect(reply.statusCode, endpoint).toBe(400);
  }
});

test('keys that could never work are refused', async () => {
  const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
  for (const wrong of [{ p256dh: 'key' }, { auth: 'auth' }, { p256dh: '!'.repeat(87) }]) {
    expect((await call('PUT', '/api/push', { endpoint, ...keys, ...wrong })).statusCode).toBe(400);
  }
});

test('the server keeps one identity, or every phone would have to turn notifications on again', () => {
  expect(pushKeys(db)).toEqual(pushKeys(db));
});

test('it keeps checking after something goes wrong', async () => {
  await turnOn('phone');
  await low('Tea', 7);
  clock = sydney('2026-03-02', '08:00');
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const complain = vi.spyOn(console, 'error').mockImplementation(() => {});
  let broken = true;
  const stop = startReminders(
    db,
    () => clock,
    async (...args) => {
      if (broken) throw new Error('Unexpected');
      return send(...args);
    },
    1000,
  );
  await vi.waitFor(() => expect(complain).toHaveBeenCalled());
  broken = false;
  await vi.advanceTimersByTimeAsync(1000);
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  stop();
  complain.mockRestore();
});

test('once ordered it goes quiet, then asks once if it has not been said to arrive', async () => {
  await turnOn('phone');
  const tea = await low('Tea', 7);
  await at('2026-03-06', '08:00');
  const id = randomUUID();
  await call('POST', `/api/households/${home}/items/${tea.id}/orders`, { id, ago: 0 });
  // Not even what was already planned.
  expect(await at('2026-03-06', '18:00')).toEqual([]);
  expect(await at('2026-03-10', '08:00')).toEqual([]);
  expect(await at('2026-03-11', '08:00')).toEqual(['phone: Tea: has it arrived?']);
  expect(await at('2026-03-12', '08:00')).toEqual([]);
});

test('Ordered on a notification about one Item records it, once, for the Person it was sent to', async () => {
  await turnOn('phone');
  await turnOn('tablet', anotherDevice(alex()));
  const tea = await low('Tea', 7);
  await at('2026-03-06', '18:00');
  const orders = sent.map(({ push }) => push.order);
  expect(orders).toHaveLength(2);
  for (const order of [...orders, orders[0]]) {
    if (!order) throw new Error('Cannot be ordered');
    const press = (person: string) =>
      app.inject({
        method: 'POST',
        url: order.url,
        payload: { id: order.id, ago: 0 },
        headers: { cookie: phone, 'orbit-person': person },
      });
    expect((await press('someone-else')).statusCode).toBe(401);
    const [item] = (await press(order.personId)).json();
    expect(item).toMatchObject({ id: tea.id, order: { orderedOn: '2026-03-06' } });
  }
  expect(db.prepare('SELECT count(*) n FROM item_order').get()?.n).toBe(1);
});

test('one about several Items, or one bought locally, does not offer Ordered', async () => {
  await turnOn('phone');
  const tea = await low('Tea', 7);
  await low('Soap', 7);
  await at('2026-03-02', '08:00');
  await gotIt(tea);
  await at('2026-03-03', '08:00');
  const [soap] = (await call('GET', `/api/households/${home}/items`)).json();
  await call('PUT', `/api/households/${home}/items/${soap.id}/lead-time`, { days: 0, ago: 0 });
  await at('2026-03-04', '08:00');
  expect(sent.map(({ push }) => Boolean(push.order))).toEqual([false, true, false]);
});

test('an estimate is brought up like anything else, with nobody noticing', async () => {
  await turnOn('phone');
  const url = `/api/households/${home}`;
  const id = randomUUID();
  await call('POST', `${url}/tracked`, { id, name: 'Cat litter', ago: 0 });
  await call('PUT', `${url}/items/${id}/lead-time`, { days: 3, ago: 0 });
  await call('POST', `${url}/items/${id}/supply`, { id: randomUUID(), days: 20, ago: 0 });
  // Runs out on Sunday 22 March, so order by Thursday 19 March.
  expect(await at('2026-03-12', '08:00')).toEqual([]);
  expect(await at('2026-03-13', '08:00')).toEqual(['phone: Cat litter: order by Thursday']);
  expect(sent.at(-1)?.push.body).toContain('Estimated');
  expect(await at('2026-03-19', '18:00')).toEqual(['phone: Last day for Cat litter']);
  expect(await at('2026-03-20', '08:00')).toEqual([]);
});

/** Light bulbs expected on Thursday 5 March. */
async function lateOrder() {
  const bulbs = await low('Light bulbs', 7);
  const url = `/api/households/${home}/items/${bulbs.id}/orders`;
  await call('POST', url, { id: randomUUID(), ago: 0 });
}
const putOff = () => call('POST', `/api/reminders/${sent.at(-1)?.push.reminderId}/later`);

test('a missed morning only delays the question', async () => {
  await lateOrder();
  // Nobody to ask yet.
  await at('2026-03-07', '08:00');
  await turnOn('phone');
  // The server is off on the 8th.
  expect(await at('2026-03-09', '08:00')).toEqual(['phone: Light bulbs: has it arrived?']);
  expect(await at('2026-03-10', '08:00')).toEqual([]);
});

test('putting off the question brings it back once, but not in a later summary', async () => {
  await turnOn('phone');
  await lateOrder();
  await at('2026-03-07', '08:00');
  clock = sydney('2026-03-07', '22:30');
  await putOff();
  expect(await at('2026-03-08', '00:30')).toEqual(['phone: Light bulbs: has it arrived?']);
  await low('Cat litter', 7);
  expect(await at('2026-03-09', '08:00')).toEqual(['phone: Cat litter: order by Thursday']);
  await putOff();
  expect(await at('2026-03-09', '10:00')).toEqual(['phone: Cat litter: order by Thursday']);
});

test('a day moved after Orbit has asked about it is asked about again', async () => {
  await turnOn('phone');
  const tea = await low('Tea', 7);
  const id = randomUUID();
  const orders = `/api/households/${home}`;
  await call('POST', `${orders}/items/${tea.id}/orders`, { id, ago: 0 });
  const move = (on: string) => call('PUT', `${orders}/orders/${id}/expected`, { on, ago: 0 });
  await move('2026-03-04');
  expect(await at('2026-03-06', '08:00')).toEqual(['phone: Tea: has it arrived?']);
  await move('2026-03-04'); // The same day is nothing new.
  expect(await at('2026-03-07', '08:00')).toEqual([]);
  await move('2026-03-20');
  expect(await at('2026-03-21', '08:00')).toEqual([]);
  expect(await at('2026-03-22', '08:00')).toEqual(['phone: Tea: has it arrived?']);
});

const bins = randomUUID();
const own = (path: string) => `/api/households/${home}/routines/${bins}${path}`;
const remindAt = (time: string | null, daysBefore = 1) =>
  call('PUT', own('/reminder'), { daysBefore, at: time, ago: 0 });
const setPart = (startsOn: string, partId = '00000000-0000-4000-8000-0000000000a0') =>
  call('PUT', own(`/parts/${partId}`), {
    version: randomUUID(),
    name: 'general waste',
    every: 1,
    unit: 'week',
    startsOn,
    ago: 0,
  });
/** Collected on Thursday 5 March, about 10am, with a reminder at 7pm the evening before. */
async function binsOut(cutOff = '10:00') {
  await call('POST', `/api/households/${home}/routines`, { id: bins, name: 'Bins', ago: 0 });
  expect((await setPart('2026-03-05')).statusCode).toBe(200);
  await remindAt('19:00');
  await call('PUT', own('/cut-off'), { value: cutOff, ago: 0 });
}
/** Presses Done on the last one sent. */
const press = ({ push } = sent.at(-1) as (typeof sent)[0], cookie = phone) =>
  app.inject({
    method: 'POST',
    url: push.done?.url ?? '',
    payload: { id: push.done?.id, on: push.done?.on, ago: 0 },
    headers: { cookie, 'orbit-person': push.done?.personId },
  });
function addSam() {
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES (?, 'sam')").run(home);
  return anotherDevice('sam');
}

test('a Routine’s own reminder comes at its time, and its Cut-off quietly takes it away', async () => {
  await turnOn('phone');
  await binsOut();
  expect(await at('2026-03-04', '08:00')).toEqual([]);
  expect(await at('2026-03-04', '18:59')).toEqual([]);
  expect(await at('2026-03-04', '19:00')).toEqual(['phone: Bins: general waste tomorrow']);
  expect(sent[0]).toMatchObject({
    keep: 15 * 60 * 60,
    push: { body: 'Until about 10am tomorrow.' },
  });
  expect(await at('2026-03-04', '19:01')).toEqual([]);
  // Not in the summary as well.
  expect(await at('2026-03-05', '08:00')).toEqual([]);
  expect(await at('2026-03-05', '09:59')).toEqual([]);
  expect(await at('2026-03-05', '10:00')).toEqual(['phone: Bins: about 10am has passed']);
  expect(sent[1]?.push).toMatchObject({ over: true, tag: sent[0]?.push.tag });
  expect(sent[1]?.push.reminderId).toBeUndefined();
  expect(await at('2026-03-05', '10:01')).toEqual([]);
  expect(await at('2026-03-11', '19:00')).toHaveLength(1);
});

test('Done on it records who did it, and takes it off everyone else’s phone', async () => {
  const samPhone = addSam();
  await turnOn('phone');
  await turnOn('sam', samPhone);
  await binsOut();
  expect((await at('2026-03-04', '19:00')).sort()).toEqual([
    'phone: Bins: general waste tomorrow',
    'sam: Bins: general waste tomorrow',
  ]);
  const sams = sent.find(({ to }) => to === 'sam');
  expect((await press(sams, samPhone)).statusCode).toBe(200);
  expect((await press(sams, samPhone)).statusCode).toBe(200);
  expect(
    db
      .prepare('SELECT on_date, done_by FROM routine_done')
      .all()
      .map((row) => ({ ...row })),
  ).toEqual([{ on_date: '2026-03-05', done_by: 'sam' }]);
  // The phone it was pressed on says it has gone from there.
  await call('POST', `/api/reminders/${sams?.push.reminderId}/gone`, undefined, samPhone);
  expect(await at('2026-03-04', '19:05')).toEqual(['phone: Bins: done by Sam']);
  expect(await at('2026-03-05', '10:00')).toEqual([]);
});

test('one device cannot say another’s has gone', async () => {
  const samPhone = addSam();
  await turnOn('phone');
  await binsOut();
  await at('2026-03-04', '19:00');
  await call('POST', `/api/reminders/${sent[0]?.push.reminderId}/gone`, undefined, samPhone);
  expect(await at('2026-03-05', '10:00')).toHaveLength(1);
});

test('nothing comes if it is done already, even if that is undone later', async () => {
  await turnOn('phone');
  await binsOut();
  const id = randomUUID();
  await call('POST', own('/done'), { id, on: '2026-03-05', ago: 0 });
  expect(await at('2026-03-04', '19:00')).toEqual([]);
  await call('DELETE', `/api/households/${home}/routine-done/${id}`, { ago: 0 });
  expect(await at('2026-03-04', '19:30')).toEqual([]);
});

test('one done before it could be sent never shows, not even to say so', async () => {
  await turnOn('phone');
  await binsOut();
  outcome = () => 'failed';
  await at('2026-03-04', '19:00');
  await call('POST', own('/done'), { id: randomUUID(), on: '2026-03-05', ago: 0 });
  outcome = () => 'sent';
  expect(await at('2026-03-04', '19:01')).toEqual([]);
  expect(await at('2026-03-05', '10:00')).toEqual([]);
});

test('a server that was off still sends it while it matters, but not after', async () => {
  await turnOn('phone');
  await binsOut();
  expect(await at('2026-03-05', '07:00')).toEqual(['phone: Bins: general waste today']);
  expect(sent[0]?.keep).toBe(3 * 60 * 60);
  expect(await at('2026-03-12', '10:00')).toEqual([]);
});

test('one that could not be cleared is tried again, and a phone that has gone is forgotten', async () => {
  await turnOn('phone');
  await binsOut();
  await at('2026-03-04', '19:00');
  outcome = () => 'failed';
  expect(await at('2026-03-05', '10:00')).toEqual([]);
  outcome = () => 'sent';
  expect(await at('2026-03-05', '10:01')).toHaveLength(1);
  await at('2026-03-11', '19:00');
  outcome = () => 'gone';
  await at('2026-03-12', '10:00');
  expect((await call('GET', '/api/push')).json().endpoint).toBeNull();
});

test('setting it up after its time does not set it off, but a new time that evening does', async () => {
  await turnOn('phone');
  clock = sydney('2026-03-04', '19:30');
  await binsOut();
  expect(await at('2026-03-04', '19:31')).toEqual([]);
  await remindAt('21:00');
  expect(await at('2026-03-04', '21:00')).toHaveLength(1);
  expect(await at('2026-03-04', '21:30')).toEqual([]);
  // Even when the first has been sent.
  await remindAt('22:00');
  expect(await at('2026-03-04', '22:00')).toHaveLength(1);
});

test('after a server has been off, what was put off still comes and what is over is still cleared', async () => {
  await turnOn('phone');
  await binsOut();
  await at('2026-03-04', '19:00');
  await putOff();
  expect(await at('2026-03-05', '07:00')).toEqual(['phone: Bins: general waste today']);
  expect(await at('2026-03-06', '09:00')).toEqual(['phone: Bins: about 10am has passed']);
});

test('Remind me later brings it back until its Cut-off, and says if that is too late', async () => {
  await turnOn('phone');
  await turnOn('tablet', anotherDevice(alex()));
  await binsOut();
  await at('2026-03-04', '19:00');
  expect((await putOff()).statusCode).toBe(204);
  expect(await at('2026-03-04', '20:59')).toEqual([]);
  expect(await at('2026-03-04', '21:00')).toHaveLength(2);
  clock = sydney('2026-03-05', '08:00');
  expect((await putOff()).statusCode).toBe(409);
  clock = sydney('2026-03-05', '07:59');
  expect((await putOff()).statusCode).toBe(204);
  // Each device has it cleared once, though it was sent there twice.
  expect(await at('2026-03-05', '10:00')).toHaveLength(2);
});

test('removing or moving a Routine takes its reminder away', async () => {
  await turnOn('phone');
  await binsOut();
  await at('2026-03-04', '19:00');
  await setPart('2026-03-06');
  expect(await at('2026-03-04', '19:05')).toEqual(['phone: Bins: no longer due']);
  expect(await at('2026-03-05', '19:00')).toEqual(['phone: Bins: general waste tomorrow']);
  await call('PUT', own('/removed'), { ago: 0 });
  expect(await at('2026-03-05', '19:05')).toEqual(['phone: Bins: no longer due']);
});

test('changing it from the day before to the day itself still sends the new one', async () => {
  await turnOn('phone');
  await binsOut('never');
  expect(await at('2026-03-04', '19:00')).toHaveLength(1);
  await remindAt('19:00', 0);
  expect(await at('2026-03-05', '19:00')).toEqual(['phone: Bins: general waste today']);
});

test('swapping the parts puts right what is showing, once', async () => {
  await turnOn('phone');
  await binsOut();
  const recycling = { version: randomUUID(), name: 'recycling', every: 2, unit: 'week' };
  await call('PUT', own('/parts/00000000-0000-4000-8000-000000000001'), {
    ...recycling,
    startsOn: '2026-03-12',
    ago: 0,
  });
  await at('2026-03-04', '19:00');
  const swap = { to: '2026-03-05', parts: ['00000000-0000-4000-8000-000000000001'], ago: 0 };
  await call('PUT', own('/once/2026-03-05'), swap);
  expect(await at('2026-03-04', '19:05')).toEqual(['phone: Bins: recycling tomorrow']);
  const [first, second] = sent;
  expect(second?.push).toMatchObject({
    tag: first?.push.tag,
    reminderId: first?.push.reminderId,
    done: { on: '2026-03-05' },
  });
  expect(second?.keep).toBe(15 * 60 * 60 - 5 * 60);
  expect(await at('2026-03-04', '19:06')).toEqual([]);
  expect(await at('2026-03-05', '10:00')).toEqual(['phone: Bins: about 10am has passed']);
});

test('a Done undone straight away leaves the reminder there', async () => {
  await turnOn('phone');
  await binsOut();
  await at('2026-03-04', '19:00');
  const id = randomUUID();
  clock = sydney('2026-03-04', '19:01');
  await call('POST', own('/done'), { id, on: '2026-03-05', ago: 0 });
  expect(await at('2026-03-04', '19:01')).toEqual([]);
  await call('DELETE', `/api/households/${home}/routine-done/${id}`, { ago: 0 });
  expect(await at('2026-03-04', '19:05')).toEqual([]);
  expect(await at('2026-03-05', '10:00')).toHaveLength(1);
});

test('a summary can’t be put off until nothing in it matters', async () => {
  await turnOn('phone');
  await binsOut();
  await remindAt(null, 0);
  expect(await at('2026-03-05', '08:00')).toHaveLength(1);
  clock = sydney('2026-03-05', '08:01');
  expect((await putOff()).statusCode).toBe(409);
  await low('Tea', 5);
  await at('2026-03-12', '08:00');
  await low('Dish soap', 7);
  expect((await putOff()).statusCode).toBe(204);
});

test('without a time of its own it is in that day’s summary, once, with Done if it is alone', async () => {
  await turnOn('phone');
  await binsOut('never');
  await remindAt(null, 0);
  expect(await at('2026-03-04', '08:00')).toEqual([]);
  expect(await at('2026-03-05', '08:00')).toEqual(['phone: Bins: general waste today']);
  expect(sent[0]?.push.done?.on).toBe('2026-03-05');
  expect((await press()).statusCode).toBe(200);
  expect(await at('2026-03-06', '08:00')).toEqual([]);
  await low('Tea', 7);
  await at('2026-03-12', '08:00');
  expect(sent.at(-1)?.push).toMatchObject({ title: 'Bins: general waste today' });
});

test('the evening before and the Cut-off are right when the clocks change that night', async () => {
  await turnOn('phone');
  await binsOut();
  // Sydney's clocks go back at 3am on Sunday 5 April 2026, so there are 16 hours in between.
  await setPart('2026-04-05');
  clock = new Date('2026-04-04T19:00:00+11:00');
  planReminders(db, clock);
  await sendReminders(db, () => clock, send);
  expect(sent.at(-1)?.keep).toBe(16 * 60 * 60);
  const clear = async (time: string) => {
    const before = sent.length;
    clock = new Date(time);
    await clearReminders(db, () => clock, send);
    return sent.length - before;
  };
  expect(await clear('2026-04-05T09:59:00+10:00')).toBe(0);
  expect(await clear('2026-04-05T10:00:00+10:00')).toBe(1);
});

test('moving one occurrence moves its reminder, and clears one already showing', async () => {
  await turnOn('phone');
  await binsOut();
  await at('2026-03-04', '19:00');
  await call('PUT', own('/once/2026-03-05'), { to: '2026-03-06', parts: null, ago: 0 });
  expect(await at('2026-03-04', '19:05')).toEqual(['phone: Bins: no longer due']);
  expect(await at('2026-03-05', '19:00')).toEqual(['phone: Bins: general waste tomorrow']);
  expect(sent.at(-1)?.push.body).toBe(
    'Until about 10am tomorrow. Moved from today, just this time.',
  );
  // Moved to tomorrow after tonight's time, by someone who has just seen it.
  await at('2026-03-06', '10:00');
  await call('PUT', own('/once/2026-03-12'), { to: '2026-03-08', parts: null, ago: 0 });
  clock = sydney('2026-03-07', '19:30');
  await call('PUT', own('/once/2026-03-12'), { to: '2026-03-08', parts: null, ago: 0 });
  expect(await at('2026-03-07', '19:31')).toEqual([]);
});

test('a One-off with a day is nudged about with a Done that works, and one without never is', async () => {
  await turnOn('phone');
  const items = `/api/households/${home}/items`;
  for (const [name, by] of [
    ['Fix the gate latch', '2026-03-13'],
    ['Oil the shed door', 'any'],
  ]) {
    const id = randomUUID();
    await call('POST', `/api/households/${home}/tracked`, { id, name, ago: 0 });
    for (const [question, value] of Object.entries({ kind: 'service', oneOff: 1, by })) {
      await call('PUT', `${items}/${id}/answers/${question}`, { value, ago: 0 });
    }
  }
  expect(await at('2026-03-06', '08:00')).toEqual([]);
  expect(await at('2026-03-07', '08:00')).toEqual(['phone: Fix the gate latch: do it by Friday']);
  expect(await at('2026-03-13', '18:00')).toEqual(['phone: Last day for Fix the gate latch']);
  const { done, order } = sent.at(-1)?.push ?? {};
  expect(order).toBeUndefined();
  const { url = '', id, since } = done ?? {};
  const said = await call('POST', url, { id, since, orders: 0, ago: 0 });
  expect(said.json()).toMatchObject([{ name: 'Oil the shed door' }]);
  expect(await at('2026-03-14', '08:00')).toEqual([]);
});
