import { randomUUID } from 'node:crypto';
import type { Household, Person } from '../../shared/src/api.ts';
import { hashCode, newCode, newToken, sha256 } from './codes.ts';
import { type Db, transaction } from './db.ts';

export const CODE_MINUTES = 10;

export interface SetupDetails {
  personName: string;
  householdName: string;
  timeZone: string;
}

export function isSetUp(db: Db): boolean {
  return db.prepare('SELECT 1 FROM person LIMIT 1').get() !== undefined;
}

/** Creates the first Person and Household. Returns a device token, or undefined if already set up. */
export function setUp(db: Db, details: SetupDetails, now: Date): string | undefined {
  return transaction(db, () => {
    if (isSetUp(db)) return undefined;
    const at = now.toISOString();
    const person = randomUUID();
    const household = randomUUID();
    db.prepare('INSERT INTO person (id, name, created_at) VALUES (?, ?, ?)').run(
      person,
      details.personName,
      at,
    );
    db.prepare('INSERT INTO household (id, name, time_zone, created_at) VALUES (?, ?, ?, ?)').run(
      household,
      details.householdName,
      details.timeZone,
      at,
    );
    db.prepare('INSERT INTO household_person (household_id, person_id) VALUES (?, ?)').run(
      household,
      person,
    );
    return addDevice(db, person, now);
  });
}

function addDevice(db: Db, personId: string, now: Date): string {
  const token = newToken();
  db.prepare('INSERT INTO device (id, person_id, token_hash, created_at) VALUES (?, ?, ?, ?)').run(
    randomUUID(),
    personId,
    sha256(token),
    now.toISOString(),
  );
  return token;
}

/** Replaces any earlier unused code for this Person. */
export function createDeviceCode(db: Db, personId: string, now: Date, askedBy?: string) {
  const code = newCode();
  const expiresAt = new Date(now.getTime() + CODE_MINUTES * 60_000).toISOString();
  db.prepare(
    `INSERT OR REPLACE INTO device_code (person_id, code_hash, expires_at, device_id)
     VALUES (?, ?, ?, ?)`,
  ).run(personId, hashCode(code), expiresAt, askedBy ?? null);
  return { code, expiresAt };
}

/** Signs in a new device. Returns its token, or undefined if the code is wrong, used or expired. */
export function redeemDeviceCode(db: Db, code: string, now: Date): string | undefined {
  return transaction(db, () => {
    const row = db
      .prepare('DELETE FROM device_code WHERE code_hash = ? AND expires_at > ? RETURNING person_id')
      .get(hashCode(code), now.toISOString());
    return row ? addDevice(db, String(row.person_id), now) : undefined;
  });
}

export function signedIn(db: Db, token: string): { person: Person; deviceId: string } | undefined {
  const row = db
    .prepare(
      `SELECT person.id, person.name, device.id AS device_id FROM device JOIN person ON person.id = device.person_id
       WHERE device.token_hash = ?`,
    )
    .get(sha256(token));
  return (
    row && {
      person: { id: String(row.id), name: String(row.name) },
      deviceId: String(row.device_id),
    }
  );
}

export function householdsOf(db: Db, personId: string): Household[] {
  return db
    .prepare(
      `SELECT household.id, household.name, household.time_zone FROM household
       JOIN household_person ON household_person.household_id = household.id
       WHERE household_person.person_id = ? ORDER BY household.created_at, household.id`,
    )
    .all(personId)
    .map((row) => ({
      id: String(row.id),
      name: String(row.name),
      timeZone: String(row.time_zone),
    }));
}
