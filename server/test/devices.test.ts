import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Device } from '../../shared/src/api.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { deviceName } from '../src/devices.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';
import { sendReminders } from '../src/reminders.ts';

const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)';
const CHROME = `${ANDROID} Chrome/140.0.0.0 Mobile Safari/537.36`;
const EDGE = `${CHROME} EdgA/140.0.0.0`;

let db: Db;
let app: FastifyInstance;
let clock: Date;
let phone: string;

beforeEach(async () => {
  clock = new Date('2026-03-02T09:00:00Z');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const details = {
    personName: 'Alex',
    householdName: 'Sample House',
    timeZone: 'Australia/Sydney',
  };
  phone = `orbit_device=${setUp(db, details, clock)}`;
});
afterEach(async () => {
  await app.close();
  db.close();
});

const call = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  cookie = phone,
  agent = CHROME,
) => app.inject({ method, url, headers: { cookie, 'user-agent': agent } });
const list = async (cookie = phone): Promise<Device[]> =>
  (await call('GET', '/api/devices', cookie)).json();
const add = (person = String(db.prepare("SELECT id FROM person WHERE name = 'Alex'").get()?.id)) =>
  `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, person, clock).code, clock)}`;
const other = async () => (await list()).find(({ current }) => !current)?.id;

test('devices are named as people would say them', () => {
  const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15';
  expect(deviceName(CHROME)).toBe('Chrome on Android');
  expect(deviceName(EDGE)).toBe('Edge on Android');
  expect(deviceName(`${windows} Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0`)).toBe(
    'Edge on Windows',
  );
  expect(deviceName(`${windows} Gecko/20100101 Firefox/140.0`)).toBe('Firefox on Windows');
  expect(deviceName(`${iphone} Version/18.0 Mobile/15E148 Safari/604.1`)).toBe('Safari on iPhone');
  expect(deviceName('curl/8')).toBeUndefined();
  expect(deviceName()).toBeUndefined();
});

test('it lists your devices, this one first, with when each was last used', async () => {
  const edge = add();
  expect((await list())[1]).toMatchObject({ name: null, lastUsedAt: null });
  await call('GET', '/api/session', edge, EDGE);
  clock = new Date('2026-03-04T09:00:00Z');
  expect(await list()).toMatchObject([
    { name: 'Chrome on Android', current: true, lastUsedAt: '2026-03-04T09:00:00.000Z' },
    { name: 'Edge on Android', current: false, lastUsedAt: '2026-03-02T09:00:00.000Z' },
  ]);
  // Not written on every request.
  clock = new Date('2026-03-04T09:30:00Z');
  expect((await list())[0]?.lastUsedAt).toBe('2026-03-04T09:00:00.000Z');
});

test('a removed device is signed out at once and gets no more notifications', async () => {
  const edge = add();
  const save = await app.inject({
    method: 'PUT',
    url: '/api/push',
    headers: { cookie: edge },
    payload: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/a',
      p256dh: 'k'.repeat(87),
      auth: 'a'.repeat(22),
    },
  });
  expect(save.statusCode).toBe(204);
  const id = (await other()) ?? '';
  // One is waiting to be sent to it.
  db.exec(`INSERT INTO reminder (id, person_id, household_id, kind, due_at, expires_at)
    SELECT 'r', person_id, household_id, 'summary', '2026-03-02', '2026-03-03' FROM household_person`);
  db.prepare('INSERT INTO reminder_device (reminder_id, device_id) VALUES (?, ?)').run('r', id);
  expect((await list())[1]?.notified).toBe(true);

  const removed = await call('DELETE', `/api/devices/${id}`);
  expect(removed.json()).toHaveLength(1);
  expect((await call('GET', '/api/devices', edge)).statusCode).toBe(401);
  expect((await call('GET', '/api/session', edge)).json()).toEqual({ state: 'signed_out' });
  expect(db.prepare('SELECT count(*) n FROM push_device').get()?.n).toBe(0);
  await sendReminders(
    db,
    () => clock,
    async () => {
      throw new Error('Nothing should be sent');
    },
  );
  expect((await call('DELETE', `/api/devices/${id}`)).statusCode).toBe(404);
});

test('a removed device cannot sign in again with a code it asked for', async () => {
  const lost = add();
  const { code } = (await call('POST', '/api/device-codes', lost)).json();
  await call('DELETE', `/api/devices/${await other()}`);
  expect(redeemDeviceCode(db, code, clock)).toBeUndefined();
});

test('a code asked for on the device in hand still works after removing another', async () => {
  add();
  const { code } = (await call('POST', '/api/device-codes')).json();
  await call('DELETE', `/api/devices/${await other()}`);
  expect(redeemDeviceCode(db, code, clock)).toBeDefined();
});

test('a device that has had reminders can be removed', async () => {
  add();
  const id = (await other()) ?? '';
  db.exec(`INSERT INTO reminder (id, person_id, household_id, kind, due_at, expires_at)
    SELECT 'r', person_id, household_id, 'summary', '2026-03-01', '2026-03-02' FROM household_person`);
  db.prepare('INSERT INTO reminder_device (reminder_id, device_id, sent_at) VALUES (?, ?, ?)').run(
    'r',
    id,
    '2026-03-01',
  );
  expect((await call('DELETE', `/api/devices/${id}`)).statusCode).toBe(200);
});

test('a name is kept if the device stops saying what it is', async () => {
  await list();
  await call('GET', '/api/session', phone, 'Something new');
  clock = new Date('2026-03-03T09:00:00Z');
  await call('GET', '/api/session', phone, 'Something new');
  expect(db.prepare('SELECT name FROM device').get()?.name).toBe('Chrome on Android');
});

test('a clock that was ahead is put right the next time it is used', async () => {
  clock = new Date('2027-03-02T09:00:00Z');
  await list();
  clock = new Date('2026-03-02T09:00:00Z');
  expect((await list())[0]?.lastUsedAt).toBe('2026-03-02T09:00:00.000Z');
});

test('Orbit still opens when nothing can be written', async () => {
  const complain = vi.spyOn(console, 'warn').mockImplementation(() => {});
  db.exec('PRAGMA query_only = 1');
  expect((await call('GET', '/api/session')).json()).toMatchObject({ state: 'signed_in' });
  expect(complain).toHaveBeenCalled();
  complain.mockRestore();
});

test('the device in use cannot be removed by mistake', async () => {
  const reply = await call('DELETE', `/api/devices/${(await list())[0]?.id}`);
  expect(reply.statusCode).toBe(409);
  expect(await list()).toHaveLength(1);
});

test('a Person sees and removes only their own devices', async () => {
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  const sam = add('sam');
  expect(await list(sam)).toHaveLength(1);
  const alexs = (await list())[0]?.id;
  expect((await call('DELETE', `/api/devices/${alexs}`, sam)).statusCode).toBe(404);
  expect(await list()).toHaveLength(1);
});
