import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Item } from '../../shared/src/api.ts';
import { droppedWords, Store } from '../src/store.ts';

const alex = { id: 'alex', name: 'Alex' };
const sam = { id: 'sam', name: 'Sam' };
const home = { id: 'home', name: 'Sample House', timeZone: 'Australia/Sydney' };
const tea: Item = {
  id: 'tea',
  name: 'Tea',
  leadDays: 3,
  usualDays: 7,
  kind: null,
  orderLasts: null,
  pack: null,
  packs: null,
  supply: null,
  low: null,
  order: null,
};
const report = { kind: 'report', itemId: 'tea', lowId: 'low' } as const;
const gotIt = { kind: 'gotIt', itemId: 'tea', lowId: 'low' } as const;

type Answer = { status: number; body: unknown } | 'lost';
let sent: { method: string; path: string; body?: Record<string, unknown>; justMe: boolean }[];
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
    sent.push({
      method,
      path,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      justMe: new Headers(init.headers).has('Orbit-Just-Me'),
    });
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
  expect(store.view()).toEqual({ items: [tea], routines: [], waiting: [], problem: undefined });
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
  expect(store.view()).toMatchObject({ problem: 'unreachable', waiting: [report, gotIt] });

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
  expect(reopened.view()).toMatchObject({ problem: undefined, waiting: [] });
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
  expect(refused).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining('another device'),
    expect.objectContaining({ kind: 'report' }),
  );
  expect(store.view()).toEqual({ items: [tea], routines: [], waiting: [], problem: undefined });
});

test('what is said of something once it is Just me says so, in case that is refused', async () => {
  const store = new Store(alex, home);
  await store.sync();
  lose();
  const note = (value: string) =>
    store.do({ kind: 'answer', itemId: 'tea', question: 'note', value });
  note('Two boxes');
  store.do({ kind: 'justMe', itemId: 'tea', value: true });
  note('A hamper');
  store.do({ kind: 'justMe', itemId: 'tea', value: false });
  note('Three boxes');
  store.do({ kind: 'track', itemId: 'foil', name: 'Foil', justMe: true });
  store.do({ kind: 'answer', itemId: 'foil', question: 'kind', value: 'buy' });
  await store.sync();
  sent = [];
  const refused = vi.fn();
  store.onRefused = refused;
  answer = (method, path) => {
    if (method === 'GET') return fine();
    const last = sent.at(-1);
    if (last?.body?.value === true) return { status: 400, body: { error: 'others_too' } };
    const seen = last?.justMe && path.includes('/tea/');
    return seen ? { status: 400, body: { error: 'seen_by_all' } } : fine();
  };
  await store.sync();
  const those = changes().map(({ body, justMe }) => [body?.value ?? body?.name, justMe]);
  expect(those).toEqual([
    ['Two boxes', false],
    [true, false],
    ['A hamper', true],
    [false, false],
    ['Three boxes', false],
    ['Foil', false],
    ['buy', true],
  ]);
  expect(refused).toHaveBeenLastCalledWith(
    expect.stringContaining('what you said about it since was not sent'),
    expect.anything(),
  );
  expect(store.view().waiting).toEqual([]);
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

test('it tries again by itself every 15 seconds, and says when an answer is slow', async () => {
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('removeEventListener', () => {});
  vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {} });
  const store = new Store(alex, home);
  lose();
  const stop = store.start();
  await vi.advanceTimersByTimeAsync(0);
  store.do(report);
  await vi.advanceTimersByTimeAsync(0);
  sent = [];
  answer = () => new Promise(() => {});
  await vi.advanceTimersByTimeAsync(15_000);
  expect(sent).toHaveLength(1);
  stop();

  answer = fine;
  const second = new Store(sam, home);
  await second.sync();
  answer = () => new Promise((resolve) => setTimeout(() => resolve(fine()), 5000));
  second.do(report);
  await vi.advanceTimersByTimeAsync(2900);
  expect(second.view().problem).toBeUndefined();
  await vi.advanceTimersByTimeAsync(200);
  expect(second.view().problem).toBe('unreachable');
  await vi.advanceTimersByTimeAsync(20_000);
  expect(second.view()).toMatchObject({ problem: undefined, waiting: [] });
});

test('two tabs keep each other’s changes, and send one at a time', async () => {
  let turn: Promise<unknown> = Promise.resolve();
  const request = (_: string, work: () => Promise<void>) => {
    turn = turn.then(work);
    return turn;
  };
  vi.stubGlobal('navigator', { locks: { request } });
  const [one, two] = [new Store(alex, home), new Store(alex, home)];
  await Promise.all([one.sync(), two.sync()]);
  lose();
  one.do(report);
  two.do(gotIt);
  await Promise.all([one.sync(), two.sync()]);
  expect(new Store(alex, home).view().waiting).toMatchObject([report, gotIt]);
  sent = [];
  answer = fine;
  await Promise.all([one.sync(), two.sync()]);
  expect(changes().map((r) => r.method)).toEqual(['POST', 'PUT']);
});

