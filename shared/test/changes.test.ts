import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { applyChange, applyTo, type ItemChange as Change, type Fix } from '../src/changes.ts';

const zone = 'Australia/Sydney';
const at = Date.parse('2026-03-01T20:00:00Z'); // Already Monday 2 March in Sydney.
const tea: Item = {
  id: 'tea',
  name: 'Tea',
  leadDays: 3,
  usualDays: 14,
  kind: null,
  orderLasts: null,
  pack: null,
  packs: null,
  supply: null,
  low: null,
  order: null,
};
const base = { id: 'c', at, itemId: 'tea' };
const after = (items: Item[], ...changes: Change[]) =>
  changes.reduce((all, change) => applyChange(all, change, zone), items);
const report: Change = { ...base, kind: 'report', lowId: 'low' };
const low = { id: 'low', noticedOn: '2026-03-02', lastsDays: 14 };

test('a report is dated when it was noticed, with the usual timing', () => {
  expect(after([tea], report)).toEqual([{ ...tea, low }]);
});

test('answers show at once, and the timing becomes usual', () => {
  const [item] = after(
    [tea],
    report,
    { ...base, kind: 'lasts', lowId: 'low', days: 3 },
    { ...base, kind: 'lead', days: 0 },
  );
  expect(item).toEqual({ ...tea, leadDays: 0, usualDays: 3, low: { ...low, lastsDays: 3 } });
});

test('Got it and each undo go back to where they started', () => {
  const gotIt: Change = { ...base, kind: 'gotIt', lowId: 'low' };
  const undoGotIt: Change = { ...base, kind: 'undoGotIt', lowId: 'low', low };
  const undo: Change = { ...base, kind: 'undoReport', lowId: 'low', addedItem: false };
  expect(after([tea], report, gotIt)).toMatchObject([{ low: null }]);
  expect(after([tea], report, gotIt, undoGotIt)).toEqual([{ ...tea, low }]);
  expect(after([tea], report, undo)).toEqual([tea]);
});

test('something new can be added and undone, and a known name is not added twice', () => {
  const add: Change = { ...base, itemId: 'new', kind: 'add', name: 'Cat litter', lowId: 'low' };
  const added = after([tea], add);
  expect(added[1]).toMatchObject({ name: 'Cat litter', leadDays: null, low: { lastsDays: 7 } });
  const undo: Change = {
    ...base,
    itemId: 'new',
    kind: 'undoReport',
    lowId: 'low',
    addedItem: true,
  };
  expect(after(added, undo)).toEqual([tea]);
  expect(after([tea], { ...add, name: 'TEA' })).toEqual([{ ...tea, low }]);
});

test('a change to a report that has been replaced leaves the newer one alone', () => {
  const newer = [
    {
      ...tea,
      low: { ...low, id: 'newer' },
      order: { id: 'newer', orderedOn: '2026-03-02', expectedOn: null },
    },
  ];
  const stale: Change[] = [
    report,
    { ...base, kind: 'gotIt', lowId: 'low' },
    { ...base, kind: 'lasts', lowId: 'low', days: 3 },
    { ...base, kind: 'undoGotIt', lowId: 'low', low },
    { ...base, kind: 'undoReport', lowId: 'low', addedItem: false },
    { ...base, kind: 'undoReport', lowId: 'low', addedItem: true },
    { ...base, kind: 'undoOrdered', orderId: 'order', everyone: true },
    { ...base, kind: 'arrived', orderId: 'order', daysAgo: 0 },
    { ...base, kind: 'ordered', orderId: 'order' },
  ];
  for (const change of stale) expect(after(newer, change)).toEqual(newer);
});

const ordered: Change = { ...base, kind: 'ordered', orderId: 'order' };
const order = { id: 'order', orderedOn: '2026-03-02', expectedOn: null };
const arrived = (daysAgo: number | null, days = 0): Change => ({
  ...base,
  at: at + days * 86_400_000,
  kind: 'arrived',
  orderId: 'order',
  daysAgo,
});

test('Ordered keeps the report until it arrives, and each undo goes back', () => {
  expect(after([tea], report, ordered)).toEqual([{ ...tea, low, order }]);
  const undo: Change = { ...base, kind: 'undoOrdered', orderId: 'order', everyone: false };
  const keep: Change = { ...base, kind: 'keepOrder', orderId: 'order', order };
  expect(after([tea], report, ordered, undo)).toEqual([{ ...tea, low }]);
  expect(after([tea], report, ordered, undo, keep)).toEqual([{ ...tea, low, order }]);
  expect(after([tea], report, ordered, arrived(0))).toMatchObject([{ low: null, order: null }]);
  const undoArrived: Change = { ...base, kind: 'undoArrived', orderId: 'order', order, low };
  expect(after([tea], report, ordered, arrived(null), undoArrived)).toEqual([
    { ...tea, low, order },
  ]);
});

test('what an email said shows at once, unless it already is On its way', () => {
  const said = { orderedOn: '2026-02-27', expectedOn: '2026-03-06', supplier: 'Example Teas' };
  const telling: Change = { ...base, kind: 'ordered', orderId: 'other', said };
  expect(after([tea], report, telling)).toEqual([{ ...tea, low, order: { id: 'other', ...said } }]);
  expect(after([tea], report, ordered, telling)).toEqual([{ ...tea, low, order }]);
});

test('undoing the report that added something leaves it if it has been ordered', () => {
  const undo: Change = { ...base, kind: 'undoReport', lowId: 'low', addedItem: true };
  expect(after([tea], report, ordered, undo)).toEqual([{ ...tea, order }]);
});

