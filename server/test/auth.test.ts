import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';

const SETUP_CODE = 'ABCD-2345';
const setup = {
  code: SETUP_CODE,
  personName: 'Alex',
  householdName: 'Sample House',
  timeZone: 'Australia/Sydney',
};

let db: Db;
let app: FastifyInstance;
let clock: Date;

beforeEach(async () => {
  clock = new Date('2026-03-02T09:00:00Z');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock, setupCode: SETUP_CODE });
});

afterEach(async () => {
  await app.close();
  db.close();
});

const later = (seconds: number) => {
  clock = new Date(clock.getTime() + seconds * 1000);
};

const post = (url: string, payload?: object, cookie = '', headers = {}) =>
  app.inject({ method: 'POST', url, payload, headers: { cookie, ...headers } });
const get = (url: string, cookie = '') => app.inject({ url, headers: { cookie } });
const cookieOf = (reply: { headers: Record<string, unknown> }) =>
  String(reply.headers['set-cookie']).split(';')[0] ?? '';

async function signedIn(): Promise<string> {
  const reply = await post('/api/setup', setup);
  expect(reply.statusCode).toBe(204);
  return cookieOf(reply);
}

test('setup creates the first Person and Household and signs in the device', async () => {
  expect((await get('/api/session')).json()).toEqual({ state: 'new' });
  const cookie = await signedIn();
  expect((await get('/api/session', cookie)).json()).toMatchObject({
    state: 'signed_in',
    person: { name: 'Alex' },
    households: [{ name: 'Sample House', timeZone: 'Australia/Sydney' }],
  });
  expect((await get('/api/session')).json()).toEqual({ state: 'signed_out' });
});

test('the version running is told only to someone signed in', async () => {
  const cookie = await signedIn();
  const release = await buildApp({ db, version: 'v1.2.3' });
  const session = async (headers = {}) =>
    (await release.inject({ url: '/api/session', headers })).json();
  expect(await session({ cookie })).toMatchObject({ version: 'v1.2.3' });
  expect(await session()).toEqual({ state: 'signed_out' });
  await release.close();
});

test('how recently Orbit was backed up is told only to someone signed in', async () => {
  const backup = { at: '2026-03-02T07:00:00.000Z', late: false };
  const cookie = await signedIn();
  const kept = await buildApp({ db, backup: () => backup });
  const session = async (headers = {}) =>
    (await kept.inject({ url: '/api/session', headers })).json();
  expect(await session({ cookie })).toMatchObject({ backup });
  expect(await session()).toEqual({ state: 'signed_out' });
  await kept.close();
});

test('setup works once only, even with the right code', async () => {
  await signedIn();
  const again = await post('/api/setup', { ...setup, personName: 'Sam' });
  expect(again.statusCode).toBe(409);
  expect(db.prepare('SELECT count(*) n FROM person').get()?.n).toBe(1);
});

test('setup needs the right code, a real time zone and actual names', async () => {
  expect((await post('/api/setup', { ...setup, code: 'WXYZ-2345' })).statusCode).toBe(403);
  expect((await post('/api/setup', { ...setup, timeZone: 'Mars/Base' })).statusCode).toBe(400);
  expect((await post('/api/setup', { ...setup, personName: '  ' })).statusCode).toBe(400);
  expect((await get('/api/session')).json()).toEqual({ state: 'new' });
});

test('setup is refused when the server has no code', async () => {
  const closed = await buildApp({ db });
  const reply = await closed.inject({ method: 'POST', url: '/api/setup', payload: setup });
  expect(reply.statusCode).toBe(403);
  await closed.close();
});

test('a signed-in device can add another, however the code is typed', async () => {
  const cookie = await signedIn();
  const { code } = (await post('/api/device-codes', undefined, cookie)).json();
  const typed = ` ${code.toLowerCase().replace('-', ' ')} `;
  const added = await post('/api/devices', { code: typed });
  expect(added.statusCode).toBe(204);
  expect(cookieOf(added)).not.toBe(cookie);
  expect((await get('/api/session', cookieOf(added))).json().person.name).toBe('Alex');
  expect((await post('/api/devices', { code })).statusCode).toBe(403);
});

test('a device code expires, and a newer one replaces it', async () => {
  const cookie = await signedIn();
  const first = (await post('/api/device-codes', undefined, cookie)).json().code;
  const second = (await post('/api/device-codes', undefined, cookie)).json().code;
  expect((await post('/api/devices', { code: first })).statusCode).toBe(403);
  later(10 * 60);
  expect((await post('/api/devices', { code: second })).statusCode).toBe(403);
  const third = (await post('/api/device-codes', undefined, cookie)).json().code;
  later(10 * 60 - 1);
  expect((await post('/api/devices', { code: third })).statusCode).toBe(204);
});

