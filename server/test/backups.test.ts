import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildApp } from '../src/app.ts';
import {
  backupState,
  lastBackup,
  listBackups,
  noteCopied,
  readable,
  rehearse,
  restoreBackup,
  startBackups,
  takeBackup,
} from '../src/backups.ts';
import { type Db, migrate, openDb } from '../src/db.ts';
import { migrations } from '../src/migrations.ts';
import { setUp } from '../src/people.ts';

let dir: string;
let open: Db[];
const at = (minute: number) => new Date(Date.UTC(2026, 2, 2, 7, minute));
const database = () => {
  const db = openDb(dir);
  open.push(db);
  return db;
};
const addPerson = (db: Db, name: string) =>
  db.prepare("INSERT INTO person VALUES (?, ?, '2026-03-02')").run(name, name);
const names = (db: Db) =>
  db
    .prepare('SELECT name FROM person ORDER BY name')
    .all()
    .map((r) => r.name);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orbit-'));
  open = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const db of open) if (db.isOpen) db.close();
  rmSync(dir, { recursive: true });
});

test('a backup includes the latest changes, while Orbit is still running', () => {
  const db = database();
  addPerson(db, 'Alex');
  const made = takeBackup(dir, at(0));
  expect(made).toEqual({
    name: `orbit-20260302T070000Z-schema${migrations.length}.sqlite`,
    tooNew: false,
  });
  addPerson(db, 'Sam');
  expect(names(db)).toEqual(['Alex', 'Sam']);
  db.close();
  restoreBackup(dir, made?.name ?? '');
  expect(names(database())).toEqual(['Alex']);
});

test('a whole Household is the same after its backup is restored', async () => {
  const now = () => at(0);
  const db = database();
  const names = { personName: 'Alex', householdName: 'Sample House', timeZone: 'Australia/Sydney' };
  const cookie = `orbit_device=${setUp(db, names, now())}`;
  const base = `/api/households/${db.prepare('SELECT id FROM household').get()?.id}`;
  const use = async (from: Db) => {
    const app = await buildApp({ db: from, now });
    const send = async (method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) => {
      const headers = { cookie, 'orbit-answer': 'everything' };
      const reply = await app.inject({ method, url: `${base}${path}`, payload, headers });
      expect(reply.statusCode, reply.body).toBe(200);
      return reply.json();
    };
    return { app, send };
  };
  const { app, send } = await use(db);
  const [tablets, tea, routine, order] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await send('POST', '/tracked', { id: tablets, name: 'Cat tablets', ago: 0 });
  await send('POST', '/items', { id: tea, name: 'Tea', lowId: randomUUID(), ago: 0 });
  await send('POST', `/items/${tea}/orders`, { id: order, ago: 0 });
  await send('POST', '/routines', { id: routine, name: 'Cat treatment', ago: 0 });
  const version = randomUUID();
  const part = { version, name: null, every: 1, unit: 'month', startsOn: '2026-03-02', ago: 0 };
  await send('PUT', `/routines/${routine}/parts/${randomUUID()}`, part);
  const portion = { version: randomUUID(), name: 'Miso', itemId: tablets, halves: 1, ago: 0 };
  await send('PUT', `/routines/${routine}/portions/${randomUUID()}`, portion);
  await send('POST', `/items/${tablets}/count`, { id: randomUUID(), halves: 9, ago: 0 });
  await send('POST', `/routines/${routine}/done`, { id: randomUUID(), on: '2026-03-02', ago: 0 });
  const [photo, bytes] = [randomUUID(), Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3])];
  const data = bytes.toString('base64');
  await send('PUT', `/items/${tea}/photo`, { id: photo, data, was: null, ago: 0 });
  const before = await send('GET', '/items');

  const name = takeBackup(dir, at(0))?.name ?? '';
  expect(rehearse(join(dir, 'backups', name))).toEqual({ households: 1, items: 2, routines: 1 });
  await send('PUT', `/items/${tea}/removed`, { ago: 0 });
  await app.close();
  db.close();
  restoreBackup(dir, name);
  // Still signed in, with everything as it was.
  const after = await use(database());
  expect(await after.send('GET', '/items')).toEqual(before);
  const url = `${base}/photos/${photo}`;
  expect((await after.app.inject({ url, headers: { cookie } })).rawPayload).toEqual(bytes);
  await after.app.close();
});

test('one is made each day while Orbit runs, and soon after a start that finds an old one', () => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  database();
  let clock = at(0);
  const hours = (count: number) => {
    clock = new Date(at(0).getTime() + count * 3_600_000);
  };
  vi.useFakeTimers();
  let stop = startBackups(dir, () => clock, 1000);
  expect(listBackups(dir)).toHaveLength(1);
  hours(23);
  vi.advanceTimersByTime(1000);
  expect(listBackups(dir)).toHaveLength(1);
  hours(24);
  vi.advanceTimersByTime(1000);
  expect(lastBackup(dir, clock)).toEqual(clock);
  stop();
  hours(30);
  stop = startBackups(dir, () => clock, 1000);
  expect(listBackups(dir)).toHaveLength(2);
  stop();
  hours(60);
  startBackups(dir, () => clock, 1000)();
  expect(listBackups(dir)).toHaveLength(3);
});

