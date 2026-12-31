import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { CameRound } from '../../shared/src/cameRound.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let sam: string;
const on = (day: string, time = '09:00') => {
  clock = new Date(`${day}T${time}:00+11:00`);
};
beforeEach(async () => {
  on('2026-02-02');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = {
    personName: 'Alex',
    householdName: 'Sample House',
    timeZone: 'Australia/Sydney',
  };
  alex = `orbit_device=${setUp(db, names, clock)}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-02-02')");
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES (?, 'sam')").run(home);
  sam = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, 'sam', clock).code, clock)}`;
});
afterEach(async () => {
  await app.close();
  db.close();
});
async function send(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, cookie = alex) {
  const url = `/api/households/${home}${path}`;
  const reply = await app.inject({ method, url, payload, headers: { cookie } });
  expect(reply.statusCode, `${path} ${reply.body}`).toBe(200);
  return reply.json();
}
const came = (cookie = alex): Promise<CameRound[]> => send('GET', '/came-round', undefined, cookie);
async function weekly(name: string) {
  const id = randomUUID();
  await send('POST', '/routines', { id, name, ago: 0 });
  const part = { version: randomUUID(), name: null, every: 1, unit: 'week', ago: 0 };
  await send('PUT', `/routines/${id}/parts/${randomUUID()}`, { ...part, startsOn: '2026-02-05' });
  return id;
}
const done = (id: string, day: string, cookie = alex) =>
  send('POST', `/routines/${id}/done`, { id: randomUUID(), on: day, ago: 0 }, cookie);

test('each day it came round is Done or not, but one still to be done isn’t there, nor who did it', async () => {
  const bins = await weekly('Bins');
  expect(await came()).toEqual([{ of: { id: bins, name: 'Bins' }, days: [] }]);
  on('2026-02-05');
  await done(bins, '2026-02-05', sam);
  await done(bins, '2026-02-05');
  // The 12th went by, and the 19th is today's.
  on('2026-02-19');
  expect(await came()).toEqual([
    {
      of: { id: bins, name: 'Bins' },
      days: [
        { day: '2026-02-12', done: false },
        { day: '2026-02-05', done: true },
      ],
    },
  ]);
  await done(bins, '2026-02-19');
  expect((await came())[0]?.days[0]).toEqual({ day: '2026-02-19', done: true });
});

test('one that is removed keeps what it had, and nothing after', async () => {
  const bins = await weekly('Bins');
  on('2026-02-10');
  await send('PUT', `/routines/${bins}/removed`, { ago: 0 });
  on('2026-03-20');
  expect((await came())[0]?.days).toEqual([{ day: '2026-02-05', done: false }]);
});

test('one that is Just me isn’t there for anyone else', async () => {
  const id = await weekly('Water the ferns');
  await weekly('Bins');
  db.prepare(
    "UPDATE routine SET only_for = (SELECT id FROM person WHERE name = 'Alex') WHERE id = ?",
  ).run(id);
  expect((await came()).map(({ of }) => of.name).sort()).toEqual(['Bins', 'Water the ferns']);
  expect((await came(sam)).map(({ of }) => of.name)).toEqual(['Bins']);
});
