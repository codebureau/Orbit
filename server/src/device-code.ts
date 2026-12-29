// Lets someone back in when no signed-in device is left. Run on the server: npm run device-code
import { readConfig } from './config.ts';
import { openDb } from './db.ts';
import { CODE_MINUTES, createDeviceCode } from './people.ts';

const db = openDb(readConfig(process.env).dataDir);
const people = db
  .prepare(`SELECT id, name FROM person WHERE id IN (SELECT person_id FROM household_person)
     ORDER BY created_at`)
  .all();
const wanted = process.argv[2];
const matches = wanted ? people.filter((person) => person.name === wanted) : people;
const [person] = matches;

if (person && matches.length === 1) {
  const { code } = createDeviceCode(db, String(person.id), new Date());
  console.log(
    `Code to sign in a device as ${person.name}: ${code} (works for ${CODE_MINUTES} minutes)`,
  );
} else if (people.length === 0) {
  console.log('Orbit has not been set up yet. Use the setup code in the server log.');
  process.exitCode = 1;
} else {
  console.log(`Say who it is for: ${people.map((p) => p.name).join(', ')}`);
  process.exitCode = 1;
}
db.close();
