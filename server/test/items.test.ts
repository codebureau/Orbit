import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import { buildApp } from '../src/app.ts';
import { type Db, openDb } from '../src/db.ts';
import { createDeviceCode, redeemDeviceCode, setUp } from '../src/people.ts';

let db: Db;
let app: FastifyInstance;
let clock: Date;
let cookie: string;
let home: string;

beforeEach(async () => {
  clock = new Date('2026-03-01T20:00:00Z'); // Already Monday 2 March in Sydney.
  db = openDb(':memory:');
  app = await buildApp({ db, now: () => clock });
  const token = setUp(
    db,
    { personName: 'Alex', householdName: 'Sample House', timeZone: 'Australia/Sydney' },
    clock,
  );
  cookie = `orbit_device=${token}`;
  home = String(db.prepare('SELECT id FROM household').get()?.id);
});

afterEach(async () => {
  await app.close();
  db.close();
});

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
const send = (method: Method, path: string, payload?: object, household = home) =>
  app.inject({ method, url: `/api/households/${household}${path}`, payload, headers: { cookie } });

async function add(name: string): Promise<string> {
  const id = randomUUID();
  const lowId = randomUUID();
  expect((await send('POST', '/items', { id, name, lowId, ago: 0 })).statusCode).toBe(200);
  await send('PUT', `/running-low/${lowId}/got-it`, { ago: 0 });
  return id;
}
const report = (item: string, id = randomUUID(), ago = 0) =>
  send('POST', `/items/${item}/running-low`, { id, ago });
const only = (reply: { json: () => Item[] }) => {
  const [item, ...others] = reply.json();
  expect(others).toEqual([]);
  if (!item) throw new Error('no Item');
  return item;
};

test('an Item needs only a name', async () => {
  await add(' Cat litter ');
  expect(only(await send('GET', '/items'))).toMatchObject({
    name: 'Cat litter',
    leadDays: null,
    usualDays: 7,
    low: null,
  });
  for (const name of [' ', '\u200b', 'x'.repeat(61)]) {
    const reply = await send('POST', '/items', {
      id: randomUUID(),
      name,
      lowId: randomUUID(),
      ago: 0,
    });
    expect(reply.statusCode).toBe(400);
  }
});

test('one tap reports it, dated in the Household’s time zone, with the usual timing', async () => {
  const item = await add('Cat litter');
  const first = only(await report(item));
  expect(first.low).toMatchObject({ noticedOn: '2026-03-02', lastsDays: 7 });
  await send('PUT', `/running-low/${first.low?.id}/lasts`, { days: 3, ago: 0 });
  await send('PUT', `/running-low/${first.low?.id}/got-it`, { ago: 0 });
  clock = new Date('2026-04-10T01:00:00Z');
  // What they said last time is now usual.
  expect(only(await report(item)).low).toMatchObject({ noticedOn: '2026-04-10', lastsDays: 3 });
});

test('undoing a report also forgets the timing it was given', async () => {
  const item = await add('Tea');
  const low = only(await report(item)).low?.id;
  await send('PUT', `/running-low/${low}/lasts`, { days: 14, ago: 0 });
  expect(only(await send('DELETE', `/running-low/${low}`))).toMatchObject({
    low: null,
    usualDays: 7,
  });
  expect(only(await report(item)).low?.lastsDays).toBe(7);
});

test('reporting twice, or by two people, is one report', async () => {
  const item = await add('Tea');
  const id = randomUUID();
  await report(item, id);
  expect((await report(item, id)).statusCode).toBe(200);
  expect(only(await report(item)).low?.id).toBe(id);
  expect(db.prepare('SELECT count(*) n FROM running_low WHERE got_at IS NULL').get()?.n).toBe(1);
  // A late repeat of an old request does not bring it back.
  await send('PUT', `/running-low/${id}/got-it`, { ago: 0 });
  expect(only(await report(item, id)).low).toBeNull();
});

