import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BackupState } from '../../shared/src/api.ts';
import { openDb, schemaVersion } from './db.ts';
import { everythingOf } from './itemsOf.ts';
import { migrations } from './migrations.ts';

/** One a day is about two weeks. */
const KEEP = 14;
const HOUR_MS = 60 * 60 * 1000;
const EVERY_MS = 24 * HOUR_MS;
/** Long enough that a server switched off for a weekend says nothing. */
const LATE_MS = 3 * EVERY_MS;
/** Long enough for the computer that makes the copies to be off for a few days. */
const COPY_LATE_MS = 7 * EVERY_MS;
const NAME = /^orbit-\d{8}T\d{6}Z-schema(\d+)\.sqlite$/;

const folder = (dataDir: string) => join(dataDir, 'backups');
export const schemaOf = (name: string) => Number(NAME.exec(name)?.[1]);

/** Newest first. The names sort by time. */
export function listBackups(dataDir: string): string[] {
  if (!existsSync(folder(dataDir))) return [];
  return readdirSync(folder(dataDir))
    .filter((name) => NAME.test(name))
    .sort()
    .reverse();
}

/** The newest backup this release can read. */
export const readable = (dataDir: string) =>
  listBackups(dataDir).find((name) => schemaOf(name) <= migrations.length);

/**
 * When the newest was made. Only a good one gets a name, so this is when Orbit was last safe. One
 * made while the server's clock was ahead says nothing.
 */
export const lastBackup = (dataDir: string, now: Date): Date | undefined =>
  listBackups(dataDir)
    .map(madeAt)
    .find((at) => at && at <= now);

