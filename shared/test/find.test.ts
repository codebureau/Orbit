import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { found } from '../src/find.ts';
import type { Routine } from '../src/routines.ts';

const item = (name: string, changes: Partial<Item> = {}): Item => ({
  id: name,
  name,
  leadDays: null,
  usualDays: 7,
  kind: 'buy',
  orderLasts: null,
  pack: null,
  packs: null,
  supply: null,
  low: null,
  order: null,
  ...changes,
});
const past = (supplier: string) => ({
  id: supplier,
  orderedOn: '2026-03-01',
  arrivedOn: '2026-03-04',
  supplier,
});

test('a name is found by any part of it, however it is typed, and needs no reason', () => {
  const litter = item('Cat litter');
  for (const words of ['cat', 'LITTER', ' litter  cat ', 'itt', '']) {
    expect(found(litter, words), words).toEqual({});
  }
  expect(found(litter, 'dog')).toBeUndefined();
  expect(found(item('Crème brûlée'), 'creme brulee')).toEqual({});
  expect(found(item('Creme'), 'crème')).toEqual({});
  expect(found(item('Miso’s food'), "miso's")).toEqual({});
  expect(found(item('가방'), '강')).toBeUndefined();
});

test('something found by anything else says why', () => {
  const litter = item('Cat litter', {
    note: 'The blue bag.\nUnscented, never the pine one',
    pack: '15 kg bag',
    order: { id: 'o', orderedOn: '2026-03-09', expectedOn: null, supplier: 'Example Teas' },
    past: [past('Example Pets'), past('Example Pets')],
  });
  expect(found(litter, 'pine')).toEqual({ because: 'Unscented, never the pine one' });
  expect(found(litter, '15 kg')).toEqual({ because: '15 kg bag' });
  expect(found(litter, 'pets')).toEqual({ because: 'From Example Pets' });
  expect(found(litter, 'teas')).toEqual({ because: 'From Example Teas' });
  const clean = item('Window clean', { kind: 'service', past: [past('Example Windows')] });
  expect(found(clean, 'example')).toEqual({ because: 'With Example Windows' });
});

test('every word must be there, but not in the same place', () => {
  const litter = item('Cat litter', { note: 'The blue bag\nNever pine', pack: '15 kg bag' });
  expect(found(litter, 'cat pine')).toEqual({ because: 'Never pine' });
  expect(found(litter, 'cat rose')).toBeUndefined();
  expect(found(litter, 'pine rose')).toBeUndefined();
  // The line that says most of it.
  expect(found(litter, '15 bag')).toEqual({ because: '15 kg bag' });
});

test('a Routine is found by its parts and who it is for, but not by what has been changed', () => {
  const part = { every: 1, unit: 'week', startsOn: '2026-03-05' } as const;
  const portion = { itemId: 'tablets', halves: 2, from: '2026-03-01' };
  const routine: Routine = {
    id: 'bins',
    name: 'Bins',
    parts: [
      { ...part, id: 'a', name: 'general waste', until: null },
      { ...part, id: 'b', name: 'recycling', until: null },
      { ...part, id: 'c', name: 'glass', until: '2026-03-01' },
    ],
    portions: [
      { ...portion, id: 'm', name: 'Miso', until: null },
      { ...portion, id: 't', name: 'Tofu', until: '2026-03-01' },
    ],
    remind: null,
    cutOff: null,
    done: [],
    note: 'Lids shut',
  };
  expect(found(routine, 'recycl')).toEqual({ because: 'General waste, recycling' });
  expect(found(routine, 'miso')).toEqual({ because: 'Miso' });
  expect(found(routine, 'lids')).toEqual({ because: 'Lids shut' });
  expect(found(routine, 'glass')).toBeUndefined();
  expect(found(routine, 'tofu')).toBeUndefined();
});

test('a long line is cut to the part that has it, between words', () => {
  const long = `${'before '.repeat(20)}the skylight too ${'after '.repeat(20)}`.trim();
  const { because = '' } = found(item('Clean', { note: long }), 'skylight') ?? {};
  expect(because).toMatch(/^… (before )+the skylight too (after )+…$/);
  expect(because.length).toBeLessThan(90);
  expect(found(item('Clean', { note: long }), 'before')?.because).toMatch(/^before /);
  const smiles = `${'🐈 '.repeat(60)}skylight`;
  expect(found(item('Clean', { note: smiles }), 'skylight')?.because).toMatch(
    /^… (🐈 )+skylight$/u,
  );
  const address = `https://example.com/${'a'.repeat(90)}skylight`;
  expect(found(item('Clean', { note: address }), 'skylight')).toEqual({ because: '… skylight' });
});

test('an emoji finds what has it, and never stops its name from being found', () => {
  const kept = item('Cat litter', { emoji: '🐈' });
  const typed = item('♻️ Bins');
  expect(found(kept, '🐈')).toEqual({});
  expect(found(kept, '🐈 litter')).toEqual({});
  expect(found(item('Cat litter'), '🐈 litter')).toEqual({});
  expect(found(item('Cat litter'), '🐈')).toBeUndefined();
  expect(found(typed, '♻')).toEqual({});
  expect(found(typed, 'bins')).toEqual({});
});
