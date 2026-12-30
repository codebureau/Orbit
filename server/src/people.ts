import { randomUUID } from 'node:crypto';
import type { Household, Person } from '../../shared/src/api.ts';
import { hashCode, newCode, newToken, sha256 } from './codes.ts';
import { type Db, transaction } from './db.ts';
import { signOut } from './devices.ts';
import { comingBack, isTheirs, noteBack, stillTheirs } from './leavers.ts';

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
    db.prepare(
      'INSERT INTO household_person (household_id, person_id, can_invite) VALUES (?, ?, 1)',
    ).run(household, person);
    return addDevice(db, person, now);
  });
}

/** `tokens` are what the browser still has from before. */
function addDevice(db: Db, personId: string, now: Date, tokens: string[] = []): string {
  const token = newToken();
  db.prepare('INSERT INTO device (id, person_id, token_hash, created_at) VALUES (?, ?, ?, ?)').run(
    randomUUID(),
    personId,
    sha256(token),
    now.toISOString(),
  );
  stillTheirs(db, personId, tokens, token);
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
export function redeemDeviceCode(
  db: Db,
  code: string,
  now: Date,
  tokens: string[] = [],
): string | undefined {
  return transaction(db, () => {
    const row = db
      .prepare('DELETE FROM device_code WHERE code_hash = ? AND expires_at > ? RETURNING person_id')
      .get(hashCode(code), now.toISOString());
    return row ? addDevice(db, String(row.person_id), now, tokens) : undefined;
  });
}

/**
 * Joins a Household as someone new, or as who they were if they left it a short while ago. `tokens` are what
 * their browser still has from before. Returns their device's token, or undefined if the code is wrong or
 * expired. The answer may never reach the phone, so the code works again until that Person has
 * opened Orbit. It then replaces the device that never did, rather than adding the Person twice. For someone
 * who came back it takes one of their devices too.
 */
export function acceptInvitation(
  db: Db,
  code: string,
  now: Date,
  tokens: string[] = [],
): string | undefined {
  return transaction(db, () => {
    const invitation = db
      .prepare('SELECT * FROM invitation WHERE code_hash = ? AND expires_at > ?')
      .get(hashCode(code), now.toISOString());
    if (!invitation) return undefined;
    if (invitation.person_id !== null) {
      const personId = String(invitation.person_id);
      const devices = db
        .prepare('SELECT id, last_used_at FROM device WHERE person_id = ?')
        .all(personId);
      if (devices.some((device) => device.last_used_at !== null)) return undefined;
      if (invitation.back === 1 && !isTheirs(db, personId, tokens)) return undefined;
      for (const { id } of devices) signOut(db, String(id));
      return addDevice(db, personId, now, tokens);
    }
    const [householdId, name] = [String(invitation.household_id), String(invitation.name)];
    const back = comingBack(db, { householdId, name, tokens }, now);
    const personId = back ?? randomUUID();
    if (back) {
      noteBack(db, householdId, back);
    } else {
      db.prepare('INSERT INTO person (id, name, created_at) VALUES (?, ?, ?)').run(
        personId,
        name,
        now.toISOString(),
      );
    }
    db.prepare(
      `INSERT INTO household_person (household_id, person_id, can_change, watching_since, sees_all)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      householdId,
      personId,
      Number(invitation.can_change),
      now.toISOString(),
      Number(invitation.sees_all),
    );
    db.prepare('UPDATE invitation SET person_id = ?, back = ? WHERE id = ?').run(
      personId,
      back ? 1 : 0,
      String(invitation.id),
    );
    return addDevice(db, personId, now, tokens);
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
      `SELECT household.id, household.name, household.time_zone, can_change,
         hears_others, hears_given, hears_dealt,
         (SELECT count(*) FROM household_person AS other WHERE other.household_id = household.id) AS here
       FROM household
       JOIN household_person ON household_person.household_id = household.id
       WHERE household_person.person_id = ? ORDER BY household.created_at, household.id`,
    )
    .all(personId)
    .map((row) => ({
      id: String(row.id),
      name: String(row.name),
      timeZone: String(row.time_zone),
      canChange: row.can_change === 1,
      ...(Number(row.here) > 1 && {
        hearsOthers: row.hears_others === 1,
        hearsGiven: row.hears_given === 1,
        hearsDealt: row.hears_dealt === 1,
      }),
    }));
}
