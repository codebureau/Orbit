/**
 * Database changes, oldest first. Append only: never edit or reorder one that has been released,
 * because each database remembers how many it has already run.
 */
export const migrations: readonly string[] = [
  // 1: people, households and signed-in devices
  `
  CREATE TABLE household (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    time_zone TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE person (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE household_person (
    household_id TEXT NOT NULL REFERENCES household (id),
    person_id TEXT NOT NULL REFERENCES person (id),
    PRIMARY KEY (person_id, household_id)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE device (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES person (id),
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  ) STRICT;
  -- At most one unused code per person. Using a code deletes it.
  CREATE TABLE device_code (
    person_id TEXT PRIMARY KEY REFERENCES person (id),
    code_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL
  ) STRICT;
  `,
];
