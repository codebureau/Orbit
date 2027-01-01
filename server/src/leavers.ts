import { sameName } from '../../shared/src/names.ts';
import { sha256 } from './codes.ts';
import { type Db, transaction } from './db.ts';

// What someone who leaves had marked Just me is kept, unseen, in case they come back (ADR-0010).

export const KEPT_DAYS = 30;
const keptSince = (now: Date) => new Date(now.getTime() - KEPT_DAYS * 86_400_000).toISOString();

/**
 * Notes that someone is leaving, and which devices were theirs. The caller is already in a transaction, and
 * has yet to take them out. Does nothing for someone who has already gone, so the days don't start again.
 */
export function noteLeaving(db: Db, householdId: string, personId: string, now: Date): void {
  const at = now.toISOString();
  const noted = db
    .prepare(
      `INSERT OR REPLACE INTO leaver (household_id, person_id, left_at)
       SELECT household_id, person_id, ? FROM household_person WHERE household_id = ? AND person_id = ?`,
    )
    .run(at, householdId, personId);
  if (noted.changes === 0) return;
  // Any from before are of someone who came back but never opened Orbit, so may still need them.
  db.prepare('UPDATE leaver_device SET left_at = ? WHERE household_id = ? AND person_id = ?').run(
    at,
    householdId,
    personId,
  );
  db.prepare(
    `INSERT OR REPLACE INTO leaver_device (token_hash, household_id, person_id, left_at)
     SELECT token_hash, ?, person_id, ? FROM device WHERE person_id = ?`,
  ).run(householdId, at, personId);
}

/**
 * Who is coming back, if it is them. The name is not enough: whoever invites someone chooses it, and could
 * then read what was marked Just me. So it also has to be on a device that was theirs when they left.
 */
export function comingBack(
  db: Db,
  { householdId, name, tokens }: { householdId: string; name: string; tokens: string[] },
  now: Date,
): string | undefined {
  const find = db.prepare(
    `SELECT person.id, person.name FROM leaver_device
     JOIN leaver USING (household_id, person_id)
     JOIN person ON person.id = leaver.person_id
     WHERE token_hash = ? AND household_id = ? AND leaver.left_at > ?`,
  );
  for (const token of tokens) {
    const row = find.get(sha256(token), householdId, keptSince(now));
    if (row && sameName(String(row.name), name)) return String(row.id);
  }
  return undefined;
}

/**
 * Whether it is them trying again, their first answer having been lost. The code alone is not enough, as
 * whoever invited them has it too.
 */
export const isTheirs = (db: Db, personId: string, tokens: string[]): boolean =>
  tokens.some((token) =>
    db
      .prepare('SELECT 1 FROM leaver_device WHERE person_id = ? AND token_hash = ?')
      .get(personId, sha256(token)),
  );

/**
 * A browser given something new to sign in with is still the device they had, so it can also bring them back
 * to anywhere else they left. The days still count from when they left there.
 */
export function stillTheirs(db: Db, personId: string, tokens: string[], given: string): void {
  const passOn = db.prepare(
    `INSERT OR IGNORE INTO leaver_device (token_hash, household_id, person_id, left_at)
     SELECT ?, household_id, person_id, left_at FROM leaver_device WHERE token_hash = ? AND person_id = ?`,
  );
  for (const token of tokens) passOn.run(sha256(given), sha256(token), personId);
}

/** Once Orbit is open there, only the devices they have now are theirs. */
export function forgetDevicesOf(db: Db, personId: string): void {
  db.prepare(
    `DELETE FROM leaver_device WHERE person_id = ?1
       AND household_id IN (SELECT household_id FROM household_person WHERE person_id = ?1)`,
  ).run(personId);
}

export function noteBack(db: Db, householdId: string, personId: string): void {
  db.prepare('DELETE FROM leaver WHERE household_id = ? AND person_id = ?').run(
    householdId,
    personId,
  );
}

/**
 * Deletes rows and everything that refers to them, and to those in turn. It asks the database what does, so
 * that a table added later isn't missed.
 */