test('one that could not be used is not kept, and that is noticed after three days', () => {
  const problem = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const db = database();
  setUp(db, { personName: 'Alex', householdName: 'Sample House', timeZone: 'UTC' }, at(0));
  expect(backupState(dir, at(0))).toEqual({ at: null, late: true });
  takeBackup(dir, at(0));
  // Sound as a file, but not something Orbit could open.
  db.exec('ALTER TABLE item RENAME TO lost');
  const days = (count: number) => new Date(at(0).getTime() + count * 86_400_000);
  startBackups(dir, () => days(3), 1000)();
  expect(problem).toHaveBeenCalledOnce();
  expect(listBackups(dir)).toHaveLength(1);
  expect(backupState(dir, days(3))).toEqual({ at: at(0).toISOString(), late: false });
  expect(backupState(dir, new Date(days(3).getTime() + 1000)).late).toBe(true);
});

test('before Orbit has been used there is nothing to back up', () => {
  expect(takeBackup(dir, at(0))).toBeUndefined();
  expect(readdirSync(dir)).toEqual([]);
});

test('changes not yet merged into the old database never leak into the restored one', () => {
  const db = database();
  addPerson(db, 'Alex');
  const name = takeBackup(dir, at(0))?.name ?? '';
  db.exec('PRAGMA wal_autocheckpoint = 0');
  addPerson(db, 'Sam');
  // As if Orbit had been killed: its recent changes are left in a separate file.
  const left = ['orbit.sqlite-wal', 'orbit.sqlite-shm'];
  expect(readdirSync(dir)).toEqual(expect.arrayContaining(left));
  db.close();
  for (const file of left) writeFileSync(join(dir, file), 'left over');
  restoreBackup(dir, name);
  expect(readdirSync(dir)).not.toEqual(expect.arrayContaining(left));
  expect(names(database())).toEqual(['Alex']);
});

test('the newest fourteen are kept, and the newest an older release can read', () => {
  const old = new DatabaseSync(join(dir, 'orbit.sqlite'));
  migrate(old, migrations.slice(0, 2));
  old.close();
  takeBackup(dir, at(0));
  takeBackup(dir, at(1));
  database();
  for (let minute = 2; minute < 18; minute++) takeBackup(dir, at(minute));
  const kept = listBackups(dir);
  expect(kept).toHaveLength(15);
  expect(kept[0]).toContain('T0717');
  expect(kept.at(-1)).toBe('orbit-20260302T070100Z-schema2.sqlite');
});

test('a database from a newer release is backed up, but not restored by this one', () => {
  const db = database();
  const old = takeBackup(dir, at(0))?.name;
  db.exec(`PRAGMA user_version = ${migrations.length + 1}`);
  const made = takeBackup(dir, at(1));
  expect(made?.tooNew).toBe(true);
  expect(readable(dir)).toBe(old);
  db.close();
  expect(() => restoreBackup(dir, made?.name ?? '')).toThrow(/newer release/);
});

test('a damaged or unknown backup leaves the database as it was', () => {
  const db = database();
  addPerson(db, 'Alex');
  db.close();
  const name = takeBackup(dir, at(0))?.name ?? '';
  writeFileSync(join(dir, 'backups', name), 'not a database');
  expect(() => restoreBackup(dir, name)).toThrow();
  expect(() => restoreBackup(dir, '../orbit.sqlite')).toThrow(/no backup called/);
  expect(names(database())).toEqual(['Alex']);
});

test('once copies are made by themselves, a week without one is noticed', () => {
  database();
  const made = takeBackup(dir, at(0))?.name ?? '';
  const days = (count: number) => new Date(at(0).getTime() + count * 24 * 60 * 60 * 1000);
  // Someone who copies them by hand, or not at all, isn't told off.
  expect(backupState(dir, at(1))).not.toHaveProperty('copy');
  noteCopied(dir, made, at(1));
  expect(backupState(dir, days(7)).copy).toEqual({ at: at(0).toISOString(), late: false });
  expect(backupState(dir, days(8)).copy).toMatchObject({ late: true });
  expect(() => noteCopied(dir, '../../orbit.sqlite', at(1))).toThrow(/not the name/);
  expect(listBackups(dir)).toEqual([made]);
  // The server has made nothing newer, which isn't the fault of the computer that copies them.
  noteCopied(dir, made, days(8));
  expect(backupState(dir, days(9))).toMatchObject({ late: true, copy: { late: false } });
  // Noted while the clock was a year ahead.
  noteCopied(dir, made, days(365));
  expect(backupState(dir, days(9)).copy).toMatchObject({ late: true });
  // A bad note says nothing, and doesn't hide the backups.
  const note = join(dir, 'backups', 'copied.txt');
  for (const bad of ['', made, 'orbit-20269999T999999Z-schema4.sqlite\n2026-03-02T07:00:00Z']) {
    writeFileSync(note, bad);
    expect(backupState(dir, at(1))).toEqual({ at: at(0).toISOString(), late: false });
  }
  noteCopied(dir, null, at(1));
  expect(backupState(dir, days(8))).not.toHaveProperty('copy');
});
