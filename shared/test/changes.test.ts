import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { applyChange, type Change } from '../src/changes.ts';

const zone = 'Australia/Sydney';
const at = Date.parse('2026-03-01T20:00:00Z'); // Already Monday 2 March in Sydney.
const tea: Item = { id: 'tea', name: 'Tea', leadDays: 3, usualDays: 14, low: null };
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
  expect(after([tea], report, gotIt)).toEqual([tea]);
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
  const newer = [{ ...tea, low: { ...low, id: 'newer' } }];
  const stale: Change[] = [
    report,
    { ...base, kind: 'gotIt', lowId: 'low' },
    { ...base, kind: 'lasts', lowId: 'low', days: 3 },
    { ...base, kind: 'undoGotIt', lowId: 'low', low },
    { ...base, kind: 'undoReport', lowId: 'low', addedItem: false },
    { ...base, kind: 'undoReport', lowId: 'low', addedItem: true },
  ];
  for (const change of stale) expect(after(newer, change)).toEqual(newer);
});
