import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';
import { migrate, schemaVersion } from '../src/db.ts';

const steps = ['CREATE TABLE a (id INTEGER)', 'CREATE TABLE b (id INTEGER)'];

test('runs each migration once, in order', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, steps.slice(0, 1));
  expect(schemaVersion(db)).toBe(1);
  migrate(db, steps);
  migrate(db, steps);
  expect(schemaVersion(db)).toBe(2);
});

test('a failing migration leaves the database as it was', () => {
  const db = new DatabaseSync(':memory:');
  expect(() => migrate(db, ['CREATE TABLE a (id INTEGER); NOT SQL'])).toThrow();
  expect(schemaVersion(db)).toBe(0);
  expect(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name = 'a'").get()?.n).toBe(0);
});

test('refuses a database from a newer version', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, steps);
  expect(() => migrate(db, steps.slice(0, 1))).toThrow(/newer version/);
});