test('Got it can be undone, unless it has been reported again', async () => {
  const item = await add('Tea');
  const first = randomUUID();
  await report(item, first);
  expect(only(await send('PUT', `/running-low/${first}/got-it`, { ago: 0 })).low).toBeNull();
  expect(only(await send('DELETE', `/running-low/${first}/got-it`, { ago: 0 })).low?.id).toBe(
    first,
  );
  await send('PUT', `/running-low/${first}/got-it`, { ago: 0 });
  const second = randomUUID();
  await report(item, second);
  expect((await send('DELETE', `/running-low/${first}/got-it`, { ago: 0 })).statusCode).toBe(200);
  expect(only(await send('GET', '/items')).low?.id).toBe(second);
});

test('Lead time is kept once given', async () => {
  const item = await add('Cat litter');
  expect(only(await send('PUT', `/items/${item}/lead-time`, { days: 0, ago: 0 })).leadDays).toBe(0);
  for (const days of [-1, 366, 1.5, null, true, '3']) {
    const reply = await send('PUT', `/items/${item}/lead-time`, { days, ago: 0 });
    expect(reply.statusCode).toBe(400);
  }
});

test('every action names the Person', async () => {
  const item = await add('Tea');
  const low = only(await report(item)).low?.id;
  await send('PUT', `/items/${item}/lead-time`, { days: 3, ago: 0 });
  await send('PUT', `/running-low/${low}/got-it`, { ago: 0 });
  const alex = db.prepare('SELECT id FROM person').get()?.id;
  expect(db.prepare('SELECT created_by, lead_set_by FROM item').get()).toEqual({
    created_by: alex,
    lead_set_by: alex,
  });
  expect(
    db
      .prepare('SELECT reported_by, lasts_set_by, got_by FROM running_low WHERE id = ?')
      .get(low ?? ''),
  ).toEqual({
    reported_by: alex,
    lasts_set_by: alex,
    got_by: alex,
  });
});

test('adding reports it too, and a repeat or a known name adds nothing', async () => {
  const request = { id: randomUUID(), name: 'Café beans', lowId: randomUUID(), ago: 0 };
  const added = only(await send('POST', '/items', request));
  expect(added.low?.id).toBe(request.lowId);
  expect(only(await send('POST', '/items', request))).toEqual(added);
  const typedAgain = { id: randomUUID(), name: 'CAFE\u0301  beans', lowId: randomUUID(), ago: 0 };
  expect(only(await send('POST', '/items', typedAgain))).toEqual(added);
});

test('undoing something new removes it, and a late repeat does not bring it back', async () => {
  const request = { id: randomUUID(), name: 'Tee', lowId: randomUUID(), ago: 0 };
  await send('POST', '/items', request);
  const undo = () => send('DELETE', `/running-low/${request.lowId}`);
  expect((await undo()).json()).toEqual([]);
  expect((await undo()).statusCode).toBe(200);
  expect((await send('POST', '/items', request)).json()).toEqual([]);
  expect((await report(request.id)).statusCode).toBe(404);
  expect(
    (await send('PUT', `/items/${request.id}/lead-time`, { days: 3, ago: 0 })).statusCode,
  ).toBe(404);
  expect(db.prepare('SELECT removed_by = created_by AS named FROM item').get()?.named).toBe(1);
});

test('undoing something new leaves it if it has been reported again', async () => {
  const request = { id: randomUUID(), name: 'Tea', lowId: randomUUID(), ago: 0 };
  await send('POST', '/items', request);
  await send('PUT', `/running-low/${request.lowId}/got-it`, { ago: 0 });
  const newer = randomUUID();
  await report(request.id, newer);
  expect(only(await send('DELETE', `/running-low/${request.lowId}`)).low?.id).toBe(newer);
  // Only the report that added it can take it away again.
  expect(only(await send('DELETE', `/running-low/${newer}`)).low).toBeNull();
});

