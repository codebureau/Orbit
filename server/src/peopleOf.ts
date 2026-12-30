import type { People } from '../../shared/src/api.ts';
import type { Db } from './db.ts';
import type { Home } from './seen.ts';
import { seesAll } from './sight.ts';

/** Who is here and invited, as one Person sees it. */
export function peopleOf(
  db: Db,
  { id: householdId, viewer }: Pick<Home, 'id' | 'viewer'>,
  now: Date,
): People {
  // What is shared with someone else would hint at what this Person can't see.
  const all = seesAll(db, householdId, viewer);
  const topics = db
    .prepare('SELECT person_id, topic FROM topic_shared WHERE household_id = ? ORDER BY topic')
    .all(all ? householdId : '');
  const people = db
    .prepare(
      `SELECT person.id, name, can_invite, can_change, sees_all, EXISTS (SELECT 1 FROM device
         WHERE person_id = person.id AND last_used_at IS NOT NULL) AS opened FROM household_person JOIN person ON person.id = person_id
       WHERE household_id = ? ORDER BY person.created_at, name`,
    )
    .all(householdId);
  const invitations = db
    .prepare(
      `SELECT id, name, expires_at, can_change, sees_all FROM invitation
       WHERE household_id = ? AND person_id IS NULL AND expires_at > ? ORDER BY expires_at, id`,
    )
    .all(householdId, now.toISOString());
  return {
    people: people.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      canInvite: row.can_invite === 1,
      canChange: row.can_change === 1,
      seesAll: row.sees_all === 1,
      topics: topics.filter((one) => one.person_id === row.id).map(({ topic }) => String(topic)),
      opened: row.opened === 1,
    })),
    invited: invitations.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      expiresAt: String(row.expires_at),
      canChange: row.can_change === 1,
      seesAll: row.sees_all === 1,
    })),
  };
}
