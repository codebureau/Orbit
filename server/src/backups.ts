import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { schemaVersion } from './db.ts';
import { migrations } from './migrations.ts';

const KEEP = 10;
const NAME = /^orbit-\d{8}T\d{6}Z-schema(\d+)\.sqlite$/;

const folder = (dataDir: string) => join(dataDir, 'backups');
const schemaOf = (name: string) => Number(NAME.exec(name)?.[1]);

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
 * Copies the database, which may be in use, and checks the copy. It never changes the database's
 * structure, so an older or newer release can run it. Undefined if there is no database yet.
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
function check(path: string): number {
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
  const part = `${path}.restoring`;
  rmSync(part, { force: true });
  const from = new DatabaseSync(join(folder(dataDir), name));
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
