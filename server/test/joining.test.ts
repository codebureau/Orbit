import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Invitation, People } from '../../shared/src/api.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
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
async function join(name = 'Sam', by = alex): Promise<string> {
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

test('asking again for the same Person replaces their code', async () => {
  const first = await invite();
  const second = await invite('sam');
  expect((await people()).invited).toHaveLength(1);
  expect((await use(first.code)).statusCode).toBe(403);
  expect((await use(second.code)).statusCode).toBe(204);
});

test('two people here cannot have the same name', async () => {
  await join();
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
  const sam = await join();
  await join('Pat');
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
  const sam = await join();
  await track(sam, 'Tea');
  const { code } = (await call('POST', '/api/device-codes', sam)).json();
  const left = await remove('Sam');
  expect(left.json().people.map(({ name }: { name: string }) => name)).toEqual(['Alex']);
  expect((await call('GET', '/api/session', sam)).json()).toEqual({ state: 'signed_out' });
  expect((await call('GET', `${home}/items`, sam)).statusCode).toBe(401);
  expect((await use(code)).statusCode).toBe(403);
  expect((await call('GET', `${home}/items`, alex)).json()).toMatchObject([{ name: 'Tea' }]);
  expect(db.prepare("SELECT count(*) AS n FROM person WHERE name = 'Sam'").get()?.n).toBe(1);
  // Their name is free, for them or for someone else.
  await join();
  expect((await people()).people).toHaveLength(2);
});

test('someone removed twice, as when the answer was lost, is only gone', async () => {
  await join();
  const id = await idOf('Sam');
  await remove('Sam');
  const again = await call('DELETE', `${home}/people/${id}`, alex);
  expect([again.statusCode, again.json().people.length]).toEqual([200, 1]);
});

test('someone can leave, unless nobody else could invite people', async () => {
  const sam = await join();
  for (const reply of [await remove('Alex'), await setInvites('Alex', false)]) {
    expect([reply.statusCode, reply.json()]).toEqual([409, { error: 'last_inviter' }]);
  }
  await setInvites('Sam', true);
  expect((await remove('Alex')).statusCode).toBe(204);
  expect((await call('GET', '/api/session', alex)).json()).toEqual({ state: 'signed_out' });
  expect((await people(sam)).people).toMatchObject([{ name: 'Sam', canInvite: true }]);
});

test('someone with another Household leaves only this one', async () => {
  const sam = await join();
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
  await remove('Sam');
  expect((await call('GET', '/api/session', sam)).json()).toMatchObject({
    state: 'signed_in',
    households: [{ name: 'Shed' }],
  });
  expect((await call('GET', `${home}/items`, sam)).statusCode).toBe(404);
  // Nor can an old notification bring back what this one says.
  expect((await call('POST', '/api/reminders/r/later', sam)).statusCode).toBe(404);
});

test('both are reminded once Sam joins, and only Alex once Sam has left', async () => {
  const sam = await join();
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