test('after a refusal it fetches the latest', async () => {
  const store = new Store(alex, home);
  await store.sync();
  sent = [];
  answer = (method) => (method === 'GET' ? fine() : { status: 404, body: { error: 'not_found' } });
  store.do(gotIt);
  await store.sync();
  expect(sent.map((r) => r.method)).toEqual(['PUT', 'GET']);
});

test('only a final refusal drops a change; anything else is kept and called trouble', async () => {
  const store = new Store(alex, home);
  await store.sync();
  for (const status of [403, 408, 429, 500]) {
    answer = () => ({ status, body: { error: 'busy' } });
    if (status === 403) store.do(report);
    await store.sync();
    expect(store.view()).toMatchObject({ problem: 'trouble', waiting: [report] });
  }
});

test('a clock put right since never gives an impossible time', async () => {
  const store = new Store(alex, home);
  await store.sync();
  lose();
  for (const wrong of ['2026-03-09T01:00:00Z', '1970-01-02T00:00:00Z']) {
    vi.setSystemTime(new Date(wrong));
    store.do(report);
  }
  await store.sync();
  vi.setSystemTime(new Date('2026-03-02T01:00:00Z'));
  sent = [];
  answer = fine;
  await store.sync();
  expect(changes().map((r) => r.body?.ago)).toEqual([0, 0]);
});

test('full storage keeps what was already kept, and unusable data is ignored', async () => {
  const store = new Store(alex, home);
  await store.sync();
  lose();
  store.do(report);
  await store.sync();
  const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new Error('Full');
  });
  store.do(gotIt);
  expect(store.view().waiting).toHaveLength(2);
  setItem.mockRestore();
  expect(new Store(alex, home).view().waiting).toMatchObject([report]);

  for (const odd of [
    '[]',
    '"x"',
    '{"items":{},"waiting":[]}',
    '{"items":[]}',
    '{"waiting":[null]}',
    '{"items":[null],"waiting":[]}',
    'nonsense',
  ]) {
    localStorage.setItem('orbit:1:items:alex:home', odd);
    expect(new Store(alex, home).view()).toMatchObject({ items: undefined, waiting: [] });
  }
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
  expect(store.view()).toEqual({ items: [tea], routines: [], waiting: [], problem: undefined });
});

test('a photo is refused when too many wait, and everything after it is still kept', async () => {
  lose();
  const store = new Store(alex, home);
  await store.sync();
  const data = 'a'.repeat(130_000);
  const add = () => store.do({ kind: 'photo', itemId: 'tea', photoId: 'p', was: null, data });
  let kept = 0;
  while (add() && kept < 100) kept += 1;
  expect(kept).toBe(15);
  expect(store.do(report)).toBe(true);
  // Closed and opened again.
  expect(new Store(alex, home).view().waiting).toHaveLength(16);
});

test('a photo the phone fails to keep is refused, and nothing else changes', async () => {
  lose();
  const store = new Store(alex, home);
  await store.sync();
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new Error('full');
  });
  const photo = { kind: 'photo', itemId: 'tea', photoId: 'p', was: null, data: 'abcd' } as const;
  expect(store.do(photo)).toBe(false);
  expect(store.view().waiting).toEqual([]);
});

test('a photo that is slow to send is not called a lost connection', async () => {
  const store = new Store(alex, home);
  await store.sync();
  answer = (method) => (method === 'PUT' ? new Promise(() => {}) : fine());
  store.do({ kind: 'photo', itemId: 'tea', photoId: 'p', was: null, data: 'abcd' });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(store.view().problem).toBeUndefined();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(store.view().problem).toBe('unreachable');
});

test('when several are refused, one message names them all, with the real reason', async () => {
  const store = new Store(alex, home);
  await store.sync();
  lose();
  const said: string[] = [];
  store.onRefused = (message) => said.push(message);
  for (const [itemId, name] of [
    ['wedge', 'Door wedge'],
    ['wire', 'Fuse wire'],
  ] as const) {
    store.do({ kind: 'add', itemId, name, lowId: `low-${itemId}` });
    store.do({ kind: 'ordered', itemId, orderId: `order-${itemId}` });
  }
  store.do(report);
  await store.sync();
  answer = (method, path) => {
    if (method === 'GET' || path.includes('/items/tea/')) return fine();
    return path.endsWith('/items')
      ? { status: 403, body: { error: 'cannot_change' } }
      : { status: 404, body: { error: 'not_found' } };
  };
  await store.sync();
  expect(said.at(-1)).toBe(
    'Door wedge and Fuse wire: You can use this, but not change it. Ask someone who can.',
  );
  expect(store.view()).toMatchObject({ waiting: [], problem: undefined });
});

test('a long list of what was refused is cut short', () => {
  const names = (count: number) =>
    droppedWords(new Map([['No.', new Set(['A', 'B', 'C', 'D', 'E'].slice(0, count))]]));
  expect([1, 2, 3, 5].map(names)).toEqual([
    'A: No.',
    'A and B: No.',
    'A, B and C: No.',
    'A, B, C and 2 more: No.',
  ]);
});