function deleteAll(db: Db, table: string, ids: string[], key = 'id'): void {
  if (ids.length === 0) return;
  const these = JSON.stringify(ids);
  const among = 'IN (SELECT value FROM json_each(?))';
  const references = db
    .prepare(
      `SELECT child.name AS child, link."from" AS column,
         (SELECT name FROM pragma_table_info(child.name) WHERE name IN ('id', 'version') AND pk = 1) AS own
       FROM sqlite_master AS child, pragma_foreign_key_list(child.name) AS link
       WHERE child.type = 'table' AND link."table" = ?`,
    )
    .all(table);
  for (const { child, column, own } of references) {
    if (own === null) {
      db.prepare(`DELETE FROM ${child} WHERE ${column} ${among}`).run(these);
    } else {
      const rows = db.prepare(`SELECT ${own} AS id FROM ${child} WHERE ${column} ${among}`);
      const found = rows.all(these).map(({ id }) => String(id));
      deleteAll(db, String(child), found, String(own));
    }
  }
  forgetMentions(db, ids);
  if (table === 'routine_part' || table === 'routine_portion') {
    // Its own id, which each version of it has.
    const own = `${table.slice('routine_'.length)}_id`;
    const rows = db.prepare(`SELECT ${own} AS id FROM ${table} WHERE ${key} ${among}`).all(these);
    forgetMentions(
      db,
      rows.map(({ id }) => String(id)),
    );
  }
  db.prepare(`DELETE FROM ${table} WHERE ${key} ${among}`).run(these);
}

/** What says what it is about without the database knowing. */
function forgetMentions(db: Db, ids: string[]): void {
  const these = JSON.stringify(ids);
  const among = 'IN (SELECT value FROM json_each(?))';
  db.prepare(`DELETE FROM same_as WHERE real_id ${among}`).run(these);
  db.prepare(`DELETE FROM fix WHERE about ${among}`).run(these);
  db.prepare(
    'DELETE FROM reminder_day WHERE EXISTS (SELECT 1 FROM json_each(?) WHERE instr(kind, value) > 0)',
  ).run(these);
}

/**
 * A Routine that once used something everyone sees took some of it, and how much is left is worked out from
 * that. So which days it was done stay, and nothing that says what it was.
 */
function forgetWords(db: Db, routineId: string, now: Date): void {
  const idsOf = (sql: string) =>
    db
      .prepare(sql)
      .all(routineId)
      .map(({ id }) => String(id));
  deleteAll(db, 'reminder', idsOf('SELECT id FROM reminder WHERE routine_id = ?'));
  db.prepare('DELETE FROM routine_turn WHERE routine_id = ?').run(routineId);
  forgetMentions(db, [routineId, ...idsOf('SELECT id FROM routine_done WHERE routine_id = ?')]);
  for (const table of ['routine_part', 'routine_portion']) {
    db.prepare(`UPDATE ${table} SET name = NULL WHERE routine_id = ?`).run(routineId);
  }
  db.prepare(
    `UPDATE routine SET name = '', note = NULL, topic = NULL, emoji = NULL, assigned = NULL,
       cut_off = NULL, remind_days_before = NULL, remind_at = NULL, tell_days_before = NULL, tell_at = NULL,
       removed_at = coalesce(removed_at, ?) WHERE id = ?`,
  ).run(now.toISOString(), routineId);
}

/** Deletes what was kept for those who left long enough ago, for good. */
export function forgetLeavers(db: Db, now: Date): void {
  const before = keptSince(now);
  transaction(db, () => {
    const gone = db
      .prepare('SELECT household_id, person_id FROM leaver WHERE left_at <= ?')
      .all(before);
    for (const { household_id, person_id } of gone) {
      const theirs = (table: 'item' | 'routine') =>
        db
          .prepare(`SELECT id FROM ${table} WHERE household_id = ? AND only_for = ?`)
          .all(String(household_id), String(person_id))
          .map(({ id }) => String(id));
      const items = theirs('item');
      // An Item and its photos refer to each other.
      for (const id of items) db.prepare('UPDATE item SET photo_id = NULL WHERE id = ?').run(id);
      deleteAll(db, 'item', items);
      // Only what is left of what it used, now that theirs has gone.
      const used = db.prepare('SELECT 1 FROM routine_portion WHERE routine_id = ?');
      for (const id of theirs('routine')) {
        if (used.get(id)) forgetWords(db, id, now);
        else deleteAll(db, 'routine', [id]);
      }
      noteBack(db, String(household_id), String(person_id));
    }
    // Someone back who has yet to open Orbit there may still have to try again.
    db.prepare(
      `DELETE FROM leaver_device WHERE left_at <= ? AND NOT EXISTS (
         SELECT 1 FROM household_person AS here
         WHERE here.household_id = leaver_device.household_id AND here.person_id = leaver_device.person_id)`,
    ).run(before);
  });
  // What was deleted is also still in what SQLite has yet to put away. Every time, as it may have been too
  // busy to the last.
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
}
