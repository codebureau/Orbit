import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildApp } from '../src/app.ts';
import { type Db, migrate, openDb } from '../src/db.ts';
import { migrations } from '../src/migrations.ts';
import { setUp } from '../src/people.ts';

let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let cookie: string;
let tea: string;

beforeEach(async () => {
  clock = new Date('2026-03-02T00:00:00.000Z');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = { personName: 'Alex', householdName: 'Sample House', timeZone: 'UTC' };
  cookie = `orbit_device=${setUp(db, names, clock)}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  tea = randomUUID();
  await send('POST', '/tracked', { id: tea, name: 'Tea', ago: 0 });
});
afterEach(async () => {
  await app.close();
  db.close();
});

async function send(method: 'POST' | 'PUT', path: string, payload: object) {
  const url = `/api/households/${home}${path}`;
  const reply = await app.inject({ method, url, payload, headers: { cookie } });
  expect(reply.statusCode, reply.body).toBe(200);
  return reply.json();
}
const takes = async (days: number, ago = 0): Promise<number> =>
  (await send('PUT', `/items/${tea}/lead-time`, { days, ago }))[0].leadDays;
const kept = (from: DatabaseSync = db) =>
  from
    .prepare(
      "SELECT set_at, value FROM past_answer WHERE question = 'leadDays' ORDER BY item_id, set_at",
    )
    .all()
    .map(({ set_at, value }) => [set_at, value]);

test('each Lead time is kept with when it was said', async () => {
  await takes(7);
  clock = new Date('2026-04-02T00:00:00.000Z');
  await takes(10);
  expect(kept()).toEqual([
    ['2026-03-02T00:00:00.000Z', 7],
    ['2026-04-02T00:00:00.000Z', 10],
  ]);
});

test('sent twice it is one, and one too late to count is not kept', async () => {
  clock = new Date('2026-04-02T00:00:00.000Z');
  await takes(10);
  // Sent again, it is a little out, because how long ago is in whole seconds.
  clock = new Date('2026-04-02T00:00:10.400Z');
  await takes(10, 10);
  expect(await takes(3, 24 * 60 * 60)).toBe(10);
  expect(kept()).toEqual([['2026-04-02T00:00:00.000Z', 10]]);
});

test('one said of an Item someone else had already added is kept with theirs', async () => {
  const mine = randomUUID();
  await send('POST', '/tracked', { id: mine, name: 'tea', ago: 0 });
  await send('PUT', `/items/${mine}/lead-time`, { days: 5, ago: 0 });
  expect(db.prepare("SELECT item_id FROM past_answer WHERE question = 'leadDays'").all()).toEqual([
    { item_id: tea },
  ]);
});

test('of two said almost at once, what is kept is what stands', async () => {
  await takes(10);
  expect(await takes(3, 5)).toBe(3);
  expect(kept()).toEqual([['2026-03-02T00:00:00.000Z', 3]]);
});

test('those there already are kept from when they were said, if that is known', () => {
  const old = new DatabaseSync(':memory:');
  migrate(old, migrations.slice(0, 26));
  old.exec(`INSERT INTO person (id, name, created_at) VALUES ('p', 'Alex', '2026-01-01');
    INSERT INTO household VALUES ('h', 'Sample House', 'UTC', '2026-01-01');
    INSERT INTO item (id, household_id, name, created_at, created_by, lead_days, lead_set_at) VALUES
      ('a', 'h', 'Tea', '2026-01-01', 'p', 7, '2026-02-01T00:00:00.000Z'),
      ('b', 'h', 'Cat litter', '2026-01-01', 'p', 0, NULL),
      ('c', 'h', 'Dish soap', '2026-01-01', 'p', NULL, NULL);`);
  migrate(old);
  expect(kept(old)).toEqual([
    ['2026-02-01T00:00:00.000Z', 7],
    ['', 0],
  ]);
  old.close();
});