test('repeated wrong codes are slowed down, and even the right one has to wait', async () => {
  for (let i = 0; i < 5; i += 1) {
    expect((await post('/api/setup', { ...setup, code: 'WXYZ-2345' })).statusCode).toBe(403);
  }
  const blocked = await post('/api/setup', setup);
  expect(blocked.statusCode).toBe(429);
  expect(blocked.json()).toEqual({ error: 'slow_down', waitSeconds: 1 });
  expect(blocked.headers['retry-after']).toBe('1');
  expect((await post('/api/devices', { code: 'WXYZ-2345' })).statusCode).toBe(429);

  for (let i = 0; i < 10; i += 1) {
    later(10);
    expect((await post('/api/devices', { code: 'WXYZ-2345' })).statusCode).toBe(403);
  }
  expect((await post('/api/setup', setup)).json().waitSeconds).toBe(10);
  later(10);
  await signedIn();
  // The right code clears the count.
  for (let i = 0; i < 4; i += 1) await post('/api/devices', { code: 'WXYZ-2345' });
  expect((await post('/api/devices', { code: 'WXYZ-2345' })).statusCode).toBe(403);
});

test('old mistakes are forgotten, so typos do not add up', async () => {
  for (let i = 0; i < 4; i += 1) await post('/api/devices', { code: 'WXYZ-2345' });
  later(10 * 60);
  await post('/api/devices', { code: 'WXYZ-2345' });
  await signedIn();
});

test('everything but signing in needs a signed-in device', async () => {
  await signedIn();
  expect((await post('/api/device-codes')).statusCode).toBe(401);
  expect((await post('/api/device-codes', undefined, 'orbit_device=nope')).statusCode).toBe(401);
  expect((await get('/api/households/anything')).statusCode).toBe(401);
});

test('a Person only reaches their own Households', async () => {
  const alex = await signedIn();
  db.exec(`
    INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02');
    INSERT INTO household VALUES ('other', 'Other House', 'Europe/London', '2026-03-02');
    INSERT INTO household_person (household_id, person_id) VALUES ('other', 'sam');
  `);
  const [own] = (await get('/api/session', alex)).json().households;
  expect((await get('/api/session', alex)).json().households).toHaveLength(1);
  expect((await get(`/api/households/${own.id}`, alex)).json().name).toBe('Sample House');
  expect((await get('/api/households/other', alex)).statusCode).toBe(404);
  expect((await get('/api/households/other', alex)).json()).toEqual(
    (await get('/api/households/missing', alex)).json(),
  );
});

test('another site or another app on the server cannot act as this device', async () => {
  const cookie = await signedIn();
  for (const site of ['cross-site', 'same-site', 'none']) {
    const reply = await post('/api/device-codes', undefined, cookie, { 'sec-fetch-site': site });
    expect(reply.statusCode).toBe(403);
  }
  const own = { 'sec-fetch-site': 'same-origin' };
  expect((await post('/api/device-codes', undefined, cookie, own)).statusCode).toBe(200);
});

test('without that header, the page address must match', async () => {
  const cookie = await signedIn();
  const from = (origin: string) =>
    post('/api/device-codes', undefined, cookie, { host: 'orbit.test:8460', origin });
  expect((await from('http://orbit.test:8460')).statusCode).toBe(200);
  for (const origin of ['http://orbit.test:9000', 'http://evil.test', 'null']) {
    expect((await from(origin)).statusCode).toBe(403);
  }
});

test('a stray cookie of the same name does not sign the device out', async () => {
  const cookie = await signedIn();
  const reply = await get('/api/session', `orbit_device=stray; ${cookie}`);
  expect(reply.json().state).toBe('signed_in');
  expect(cookieOf(reply)).toBe(cookie);
});

test('a device stays signed in for as long as browsers allow, renewed each time Orbit opens', async () => {
  const setupReply = await post('/api/setup', setup);
  const opened = await get('/api/session', cookieOf(setupReply));
  for (const reply of [setupReply, opened]) {
    expect(reply.headers['set-cookie']).toContain(`Max-Age=${400 * 24 * 60 * 60}`);
  }
  expect(cookieOf(opened)).toBe(cookieOf(setupReply));
});

test('the device cookie is hidden from scripts, and HTTPS-only behind the front end', async () => {
  const reply = await post('/api/setup', setup, '', { 'x-forwarded-proto': 'https' });
  const cookie = String(reply.headers['set-cookie']);
  for (const flag of ['HttpOnly', 'SameSite=Strict', 'Secure']) expect(cookie).toContain(flag);
});

test('neither codes nor device tokens are stored as typed', async () => {
  const cookie = await signedIn();
  const { code } = (await post('/api/device-codes', undefined, cookie)).json();
  const stored = JSON.stringify([
    db.prepare('SELECT * FROM device').all(),
    db.prepare('SELECT * FROM device_code').all(),
  ]);
  expect(stored).not.toContain(cookie.split('=')[1]);
  expect(stored).not.toContain(code);
});
