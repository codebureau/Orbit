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
  const noted = db
    .prepare(
      `INSERT OR REPLACE INTO leaver (household_id, person_id, left_at)
       SELECT household_id, person_id, ? FROM household_person WHERE household_id = ? AND person_id = ?`,
    )
    .run(now.toISOString(), householdId, personId);
  if (noted.changes === 0) return;
  db.prepare(
    `INSERT OR REPLACE INTO leaver_device (token_hash, person_id, left_at)
     SELECT token_hash, person_id, ? FROM device WHERE person_id = ?`,
  ).run(now.toISOString(), personId);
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
     JOIN leaver ON leaver.person_id = leaver_device.person_id
     JOIN person ON person.id = leaver.person_id
     WHERE token_hash = ? AND household_id = ? AND leaver.left_at > ?`,
  );
  for (const token of tokens) {
    const row = find.get(sha256(token), householdId, keptSince(now));
    if (row && sameName(String(row.name), name)) return String(row.id);
  }
  return undefined;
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
  // These say what they are about without the database knowing.
  db.prepare(`DELETE FROM same_as WHERE real_id ${among}`).run(these);
  db.prepare(`DELETE FROM fix WHERE about ${among}`).run(these);
  db.prepare(
    'DELETE FROM reminder_day WHERE EXISTS (SELECT 1 FROM json_each(?) WHERE instr(kind, value) > 0)',
  ).run(these);
  db.prepare(`DELETE FROM ${table} WHERE ${key} ${among}`).run(these);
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
      deleteAll(db, 'routine', theirs('routine'));
      deleteAll(db, 'item', items);
      noteBack(db, String(household_id), String(person_id));
    }
    db.prepare('DELETE FROM leaver_device WHERE left_at <= ?').run(before);
  });
}