test('the first person to act is the one remembered, and closed reports stay as they were', async () => {
  const item = await add('Tea');
  const low = randomUUID();
  await report(item, low);
  const row = () => db.prepare('SELECT * FROM running_low WHERE id = ?').get(low);
  const lasts = (days: number) => send('PUT', `/running-low/${low}/lasts`, { days, ago: 0 });
  expect((await lasts(0)).statusCode).toBe(400);

  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES (?, 'sam')").run(home);
  const alex = cookie;
  const { code } = createDeviceCode(db, 'sam', clock);
  const sam = `orbit_device=${redeemDeviceCode(db, code, clock)}`;

  cookie = sam;
  await lasts(14);
  expect(row()?.lasts_set_by).toBe('sam');
  await send('PUT', `/running-low/${low}/got-it`, { ago: 0 });
  cookie = alex;
  const got = row();
  clock = new Date('2026-03-05T00:00:00Z');
  await send('PUT', `/running-low/${low}/got-it`, { ago: 0 });
  expect((await lasts(3)).statusCode).toBe(404);
  expect(row()).toEqual(got);
  expect(got?.got_by).toBe('sam');

  // Sam got it, so it isn't Alex's to undo any more.
  expect((await send('DELETE', `/running-low/${low}`)).json()).toEqual({ error: 'added_since' });
  expect(row()).toEqual(got);
  cookie = sam;
  await send('DELETE', `/running-low/${low}`);
  const undone = row();
  expect(undone?.undone_by).toBe('sam');
  cookie = alex;
  await send('DELETE', `/running-low/${low}`);
  expect((await send('PUT', `/running-low/${low}/got-it`, { ago: 0 })).statusCode).toBe(404);
  expect(row()).toEqual(undone);
});

test('usual timing is the latest answer, not the first', async () => {
  const item = await add('Tea');
  for (const days of [3, 14]) {
    clock = new Date(clock.getTime() + 86_400_000);
    const low = only(await report(item)).low?.id;
    await send('PUT', `/running-low/${low}/lasts`, { days, ago: 0 });
    await send('PUT', `/running-low/${low}/got-it`, { ago: 0 });
  }
  expect(only(await send('GET', '/items')).usualDays).toBe(14);
});

const DAY = 24 * 60 * 60;

test('something sent late counts from when it was done, not when it arrived', async () => {
  const item = await add('Tea');
  clock = new Date('2026-03-10T01:00:00Z'); // Tuesday 10 March in Sydney
  const late = randomUUID();
  expect(only(await report(item, late, 3 * DAY)).low?.noticedOn).toBe('2026-03-07');
  await send('PUT', `/running-low/${late}/got-it`, { ago: DAY });
  expect(db.prepare('SELECT got_at FROM running_low WHERE id = ?').get(late)?.got_at).toBe(
    '2026-03-09T01:00:00.000Z',
  );
  for (const ago of [-1, 1.5, 367 * DAY]) {
    expect((await report(item, randomUUID(), ago)).statusCode).toBe(400);
  }
});

/** Sam, in the same Household. Answers with a function that runs something as Sam. */
function addSam() {
  db.exec("INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02')");
  db.prepare("INSERT INTO household_person (household_id, person_id) VALUES (?, 'sam')").run(home);
  const { code } = createDeviceCode(db, 'sam', clock);
  const sam = `orbit_device=${redeemDeviceCode(db, code, clock)}`;
  return async <T>(work: () => Promise<T>): Promise<T> => {
    const alex = cookie;
    cookie = sam;
    try {
      return await work();
    } finally {
      cookie = alex;
    }
  };
}

test('a slow Got it does not swallow the report made just after it', async () => {
  const item = await add('Tea');
  const first = randomUUID();
  await report(item, first);
  // It took 4 seconds to arrive, so it looks later than it was.
  await send('PUT', `/running-low/${first}/got-it`, { ago: 0 });
  const next = randomUUID();
  expect(only(await report(item, next, 2)).low?.id).toBe(next);
});

