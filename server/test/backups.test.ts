import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { listBackups, readable, restoreBackup, takeBackup } from '../src/backups.ts';
import { type Db, openDb } from '../src/db.ts';
import { migrations } from '../src/migrations.ts';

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

test('the newest ten are kept, and the newest an older release can read', () => {
  const db = database();
  db.exec('PRAGMA user_version = 2');
  takeBackup(dir, at(0));
  takeBackup(dir, at(1));
  db.exec(`PRAGMA user_version = ${migrations.length}`);
  for (let minute = 2; minute < 14; minute++) takeBackup(dir, at(minute));
  const kept = listBackups(dir);
  expect(kept).toHaveLength(11);
  expect(kept[0]).toContain('T0713');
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
