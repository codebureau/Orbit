import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import { Store } from '../src/store.ts';

const alex = { id: 'alex', name: 'Alex' };
const sam = { id: 'sam', name: 'Sam' };
const home = { id: 'home', name: 'Sample House', timeZone: 'Australia/Sydney' };
const tea: Item = { id: 'tea', name: 'Tea', leadDays: 3, usualDays: 7, low: null };
const report = { kind: 'report', itemId: 'tea', lowId: 'low' } as const;
const gotIt = { kind: 'gotIt', itemId: 'tea', lowId: 'low' } as const;

type Answer = { status: number; body: unknown } | 'lost';
let sent: { method: string; path: string; body?: Record<string, unknown> }[];
let answer: (method: string, path: string) => Answer | Promise<Answer>;
const fine = (): Answer => ({ status: 200, body: [tea] });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-03-02T01:00:00Z') });
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
  vi.stubGlobal('navigator', {});
  sent = [];
  answer = fine;
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const method = init.method ?? 'GET';
    sent.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const reply = await answer(method, path);
    if (reply === 'lost') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const changes = () => sent.filter((request) => request.method !== 'GET');
const lose = () => {
  answer = () => 'lost';
};

test('a tap shows at once, before the server answers', async () => {
  const store = new Store(alex, home);
  await store.sync();
  store.do(report);
  expect(store.view().items?.[0]?.low).toMatchObject({ id: 'low', noticedOn: '2026-03-02' });
  await store.sync();
  // The server has the last word.
  expect(store.view()).toEqual({ items: [tea], waiting: [], offline: false });
});

test('changes survive closing the app, then go in order with how long ago they were done', async () => {
  const store = new Store(alex, home);
  await store.sync();
  lose();
  store.do(report);
  await store.sync();
  vi.advanceTimersByTime(60_000);
  store.do(gotIt);
  await store.sync();
  expect(store.view()).toMatchObject({ offline: true, waiting: [report, gotIt] });

  vi.advanceTimersByTime(3_600_000);
  sent = [];
  answer = fine;
  const reopened = new Store(alex, home);
  expect(reopened.view().waiting).toHaveLength(2);
  await reopened.sync();
  expect(changes().map((request) => request.body)).toEqual([
    { id: 'low', ago: 3660 },
    { ago: 3600 },
  ]);
  expect(reopened.view()).toMatchObject({ offline: false, waiting: [] });
});

test('a change is kept while the server is in trouble, or the device is signed out', async () => {
  const store = new Store(alex, home);
  await store.sync();
  const signedOut = vi.fn();
  store.onSignedOut = signedOut;
  answer = () => ({ status: 502, body: 'Bad gateway' });
  store.do(report);
  await store.sync();
  expect(store.view().waiting).toHaveLength(1);
  answer = () => ({ status: 401, body: { error: 'signed_out' } });
  await store.sync();
  expect(signedOut).toHaveBeenCalledOnce();
  expect(new Store(alex, home).view().waiting).toHaveLength(1);
});

test('a refused change is dropped and explained, and the rest still go', async () => {
  const store = new Store(alex, home);
  await store.sync();
  const refused = vi.fn();
  store.onRefused = refused;
  lose();
  store.do(report);
  store.do({ kind: 'lead', itemId: 'tea', days: 7 });
  await store.sync();
  sent = [];
  answer = (_, path) =>
    path.endsWith('/running-low') ? { status: 404, body: { error: 'not_found' } } : fine();
  await store.sync();
  expect(changes()).toHaveLength(2);
  expect(refused).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('another device'));
  expect(store.view()).toEqual({ items: [tea], waiting: [], offline: false });
});

test('something done while another is being sent is sent next, and never lost', async () => {
  const store = new Store(alex, home);
  await store.sync();
  sent = [];
  let respond = (_: Answer) => {};
  answer = () =>
    new Promise((resolve) => {
      respond = resolve;
    });
  store.do(report);
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  store.do(gotIt);
  answer = fine;
  respond(fine());
  await store.sync();
  expect(changes().map((request) => request.method)).toEqual(['POST', 'PUT']);
  expect(store.view().waiting).toEqual([]);
});

test('one Person’s waiting changes are never sent as someone else’s', async () => {
  const store = new Store(alex, home);
  await store.sync();
  lose();
  store.do(report);
  await store.sync();
  sent = [];
  answer = fine;
  await new Store(sam, home).sync();
  expect(changes()).toEqual([]);
  expect(new Store(alex, home).view().waiting).toHaveLength(1);
});

test('it still works while open if the phone will not keep anything', async () => {
  vi.stubGlobal('localStorage', undefined);
  const store = new Store(alex, home);
  await store.sync();
  lose();
  store.do(report);
  await store.sync();
  expect(store.view().waiting).toHaveLength(1);
  answer = fine;
  await store.sync();
  expect(store.view()).toEqual({ items: [tea], waiting: [], offline: false });
});
