import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import { PHOTO_BYTES } from '../../shared/src/photos.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';
import { forgetPhotos } from '../src/photos.ts';

const DAY = 24 * 60 * 60;
let db: Db;
let app: FastifyInstance;
let clock: Date;
let home: string;
let alex: string;
let sam: string;
let litter: string;

const later = (seconds: number) => {
  clock = new Date(clock.getTime() + seconds * 1000);
};
const send = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  payload?: object,
  cookie = alex,
) => app.inject({ method, url: `/api/households/${home}${path}`, payload, headers: { cookie } });
async function items(...args: Parameters<typeof send>): Promise<Item[]> {
  const reply = await send(...args);
  expect(reply.statusCode, reply.body).toBe(200);
  return reply.json();
}
/** Told apart by what comes after the start every JPEG has. */
const jpeg = (mark: number, size = 200) => {
  const bytes = Buffer.alloc(size, mark);
  bytes.set([0xff, 0xd8, 0xff]);
  return bytes;
};
const put = (
  id: string | null,
  data?: Buffer | string,
  { ago = 0, who = alex, of = litter, was = null as string | null, undo = false } = {},
) =>
  send(
    'PUT',
    `/items/${of}/photo`,
    { id, data: Buffer.isBuffer(data) ? data.toString('base64') : data, was, undo, ago },
    who,
  );
const photo = async () => (await items('GET', '/items'))[0]?.photo;
const kept = () =>
  db
    .prepare('SELECT id FROM photo ORDER BY rowid')
    .all()
    .map(({ id }) => id);

