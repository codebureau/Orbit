import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Invitation, People } from '../../shared/src/api.ts';
import { buildApp } from '../src/app.ts';
import { type Db, migrate, openDb } from '../src/db.ts';
import { migrations } from '../src/migrations.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';
import { planReminders, sendReminders } from '../src/reminders.ts';

let db: Db;
let app: FastifyInstance;
let clock: Date;
let alex: string;
let home: string;

beforeEach(async () => {
  clock = new Date('2026-03-02T09:00:00Z');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const details = {
    personName: 'Alex',
    householdName: 'Sample House',
    timeZone: 'Australia/Sydney',
  };
  alex = `orbit_device=${setUp(db, details, clock)}`;
  home = `/api/households/${db.prepare('SELECT id FROM household').get()?.id}`;
});
afterEach(async () => {
  await app.close();
  db.close();
});

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
const call = (method: Method, url: string, cookie: string | undefined, payload?: object) =>
  app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });
const invite = async (name = 'Sam', cookie = alex): Promise<Invitation> =>
  (await call('POST', `${home}/invitations`, cookie, { name })).json();
const people = async (cookie = alex): Promise<People> =>
  (await call('GET', `${home}/people`, cookie)).json();
const idOf = async (name: string) =>
  (await people()).people.find((one) => one.name === name)?.id ?? '';
const use = (code: string) => call('POST', '/api/devices', undefined, { code });
const cookieFrom = (reply: Awaited<ReturnType<typeof use>>) =>
  String(reply.headers['set-cookie']).split(';')[0] ?? '';

/** Joins, and opens Orbit. */
async function joins(name = 'Sam', by = alex): Promise<string> {
  const reply = await use((await invite(name, by)).code);
  expect(reply.statusCode).toBe(204);
  const cookie = cookieFrom(reply);
  await call('GET', '/api/session', cookie);
  return cookie;
}
const setInvites = async (name: string, value: boolean, cookie = alex) =>
  call('PUT', `${home}/people/${await idOf(name)}/can-invite`, cookie, { value });
const remove = async (name: string, cookie = alex) =>
  call('DELETE', `${home}/people/${await idOf(name)}`, cookie);
const track = (cookie: string, name: string) =>
  call('POST', `${home}/tracked`, cookie, { id: crypto.randomUUID(), name, ago: 0 });

test('someone invited joins the same Household, as themselves', async () => {
  await track(alex, 'Cat litter');
  const { code, expiresAt, id } = await invite(' Sam ');
  expect(expiresAt).toBe('2026-03-03T09:00:00.000Z');
  expect(await people()).toMatchObject({
    people: [{ name: 'Alex', canInvite: true }],
    invited: [{ id, name: 'Sam', expiresAt }],
  });
  // Never told again.
  expect(JSON.stringify(await people())).not.toContain(code);

  const sam = cookieFrom(await use(code.toLowerCase().replace('-', ' ')));
  expect((await call('GET', '/api/session', sam)).json()).toMatchObject({
    state: 'signed_in',
    person: { name: 'Sam' },
    households: [{ name: 'Sample House' }],
  });
  expect((await call('GET', `${home}/items`, sam)).json()).toMatchObject([{ name: 'Cat litter' }]);
  expect(await people(sam)).toMatchObject({
    people: [
      { name: 'Alex', canInvite: true },
      { name: 'Sam', canInvite: false },
    ],
    invited: [],
  });
});

test('an invitation works for one Person, and not after a day', async () => {
  const { code } = await invite();
  const sam = cookieFrom(await use(code));
  await call('GET', '/api/session', sam);
  expect((await use(code)).statusCode).toBe(403);
  expect((await people()).people).toHaveLength(2);

  const late = await invite('Pat');
  clock = new Date('2026-03-03T09:00:00Z');
  expect((await use(late.code)).statusCode).toBe(403);
  expect((await people()).invited).toEqual([]);
  expect((await people()).people).toHaveLength(2);
});

test('if the answer is lost, the code works again, and nobody is added twice', async () => {
  const { code } = await invite();
  const lost = cookieFrom(await use(code));
  const sam = cookieFrom(await use(code));
  expect((await people()).people.map(({ name }) => name)).toEqual(['Alex', 'Sam']);
  // Only the one that arrived is signed in.
  expect((await call('GET', '/api/devices', lost)).statusCode).toBe(401);
  expect((await call('GET', '/api/devices', sam)).json()).toHaveLength(1);
  expect((await use(code)).statusCode).toBe(403);
});

test('someone whose phone never heard it had joined can be invited again', async () => {
  await call('GET', '/api/session', alex);
  await use((await invite()).code);
  expect((await people()).people).toMatchObject([{ opened: true }, { name: 'Sam', opened: false }]);
  clock = new Date('2026-03-04T09:00:00Z'); // The code no longer works.
  const { code } = await invite();
  expect((await people()).people).toHaveLength(1);
  const sam = cookieFrom(await use(code));
  await call('GET', '/api/session', sam);
  expect((await people()).people).toMatchObject([{}, { name: 'Sam', opened: true }]);
});