test('an arrival does not deal with something noticed after that day', () => {
  const later = { id: 'later', noticedOn: '2026-03-05', lastsDays: 14 };
  const items = [{ ...tea, order, low: later }];
  expect(after(items, arrived(2, 4))).toMatchObject([{ low: later, order: null }]);
  expect(after(items, arrived(1, 4))).toMatchObject([{ low: null, order: null }]);
});

test('getting something starts its Supply again, and undoing that brings back what was known', () => {
  const known = { ...tea, orderLasts: 35, supply: { on: '2026-02-10', left: 25, orders: 0 } };
  const gotIt: Change = { ...base, kind: 'gotIt', lowId: 'low' };
  const supply = { on: '2026-03-02', left: 14, orders: 1 };
  expect(after([known], report, gotIt)).toEqual([{ ...known, supply }]);
  const undo: Change = { ...base, kind: 'undoGotIt', lowId: 'low', low, supply: known.supply };
  expect(after([known], report, gotIt, undo)).toEqual([{ ...known, low }]);
  // Not Running low: 5 days were left when it came.
  expect(after([known], ordered, arrived(0))).toEqual([
    {
      ...known,
      supply: { on: '2026-03-02', left: 5, orders: 1 },
      past: [{ id: 'order', orderedOn: '2026-03-02', arrivedOn: '2026-03-02' }],
    },
  ]);
});

test('setting up, and removing', () => {
  const track: Change = { ...base, itemId: 'new', kind: 'track', name: 'Soap' };
  expect(after([tea], track)[1]).toMatchObject({ id: 'new', name: 'Soap', low: null });
  expect(after([tea], { ...track, name: 'TEA' })).toEqual([tea]);
  const [item] = after(
    [tea],
    { ...base, kind: 'answer', question: 'orderLasts', value: 35 },
    { ...base, kind: 'answer', question: 'pack', value: 'Box of 80' },
    { ...base, kind: 'left', checkId: 'check', days: 17 },
  );
  expect(item).toMatchObject({
    orderLasts: 35,
    pack: 'Box of 80',
    supply: { on: '2026-03-02', left: 17, orders: 0 },
  });
  const undo: Change = { ...base, kind: 'undoRemove', item: tea };
  expect(after([tea], { ...base, kind: 'remove' })).toEqual([]);
  expect(after([tea], { ...base, kind: 'remove' }, undo)).toEqual([tea]);
  expect(after([tea], undo)).toEqual([tea]);
});

test('a day given for an order shows at once, unless it is about another order', () => {
  const given: Change = { ...base, kind: 'expected', orderId: 'order', on: '2026-03-12' };
  expect(after([tea], ordered, given)[0]?.order?.expectedOn).toBe('2026-03-12');
  expect(after([tea], ordered, { ...given, orderId: 'other' })[0]?.order?.expectedOn).toBeNull();
});

test('putting something right shows at once, and leaves everything else alone', () => {
  const all = { items: after([tea], report, ordered), routines: [] };
  const fix = (about: string, what: Fix) =>
    applyTo(all, { id: 'f', at, kind: 'fix', fixId: 'f', about, fix: what }, zone).items[0];
  const dates: Fix = { kind: 'dates', orderedOn: '2026-02-27', arrivedOn: null };
  expect(fix('order', dates)?.order?.orderedOn).toBe('2026-02-27');
  expect(fix('older', dates)).toEqual({ ...all.items[0], uses: [] });
  expect(fix('order', { kind: 'notSo', what: 'order' })?.order).toBeNull();
  expect(fix('low', { kind: 'notSo', what: 'low' })?.low).toBeNull();
  expect(fix('tea', { kind: 'rename', name: ' Green  tea ' })?.name).toBe('Green tea');
  expect(fix('tea', { kind: 'rename', name: ' ' })?.name).toBe('Tea');
});

test('a day given for one report is not how long it usually lasts', () => {
  const lasts = (days: number, on?: string): Change => ({
    ...base,
    kind: 'lasts',
    lowId: 'low',
    days,
    ...(on && { on }),
  });
  const [given] = after([tea], report, lasts(3), lasts(14, '2026-03-16'));
  expect(given).toMatchObject({ usualDays: 3, low: { lastsDays: 14, neededOn: '2026-03-16' } });
  // About how long takes its place.
  const [about] = after([tea], report, lasts(14, '2026-03-16'), lasts(7));
  expect(about).toMatchObject({ usualDays: 7, low: { lastsDays: 7 } });
  expect(about?.low).not.toHaveProperty('neededOn');
});

test('sharing something shares what it is linked with, and can be taken back', () => {
  const portion = { id: 'p', version: 'v', name: null, itemId: 'oil', halves: 2 };
  const base = { runningLowSince: null, order: null, arrivedAt: null };
  const all = {
    items: ['oil', 'soap'].map((id) => ({
      ...base,
      id,
      name: id,
      seenBy: ['pat'],
      sharedWith: [],
    })),
    routines: [{ id: 'filling', name: 'filling', parts: [], portions: [portion], seenBy: ['pat'] }],
  } as unknown as Parameters<typeof applyTo>[0];
  const share = (value: boolean) =>
    ({ id: 'c', at: 0, kind: 'share', itemId: 'oil', personId: 'kim', value }) as const;
  const shared = applyTo(all, share(true), 'Australia/Sydney');
  expect(shared.items.map((one) => one.seenBy)).toEqual([['pat', 'kim'], ['pat']]);
  expect(shared.items.map((one) => one.sharedWith)).toEqual([['kim'], []]);
  expect(shared.routines[0]?.seenBy).toEqual(['pat', 'kim']);
  const back = applyTo(shared, share(false), 'Australia/Sydney');
  expect(back.items[0]).toMatchObject({ seenBy: ['pat'], sharedWith: [] });
  expect(back.routines[0]?.seenBy).toEqual(['pat']);
});