beforeEach(async () => {
  clock = new Date('2026-03-02T01:00:00Z');
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const names = { personName: 'Alex', householdName: 'Sample House', timeZone: 'Australia/Sydney' };
  alex = `orbit_device=${setUp(db, names, clock)}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES (?, 'sam')").run(home);
  sam = `orbit_device=${redeemDeviceCode(db, createDeviceCode(db, 'sam', clock).code, clock)}`;
  litter = randomUUID();
  await items('POST', '/tracked', { id: litter, name: 'Cat litter', ago: 0 });
});

afterEach(async () => {
  await app.close();
  db.close();
});

test('a photo is kept once however often it is sent, and a phone may keep it for good', async () => {
  const id = randomUUID();
  expect(await photo()).toBeUndefined();
  expect((await put(id, jpeg(1))).json()).toMatchObject([{ photo: id }]);
  expect((await put(id, jpeg(1))).statusCode).toBe(200);
  expect(kept()).toEqual([id]);

  const seen = await send('GET', `/photos/${id}`, undefined, sam);
  expect(seen.rawPayload).toEqual(jpeg(1));
  expect(seen.headers['content-type']).toBe('image/jpeg');
  expect(seen.headers['cache-control']).toBe('private, max-age=31536000, immutable');
  // Only a photo. Everything else about a Household is never kept by the browser.
  expect((await send('GET', '/items')).headers['cache-control']).toBe('no-store');
  expect((await send('GET', `/photos/${randomUUID()}`)).headers['cache-control']).toBe('no-store');
});

test('replacing one, or taking it away, can be undone', async () => {
  const [first, second] = [randomUUID(), randomUUID()];
  await put(first, jpeg(1));
  later(300 * DAY);
  await put(second, jpeg(2));
  expect(await photo()).toBe(second);
  // Undone well after, by a phone that had no connection.
  later(2 * DAY);
  forgetPhotos(db, clock);
  await put(first);
  expect(await photo()).toBe(first);
  await put(null);
  expect(await photo()).toBeUndefined();
  await put(first);
  expect(await photo()).toBe(first);
});

test('one no longer used is forgotten after a week, and one in use never is', async () => {
  const [first, second] = [randomUUID(), randomUUID()];
  await put(first, jpeg(1));
  await put(second, jpeg(2));
  later(6 * DAY);
  forgetPhotos(db, clock);
  expect(kept()).toEqual([first, second]);
  later(2 * DAY);
  forgetPhotos(db, clock);
  expect(kept()).toEqual([second]);
  expect((await put(first)).statusCode).toBe(404);
  expect(await photo()).toBe(second);

  await put(null);
  later(3 * DAY);
  // Asked for again, so the week starts again if it is taken away again.
  await put(second);
  later(300 * DAY);
  forgetPhotos(db, clock);
  expect(await photo()).toBe(second);
  expect(kept()).toEqual([second]);
});

test('a late one never replaces a newer one', async () => {
  const [newer, late] = [randomUUID(), randomUUID()];
  await put(newer, jpeg(1), { who: sam });
  await put(late, jpeg(2), { ago: 60 });
  expect(await photo()).toBe(newer);
  await put(null, undefined, { ago: 60 });
  expect(await photo()).toBe(newer);
  // The one that lost is not kept for good.
  later(8 * DAY);
  forgetPhotos(db, clock);
  expect(kept()).toEqual([newer]);
});

test('one that took long to arrive counts from when it was chosen', async () => {
  const [slow, newer] = [randomUUID(), randomUUID()];
  const base = await app.listen({ port: 0, host: '127.0.0.1' });
  const body = Buffer.from(
    JSON.stringify({ id: slow, data: jpeg(1).toString('base64'), was: null, ago: 0 }),
  );
  const url = `${base}/api/households/${home}/items/${litter}/photo`;
  const headers = {
    cookie: alex,
    'content-type': 'application/json',
    'content-length': body.length,
  };
  const began = once(app.server, 'request');
  const sending = request(url, { method: 'PUT', headers });
  sending.write(body.subarray(0, 50));
  await began;
  later(30);
  await put(newer, jpeg(2), { who: sam });
  later(30);
  sending.end(body.subarray(50));
  const [reply] = await once(sending, 'response');
  reply.resume();
  expect(reply.statusCode).toBe(200);
  expect(await photo()).toBe(newer);
});

test('taking away the one there now works even if it seems to have been set later', async () => {
  const [first, second] = [randomUUID(), randomUUID()];
  await put(first, jpeg(1));
  await put(null, undefined, { ago: 60, was: first });
  expect(await photo()).toBeUndefined();
  await put(second, jpeg(2), { ago: 60 });
  expect(await photo()).toBeUndefined();
});

test('undoing leaves a photo someone else has chosen since', async () => {
  const [first, second, theirs] = [randomUUID(), randomUUID(), randomUUID()];
  await put(first, jpeg(1));
  await put(second, jpeg(2), { was: first });
  later(5);
  await put(theirs, jpeg(3), { who: sam, was: second });
  later(1);
  await put(first, undefined, { was: second, undo: true });
  expect(await photo()).toBe(theirs);
  await put(null, undefined, { was: theirs });
  await put(theirs, undefined, { was: null, undo: true });
  expect(await photo()).toBe(theirs);
});

test('only a small JPEG is accepted', async () => {
  const id = randomUUID();
  const text = Buffer.from('<svg onload="alert(1)"></svg>');
  for (const bad of [text, '', '!!!', jpeg(1, PHOTO_BYTES + 1)]) {
    expect((await put(id, bad)).statusCode).toBe(400);
  }
  expect((await put('not-an-id', jpeg(1))).statusCode).toBe(400);
  expect(kept()).toEqual([]);
  expect((await put(id, jpeg(1, PHOTO_BYTES))).statusCode).toBe(200);
});

test('one belongs to its own Item and Household', async () => {
  const [id, tea] = [randomUUID(), randomUUID()];
  await put(id, jpeg(1));
  await items('POST', '/tracked', { id: tea, name: 'Tea', ago: 0 });
  expect((await put(id, undefined, { of: tea })).statusCode).toBe(404);
  expect((await put(id, jpeg(2), { of: tea })).statusCode).toBe(404);
  expect((await put(randomUUID(), jpeg(2), { of: randomUUID() })).statusCode).toBe(404);

  db.exec(
    "INSERT INTO household VALUES ('other', 'Other House', 'Australia/Sydney', '2026-03-02')",
  );
  db.exec("INSERT INTO household_person (household_id, person_id) VALUES ('other', 'sam')");
  const ask = (house: string, cookie?: string) =>
    app.inject({
      url: `/api/households/${house}/photos/${id}`,
      headers: cookie ? { cookie } : {},
    });
  expect((await ask('other', sam)).statusCode).toBe(404);
  expect((await ask('other', alex)).statusCode).toBe(404);
  expect((await ask(home)).statusCode).toBe(401);
  expect((await ask(home, sam)).statusCode).toBe(200);
});

test('an Item brought back still has its photo, and nobody can add one while it is gone', async () => {
  const id = randomUUID();
  await put(id, jpeg(1));
  await items('PUT', `/items/${litter}/removed`, { ago: 0 });
  expect((await put(randomUUID(), jpeg(2))).statusCode).toBe(404);
  later(30 * DAY);
  forgetPhotos(db, clock);
  await items('DELETE', `/items/${litter}/removed`);
  expect(await photo()).toBe(id);
  expect((await send('GET', `/photos/${id}`)).statusCode).toBe(200);
});

test('undoing the report that added an Item leaves it if someone else gave it a photo', async () => {
  const add = async (who: string) => {
    const [of, lowId] = [randomUUID(), randomUUID()];
    await items('POST', '/items', { id: of, name: `Dish soap ${of.slice(0, 4)}`, lowId, ago: 0 });
    await put(randomUUID(), jpeg(1), { of, who });
    const left = await items('DELETE', `/running-low/${lowId}`);
    return left.some((item) => item.id === of);
  };
  expect(await add(sam)).toBe(true);
  expect(await add(alex)).toBe(false);
});
