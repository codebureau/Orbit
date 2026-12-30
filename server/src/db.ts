import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { todayIn } from '../../shared/src/dates.ts';
import { migrations } from './migrations.ts';

export type Db = DatabaseSync;

export function openDb(dataDir: string): Db {
  if (dataDir !== ':memory:') mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(dataDir === ':memory:' ? dataDir : join(dataDir, 'orbit.sqlite'));
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    // What is deleted is written over, not only forgotten about.
    db.exec('PRAGMA secure_delete = ON');
    migrate(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Run `work` in a transaction: all of it is saved, or none of it. */
export function transaction<T>(db: Db, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function schemaVersion(db: Db): number {
  return Number(db.prepare('PRAGMA user_version').get()?.user_version);
}

export function migrate(db: Db, steps: readonly string[] = migrations): void {
  const from = schemaVersion(db);
  if (from > steps.length) {
    throw new Error('The database was created by a newer version of Orbit');
  }
  // What SQLite can't work out by itself.
  db.function('new_id', () => randomUUID());
  db.function('day_in', (zone, at) => todayIn(String(zone), new Date(String(at))));
  for (const [index, sql] of steps.entries()) {
    if (index < from) continue;
    transaction(db, () => {
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${index + 1}`);
    });
  }
}