test('when two people report the same thing, what the second did still counts', async () => {
  const asSam = addSam();
  const theirs = { id: randomUUID(), name: 'Soap', lowId: randomUUID(), ago: 0 };
  await asSam(() => send('POST', '/items', theirs));
  clock = new Date(clock.getTime() + DAY * 1000);
  const mine = { id: randomUUID(), name: 'soap', lowId: randomUUID(), ago: DAY };
  for (let time = 0; time < 2; time += 1) {
    await send('POST', '/items', mine);
    await send('PUT', `/items/${mine.id}/lead-time`, { days: 7, ago: DAY });
    const answered = await send('PUT', `/running-low/${mine.lowId}/lasts`, { days: 3, ago: DAY });
    expect(only(answered)).toMatchObject({
      id: theirs.id,
      leadDays: 7,
      low: { id: theirs.lowId, lastsDays: 3 },
    });
  }
  // Undoing my report is not undoing Sam's.
  expect(only(await send('DELETE', `/running-low/${mine.lowId}`)).low?.id).toBe(theirs.lowId);
  const got = await send('PUT', `/running-low/${mine.lowId}/got-it`, { ago: 0 });
  expect(only(got).low).toBeNull();
});

test('sending again after someone else has dealt with it changes nothing, and never sticks', async () => {
  const asSam = addSam();
  const item = await add('Tea');
  const [theirs, mine] = [randomUUID(), randomUUID()];
  clock = new Date(clock.getTime() + DAY * 1000);
  await asSam(() => report(item, theirs));
  await report(item, mine); // The answer to this is lost.
  await asSam(() => send('PUT', `/running-low/${theirs}/got-it`, { ago: 0 }));
  expect(only(await report(item, mine)).low).toBeNull();
  // And it can be reported and got as usual.
  clock = new Date(clock.getTime() + DAY * 1000);
  const next = randomUUID();
  expect(only(await report(item, next)).low?.id).toBe(next);
  expect(only(await send('PUT', `/running-low/${next}/got-it`, { ago: 0 })).low).toBeNull();
});

test('undoing a report someone else also made leaves theirs, until they undo it too', async () => {
  const asSam = addSam();
  const theirs = { id: randomUUID(), name: 'Soap', lowId: randomUUID(), ago: 0 };
  const mine = { id: randomUUID(), name: 'Soap', lowId: randomUUID(), ago: 0 };
  await asSam(() => send('POST', '/items', theirs));
  await send('POST', '/items', mine);
  const samUndoes = () => asSam(() => send('DELETE', `/running-low/${theirs.lowId}`));
  expect(only(await samUndoes()).low?.id).toBe(theirs.lowId);
  // Sent again after a lost answer, then used.
  await send('POST', '/items', mine);
  const answered = await send('PUT', `/items/${mine.id}/lead-time`, { days: 3, ago: 0 });
  expect(only(answered)).toMatchObject({ leadDays: 3, low: { id: theirs.lowId } });
  for (let time = 0; time < 2; time += 1) {
    expect((await send('DELETE', `/running-low/${mine.lowId}`)).statusCode).toBe(200);
  }
  expect((await samUndoes()).json()).toEqual([]);
  // A stray repeat does not bring it back.
  expect((await send('POST', '/items', mine)).json()).toEqual([]);
});

test('an older change sent late does not replace a newer one', async () => {
  const asSam = addSam();
  const item = await add('Tea');
  const low = randomUUID();
  await report(item, low);
  clock = new Date(clock.getTime() + 2 * DAY * 1000);
  await asSam(() => send('PUT', `/items/${item}/lead-time`, { days: 14, ago: 0 }));
  await asSam(() => send('PUT', `/running-low/${low}/lasts`, { days: 14, ago: 0 }));
  await send('PUT', `/items/${item}/lead-time`, { days: 3, ago: DAY });
  const late = await send('PUT', `/running-low/${low}/lasts`, { days: 3, ago: DAY });
  expect(only(late)).toMatchObject({ leadDays: 14, low: { lastsDays: 14 } });
  // A change of mind moments later still counts, even if the first took longer to arrive.
  const lead = (days: number, ago: number) =>
    send('PUT', `/items/${item}/lead-time`, { days, ago });
  expect(only(await lead(7, 10)).leadDays).toBe(7);
  // But not by creeping back a little at a time.
  expect(only(await lead(3, 20)).leadDays).toBe(7);
  const lasts = (days: number, ago: number) =>
    send('PUT', `/running-low/${low}/lasts`, { days, ago });
  expect(only(await lasts(7, 10)).low?.lastsDays).toBe(7);
  expect(only(await lasts(3, 20)).low?.lastsDays).toBe(7);

  // I tapped Got it and Undo while away; Sam really got it.
  await asSam(() => send('PUT', `/running-low/${low}/got-it`, { ago: 0 }));
  await send('PUT', `/running-low/${low}/got-it`, { ago: DAY });
  expect(only(await send('DELETE', `/running-low/${low}/got-it`, { ago: DAY })).low).toBeNull();
  expect(only(await send('DELETE', `/running-low/${low}/got-it`, { ago: 0 })).low).toBeNull();
});