/** Undefined unless it is exactly a name Orbit gives, so one that someone renamed is never Orbit's. */
export function madeAt(name: string): Date | undefined {
  const [, date, time] = (NAME.test(name) && /-(\d{8})T(\d{6})Z/.exec(name)) || [];
  if (!date || !time) return undefined;
  const pairs = time.match(/../g)?.join(':');
  const at = new Date(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}T${pairs}Z`);
  return Number.isNaN(at.getTime()) ? undefined : at;
}

export function backupState(dataDir: string, now: Date): BackupState {
  try {
    const last = lastBackup(dataDir, now);
    return {
      at: last?.toISOString() ?? null,
      late: !last || now.getTime() - last.getTime() > LATE_MS,
      ...noted(dataDir, now),
    };
  } catch {
    // They can't be read, so nobody can say that there is one. The rest of Orbit still works.
    return { at: null, late: true };
  }
}

/** The note is only about copies: if it can't be read, the backups are still there. */
function noted(dataDir: string, now: Date): Pick<BackupState, 'copy'> {
  try {
    return copyState(dataDir, now);
  } catch {
    return {};
  }
}

const copiedFile = (dataDir: string) => join(folder(dataDir), 'copied.txt');

/**
 * Remembers the newest backup that has reached another computer, and when Orbit heard. Null: copies
 * are no longer expected.
 */
export function noteCopied(dataDir: string, name: string | null, now: Date): void {
  if (name === null) {
    rmSync(copiedFile(dataDir), { force: true });
    return;
  }
  if (!madeAt(name)) throw new Error(`${name} is not the name of a backup`);
  mkdirSync(folder(dataDir), { recursive: true });
  writeFileSync(copiedFile(dataDir), `${name}\n${now.toISOString()}\n`);
}

/** One copied by hand counts, but only where they are expected. */
export const copiesExpected = (dataDir: string) => existsSync(copiedFile(dataDir));

/**
 * Nothing until the first, so nobody is told off for copying them by hand. Late goes by when Orbit
 * last heard: if the server stops making new ones, the computer that copies them isn't to blame. A
 * time to come was noted while the clock was wrong, so it says nothing about now.
 */
function copyState(dataDir: string, now: Date): Pick<BackupState, 'copy'> {
  if (!copiesExpected(dataDir)) return {};
  const [name = '', heard = ''] = readFileSync(copiedFile(dataDir), 'utf8').split('\n');
  const at = madeAt(name);
  const since = now.getTime() - Date.parse(heard);
  if (!at || Number.isNaN(since)) return {};
  return { copy: { at: at.toISOString(), late: Math.abs(since) > COPY_LATE_MS } };
}

/** Backs up once a day while Orbit runs, and soon after it starts if it has been longer than that. */
export function startBackups(dataDir: string, clock: () => Date, everyMs = HOUR_MS / 6) {
  const check = () => {
    try {
      const last = lastBackup(dataDir, clock());
      if (last && clock().getTime() - last.getTime() < EVERY_MS) return;
      const made = takeBackup(dataDir, clock());
      if (made) console.log(`Backed up to ${made.name}`);
    } catch (error) {
      console.error('The backup failed, and will be tried again:', error);
    }
  };
  check();
  const timer = setInterval(check, everyMs);
  return () => clearInterval(timer);
}

export interface Rehearsal {
  households: number;
  items: number;
  routines: number;
}

/**
 * Restores a copy somewhere else and opens it as this release would, which is the only way to know
 * that it could be used. Throws if it can't.
 */
export function rehearse(path: string): Rehearsal {
  const folder = mkdtempSync(join(tmpdir(), 'orbit-rehearsal-'));
  try {
    putBack(path, join(folder, 'orbit.sqlite'));
    const db = openDb(folder);
    try {
      const all = db
        .prepare(
          `SELECT id, time_zone, person_id FROM household JOIN household_person ON household_id = id`,
        )
        .all()
        .map((row) => {
          const home = {
            id: String(row.id),
            timeZone: String(row.time_zone),
            viewer: String(row.person_id),
          };
          return { home: home.id, ...everythingOf(db, home, new Date()) };
        });
      // As each Person sees it, so most of it more than once.
      const count = (ids: string[]) => new Set(ids).size;
      return {
        households: count(all.map(({ home }) => home)),
        items: count(all.flatMap(({ items }) => items.map(({ id }) => id))),
        routines: count(all.flatMap(({ routines }) => routines.map(({ id }) => id))),
      };
    } finally {
      db.close();
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * Copies the database, which may be in use, and proves the copy can be restored before it counts. It
 * never changes the database's structure, so an older or newer release can run it, but only a release
 * that can read it can prove it. Undefined if there is no database yet.
 */
export function takeBackup(
  dataDir: string,
  now: Date,
): { name: string; tooNew: boolean } | undefined {
  const path = join(dataDir, 'orbit.sqlite');
  if (!existsSync(path)) return undefined;
  mkdirSync(folder(dataDir), { recursive: true });
  const part = join(folder(dataDir), 'unfinished');
  rmSync(part, { force: true });
  const db = new DatabaseSync(path);
  let schema: number;
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.prepare('VACUUM INTO ?').run(part);
    schema = check(part);
    if (schema <= migrations.length) rehearse(part);
  } finally {
    db.close();
  }
  const time = now.toISOString().replace(/[-:]|\.\d+/g, '');
  const name = `orbit-${time}-schema${schema}.sqlite`;
  renameSync(part, join(folder(dataDir), name));
  removeOld(dataDir);
  return { name, tooNew: schema > migrations.length };
}

/** Keeps the newest few, and always the newest of each structure, so any release can go back. */
function removeOld(dataDir: string): void {
  const seen = new Set<number>();
  for (const [index, name] of listBackups(dataDir).entries()) {
    const newestOfItsKind = !seen.has(schemaOf(name));
    seen.add(schemaOf(name));
    if (index >= KEEP && !newestOfItsKind) rmSync(join(folder(dataDir), name));
  }
}

/** Fails unless the file is a sound database. Returns its structure's version. */
export function check(path: string): number {
  const db = new DatabaseSync(path);
  try {
    const result = db.prepare('PRAGMA integrity_check').get()?.integrity_check;
    if (result !== 'ok') throw new Error(`The copy is damaged: ${result}`);
    return schemaVersion(db);
  } finally {
    db.close();
  }
}

/** Replaces the database with a backup. Orbit must be stopped. */
export function restoreBackup(dataDir: string, name: string): void {
  if (!listBackups(dataDir).includes(name)) {
    throw new Error(
      `There is no backup called ${name}. Newest first:\n${listBackups(dataDir).join('\n')}`,
    );
  }
  if (schemaOf(name) > migrations.length) {
    throw new Error(`${name} was made by a newer release, which this one can't read`);
  }
  const path = join(dataDir, 'orbit.sqlite');
  putBack(join(folder(dataDir), name), path);
}

function putBack(backup: string, path: string): void {
  const part = `${path}.restoring`;
  rmSync(part, { force: true });
  const from = new DatabaseSync(backup);
  try {
    from.prepare('VACUUM INTO ?').run(part);
  } finally {
    from.close();
  }
  check(part);
  // Recent changes to the old database, which must not be applied to this one.
  for (const suffix of ['-wal', '-shm']) rmSync(path + suffix, { force: true });
  renameSync(part, path);
}