test('asking again for the same Person replaces their code', async () => {
  const first = await invite();
  const second = await invite('sam');
  expect((await people()).invited).toHaveLength(1);
  expect((await use(first.code)).statusCode).toBe(403);
  expect((await use(second.code)).statusCode).toBe(204);
});

test('two people here cannot have the same name', async () => {
  await joins();
  for (const name of ['sam', 'Alex']) {
    const reply = await call('POST', `${home}/invitations`, alex, { name });
    expect([reply.statusCode, reply.json()]).toEqual([409, { error: 'person_here' }]);
  }
  expect((await call('POST', `${home}/invitations`, alex, { name: '  ' })).statusCode).toBe(400);
});

test('an invitation can be cancelled, and goes with the device that made it', async () => {
  const { id, code } = await invite();
  expect((await call('DELETE', `${home}/invitations/${id}`, alex)).json().invited).toEqual([]);
  expect((await use(code)).statusCode).toBe(403);

  const person = await idOf('Alex');
  const tablet = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, person, clock).code, clock)}`;
  const made = await invite('Pat', tablet);
  const devices = (await call('GET', '/api/devices', alex)).json();
  const other = devices.find((device: { current: boolean }) => !device.current).id;
  expect((await call('DELETE', `/api/devices/${other}`, alex)).statusCode).toBe(200);
  expect((await use(made.code)).statusCode).toBe(403);
});

test('only someone who can invite people decides who is here', async () => {
  const sam = await joins();
  await joins('Pat');
  const waiting = await invite('Robin');
  const attempts = [
    await call('POST', `${home}/invitations`, sam, { name: 'Jo' }),
    await call('DELETE', `${home}/invitations/${waiting.id}`, sam),
    await setInvites('Sam', true, sam),
    await remove('Pat', sam),
    await remove('Alex', sam),
  ];
  expect(attempts.map((reply) => reply.json())).toEqual(
    attempts.map(() => ({ error: 'not_allowed' })),
  );
  expect((await people()).people).toHaveLength(3);
  expect((await people()).invited).toHaveLength(1);

  expect((await setInvites('Sam', true)).json().people).toContainEqual(
    expect.objectContaining({ name: 'Sam', canInvite: true }),
  );
  const fromSam = await invite('Jo', sam);
  expect(fromSam.code).toBeDefined();
  // Taking it away cancels what is still waiting.
  await setInvites('Sam', false);
  expect((await use(fromSam.code)).statusCode).toBe(403);
  expect((await use(waiting.code)).statusCode).toBe(204);
});

test('someone removed is signed out everywhere, and what they did stays', async () => {
  const sam = await joins();
  await track(sam, 'Tea');
  const { code } = (await call('POST', '/api/device-codes', sam)).json();
  const fromServer = createDeviceCode(db, await idOf('Sam'), clock);
  const left = await remove('Sam');
  expect(left.json().people.map(({ name }: { name: string }) => name)).toEqual(['Alex']);
  expect((await call('GET', '/api/session', sam)).json()).toEqual({ state: 'signed_out' });
  expect((await call('GET', `${home}/items`, sam)).statusCode).toBe(401);
  expect((await use(code)).statusCode).toBe(403);
  expect((await use(fromServer.code)).statusCode).toBe(403);
  expect((await call('GET', `${home}/items`, alex)).json()).toMatchObject([{ name: 'Tea' }]);
  expect(db.prepare("SELECT count(*) AS n FROM person WHERE name = 'Sam'").get()?.n).toBe(1);
  // Their name is free, for them or for someone else.
  await joins();
  expect((await people()).people).toHaveLength(2);
});

test('someone removed twice, as when the answer was lost, is only gone', async () => {
  await joins();
  const id = await idOf('Sam');
  await remove('Sam');
  const again = await call('DELETE', `${home}/people/${id}`, alex);
  expect([again.statusCode, again.json().people.length]).toEqual([200, 1]);
});

test('someone can leave, unless nobody else could invite people', async () => {
  const sam = await joins();
  for (const reply of [await remove('Alex'), await setInvites('Alex', false)]) {
    expect([reply.statusCode, reply.json()]).toEqual([409, { error: 'last_inviter' }]);
  }
  await setInvites('Sam', true);
  expect((await remove('Alex')).statusCode).toBe(204);
  expect((await call('GET', '/api/session', alex)).json()).toEqual({ state: 'signed_out' });
  expect((await people(sam)).people).toMatchObject([{ name: 'Sam', canInvite: true }]);
});

test('someone with another Household leaves only this one', async () => {
  const sam = await joins();
  const id = await idOf('Sam');
  db.exec("INSERT INTO household VALUES ('other', 'Shed', 'UTC', '2026-03-02')");
  db.prepare(
    "INSERT INTO household_person (household_id, person_id, can_invite) VALUES ('other', ?, 1)",
  ).run(id);
  // The same id in another Household's address reaches nobody here.
  expect((await call('DELETE', `/api/households/other/people/${id}`, alex)).statusCode).toBe(404);
  db.prepare(
    `INSERT INTO reminder (id, person_id, household_id, kind, due_at, expires_at)
     SELECT 'r', ?, id, 'summary', '2026-03-02', '2026-03-09' FROM household WHERE name = 'Sample House'`,
  ).run(id);
  db.prepare(
    'INSERT INTO reminder_device (reminder_id, device_id) SELECT ?, id FROM device WHERE person_id = ?',
  ).run('r', id);
  await setInvites('Sam', true);
  const invited = await invite('Pat', sam);
  // Someone who can invite people elsewhere can't cancel one here.
  const elsewhere = `/api/households/other/invitations/${invited.id}`;
  expect((await call('DELETE', elsewhere, sam)).statusCode).toBe(200);
  expect((await people()).invited).toHaveLength(1);
  await remove('Sam');
  expect((await call('GET', '/api/session', sam)).json()).toMatchObject({
    state: 'signed_in',
    households: [{ name: 'Shed' }],
  });
  expect((await call('GET', `${home}/items`, sam)).statusCode).toBe(404);
  expect(db.prepare('SELECT count(*) AS n FROM reminder_device').get()?.n).toBe(0);
  expect((await use(invited.code)).statusCode).toBe(403);
  // Nor can an old notification bring back what this one says.
  expect((await call('POST', '/api/reminders/r/later', sam)).statusCode).toBe(404);
});

test('both are reminded once Sam joins, and only Alex once Sam has left', async () => {
  const sam = await joins();
  for (const [cookie, name] of [
    [alex, 'alex'],
    [sam, 'sam'],
  ]) {
    const phone = {
      endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
      p256dh: 'k'.repeat(87),
      auth: 'a'.repeat(22),
    };
    expect((await call('PUT', '/api/push', cookie, phone)).statusCode).toBe(204);
  }
  const [id, lowId] = [crypto.randomUUID(), crypto.randomUUID()];
  await call('POST', `${home}/items`, alex, { id, name: 'Cat litter', lowId, ago: 0 });
  await call('PUT', `${home}/items/${id}/lead-time`, alex, { days: 3, ago: 0 });
  await call('PUT', `${home}/running-low/${lowId}/lasts`, alex, { days: 4, ago: 0 });

  const told = async () => {
    const to: string[] = [];
    planReminders(db, clock);
    await sendReminders(
      db,
      () => clock,
      async ({ endpoint }) => {
        to.push(endpoint.split('/').at(-1) ?? '');
        return 'sent';
      },
    );
    return to.sort();
  };
  clock = new Date('2026-03-02T21:00:00Z'); // 8am on 3 March in Sydney.
  expect(await told()).toEqual(['alex', 'sam']);
  clock = new Date('2026-03-03T07:00:00Z'); // 6pm.
  planReminders(db, clock); // Decided, but Sam leaves before it is sent.
  await remove('Sam');
  expect(await told()).toEqual(['alex']);
});

test('something still being sent when someone is removed is not recorded', async () => {
  const sam = await joins();
  const id = await idOf('Sam');
  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address() as AddressInfo;
  const payload = JSON.stringify({ id: crypto.randomUUID(), name: 'Tea', ago: 0 });
  const status = await new Promise((resolve, reject) => {
    const headers = {
      cookie: sam,
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(payload),
    };
    const to = { port, host: '127.0.0.1', method: 'POST', path: `${home}/tracked`, headers };
    const sending = request(to, (reply) => resolve(reply.statusCode));
    sending.on('error', reject);
    app.server.once('request', async () => {
      // It has been let in, and waits for the rest.
      await new Promise((later) => setTimeout(later, 50));
      await call('DELETE', `${home}/people/${id}`, alex);
      sending.end(payload.slice(5));
    });
    sending.write(payload.slice(0, 5));
  });
  expect(status).toBe(401);
  expect((await call('GET', `${home}/items`, alex)).json()).toEqual([]);
});

test('whoever was here before there were invitations can invite people', () => {
  const old = new DatabaseSync(':memory:');
  migrate(old, migrations.slice(0, 22));
  old.exec(`INSERT INTO person VALUES ('alex', 'Alex', '2026-01-01');
    INSERT INTO household VALUES ('home', 'Sample House', 'UTC', '2026-01-01');
    INSERT INTO household_person VALUES ('home', 'alex');`);
  migrate(old);
  expect(old.prepare('SELECT can_invite FROM household_person').get()?.can_invite).toBe(1);
  old.close();
});

test('the server only makes sign-in codes for people who are still here', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-'));
  const kept = openDb(dir);
  setUp(kept, { personName: 'Alex', householdName: 'Sample House', timeZone: 'UTC' }, clock);
  kept.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  kept.close();
  const ask = (...who: string[]) =>
    spawnSync(process.execPath, ['server/src/device-code.ts', ...who], {
      encoding: 'utf8',
      env: { ...process.env, ORBIT_DATA_DIR: dir },
    }).stdout;
  expect(ask()).toContain('as Alex');
  expect(ask('Sam')).toContain('Say who it is for: Alex\n');
  rmSync(dir, { recursive: true });
});