test('a Got it that was undone does not hold back a late report', async () => {
  const item = await add('Tea');
  clock = new Date(clock.getTime() + 5 * DAY * 1000);
  const first = randomUUID();
  await report(item, first);
  await send('PUT', `/running-low/${first}/got-it`, { ago: 0 });
  await send('DELETE', `/running-low/${first}`);
  const late = randomUUID();
  expect(only(await report(item, late, DAY)).low?.id).toBe(late);
});

test('a tab left open by one Person cannot act as the next', async () => {
  const headers = { cookie, 'orbit-person': 'someone-else' };
  const reply = await app.inject({ url: `/api/households/${home}/items`, headers });
  expect(reply.statusCode).toBe(401);
});

test('a late report does not bring back something since dealt with', async () => {
  const item = await add('Tea');
  clock = new Date('2026-03-10T01:00:00Z');
  const seen = randomUUID();
  await report(item, seen, 2 * DAY);
  await send('PUT', `/running-low/${seen}/got-it`, { ago: DAY });
  // Noticed before that, then after it.
  expect(only(await report(item, randomUUID(), 3 * DAY)).low).toBeNull();
  const typed = { id: randomUUID(), name: 'tea', lowId: randomUUID(), ago: 3 * DAY };
  expect(only(await send('POST', '/items', typed)).low).toBeNull();
  expect(only(await report(item, randomUUID(), 60)).low?.noticedOn).toBe('2026-03-10');
});

test('nothing in another Household can be seen or changed', async () => {
  const [theirItem, theirLow, theirOrder] = [randomUUID(), randomUUID(), randomUUID()];
  db.exec(`
    INSERT INTO person VALUES ('sam', 'Sam', '2026-03-02');
    INSERT INTO household VALUES ('other', 'Other House', 'Europe/London', '2026-03-02');
    INSERT INTO household_person (household_id, person_id) VALUES ('other', 'sam');
    INSERT INTO item (id, household_id, name, created_at, created_by)
      VALUES ('${theirItem}', 'other', 'Tea', '2026-03-02', 'sam');
    INSERT INTO running_low
      (id, item_id, noticed_on, lasts_days, lasts_set_by, reported_at, reported_by, added_item)
      VALUES ('${theirLow}', '${theirItem}', '2026-03-02', 7, 'sam', '2026-03-02', 'sam', 1);
    INSERT INTO item_order (id, item_id, ordered_on, ordered_at, ordered_by)
      VALUES ('${theirOrder}', '${theirItem}', '2026-03-02', '2026-03-02', 'sam');
  `);
  const everything = () => [
    db.prepare('SELECT * FROM item').all(),
    db.prepare('SELECT * FROM running_low').all(),
    db.prepare('SELECT * FROM item_order').all(),
    db.prepare('SELECT * FROM item_answer').all(),
    db.prepare('SELECT * FROM supply_check').all(),
  ];
  const before = everything();
  expect((await send('GET', '/items')).json()).toEqual([]);
  const tries: [Method, string, object?][] = [
    ['POST', '/items', { id: theirItem, name: 'Mine now', lowId: randomUUID(), ago: 0 }],
    ['PUT', `/items/${theirItem}/lead-time`, { days: 1, ago: 0 }],
    ['POST', `/items/${theirItem}/running-low`, { id: randomUUID(), ago: 0 }],
    ['PUT', `/running-low/${theirLow}/lasts`, { days: 1, ago: 0 }],
    ['PUT', `/running-low/${theirLow}/got-it`, { ago: 0 }],
    ['DELETE', `/running-low/${theirLow}/got-it`, { ago: 0 }],
    ['DELETE', `/running-low/${theirLow}`],
    ['PUT', `/items/${theirItem}/answers/packs`, { value: 2, ago: 0 }],
    ['POST', `/items/${theirItem}/supply`, { id: randomUUID(), days: 3, ago: 0 }],
    ['PUT', `/items/${theirItem}/removed`, { ago: 0 }],
    ['DELETE', `/items/${theirItem}/removed`],
    ['POST', '/tracked', { id: theirItem, name: 'Mine now', ago: 0 }],
    ['POST', `/items/${theirItem}/orders`, { id: randomUUID(), ago: 0 }],
    ['PUT', `/orders/${theirOrder}/arrived`, { daysAgo: 0, ago: 0 }],
    ['DELETE', `/orders/${theirOrder}/arrived`, { ago: 0 }],
    ['DELETE', `/orders/${theirOrder}`, { everyone: true, ago: 0 }],
    ['PUT', `/orders/${theirOrder}/expected`, { on: '2026-03-12', ago: 0 }],
    ['PUT', `/orders/${theirOrder}/kept`, { ago: 0 }],
  ];
  for (const [method, path, payload] of tries) {
    // Through their own Household, and by naming the other one.
    expect((await send(method, path, payload)).statusCode, path).toBe(404);
    expect((await send(method, path, payload, 'other')).statusCode, path).toBe(404);
  }
  expect(everything()).toEqual(before);
});

test('the day it is needed by is kept, and is not the usual timing next time', async () => {
  const item = await add('Cat treatment');
  const lowId = only(await report(item)).low?.id;
  const lasts = (said: object, ago = 0) =>
    send('PUT', `/running-low/${lowId}/lasts`, { ...said, ago });
  await lasts({ days: 3 });
  // Two weeks away, but still a day rather than "two weeks".
  const given = { noticedOn: '2026-03-02', lastsDays: 14, neededOn: '2026-03-16' };
  expect(only(await lasts({ on: '2026-03-16' })).low).toMatchObject(given);
  expect(only(await lasts({ on: '2026-03-16' })).low).toMatchObject(given);
  // Said before that, and sent late.
  expect(only(await lasts({ on: '2026-03-20' }, 600)).low).toMatchObject(given);
  expect(only(await lasts({ on: '2026-03-02' })).low).toMatchObject({ lastsDays: 0 });
  for (const on of ['2026-03-01', '2027-03-03', '2026-02-30', 'Friday']) {
    expect((await lasts({ on })).statusCode, on).toBe(400);
  }
  expect((await lasts({})).statusCode).toBe(400);
  // About how long takes the place of a day, and a day of that.
  expect(only(await lasts({ days: 3 })).low).not.toHaveProperty('neededOn');
  await lasts({ on: '2026-03-16' });
  await send('PUT', `/running-low/${lowId}/got-it`, { ago: 0 });
  clock = new Date('2026-04-10T01:00:00Z');
  const next = only(await report(item)).low;
  expect(next?.lastsDays).toBe(3);
  expect(next).not.toHaveProperty('neededOn');
});

test('a day given for something already reported is that day, not so many days later', async () => {
  const item = await add('Cat treatment');
  await report(item);
  clock = new Date(clock.getTime() + 5 * 24 * 60 * 60 * 1000);
  // Reported again by a phone that had not heard, which then says the day.
  const mine = randomUUID();
  await send('POST', `/items/${item}/running-low`, { id: mine, ago: 0 });
  const said = await send('PUT', `/running-low/${mine}/lasts`, { on: '2026-04-20', ago: 0 });
  expect(only(said).low).toMatchObject({ noticedOn: '2026-03-02', neededOn: '2026-04-20' });
});
