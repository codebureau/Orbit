import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { checkEmoji, emojiFor, plainName, sameThing, typedEmoji } from '../src/emoji.ts';
import { clashes, named } from '../src/pairs.ts';

test('only one emoji is kept, however many parts it is made of', () => {
  for (const one of ['🐈', '🐈‍⬛', '👩🏽‍🔧', '🇬🇧', '🏴󠁧󠁢󠁷󠁬󠁳󠁿', '1️⃣', '♻️', '👍🏿', '❤️‍🔥']) {
    expect(checkEmoji(one), one).toBe(one);
    expect(checkEmoji(` ${one} `), one).toBe(one);
  }
  // Drawn in colour, though some keyboards don't say so.
  expect(checkEmoji('✂')).toBe('✂️');
  for (const wrong of ['', ' ', 'cat', '🐈🐈', '🐈 cat', '7', '#', '™', '©', 5, undefined, {}]) {
    expect(checkEmoji(wrong), String(wrong)).toBeUndefined();
  }
  expect(checkEmoji(null)).toBeNull();
});

test('a name means the same with an emoji as without', () => {
  expect(sameThing('🐈 Cat litter', 'cat litter')).toBe(true);
  expect(sameThing('Cat litter', 'Cat litter🐾')).toBe(true);
  expect(sameThing('Cat 🐈 litter', 'Cat litter')).toBe(true);
  expect(sameThing('♻ Bins', '♻️ bins')).toBe(true);
  expect(sameThing('🐈 Cat litter', 'Cat treatment')).toBe(false);
  // Someone may tell them apart by it.
  expect(sameThing('🐈 Treatment', '🐕 Treatment')).toBe(false);
  // Nothing else to go by.
  expect(sameThing('🐈', '🐈')).toBe(true);
  expect(sameThing('🐈', '🐕')).toBe(false);
  expect(sameThing('🐈', 'Cat')).toBe(false);
  expect(plainName('🐈')).toBe('🐈');
});

test('what someone names is the one it can only be', () => {
  const [cat, dog, tea] = ['🐈 Treatment', '🐕 Treatment', 'Tea'].map((name) => ({ name }));
  const all = [cat, dog, tea] as Pick<Item, 'name' | 'justMe'>[];
  expect(named(all, '🍵 tea')).toBe(tea);
  expect(named(all, '🐕 treatment')).toBe(dog);
  // Either, so neither.
  expect(named(all, 'Treatment')).toBeUndefined();
  expect(named([...all, { name: 'Treatment' }], 'treatment')).toEqual({ name: 'Treatment' });
  expect(named([{ name: 'Tea' } as Pick<Item, 'name' | 'justMe'>], '🍵 Tea', true)).toBeUndefined();
  expect(clashes({ name: '🍵 Tea' }, { name: 'Tea' })).toBe(true);
});

test('one typed at either end of a name can be taken out of it', () => {
  expect(typedEmoji('🐈 Cat litter')).toEqual({ emoji: '🐈', name: 'Cat litter' });
  expect(typedEmoji('🐈Cat litter')).toEqual({ emoji: '🐈', name: 'Cat litter' });
  expect(typedEmoji('Bins ♻')).toEqual({ emoji: '♻️', name: 'Bins' });
  for (const none of ['Cat litter', '🐈', '🐈🐾', 'Cat 🐈 litter', '7 day tablets', 'Tea™']) {
    expect(typedEmoji(none), none).toBeUndefined();
  }
});

test('what its words could stand for is offered, a few at most', () => {
  expect(emojiFor('Cat litter')).toEqual(['🐈', '🐾']);
  expect(emojiFor('Cat treatment').slice(0, 2)).toEqual(['🐈', '💊']);
  expect(emojiFor('Window clean').slice(0, 2)).toEqual(['🪟', '🧽']);
  expect(emojiFor('Bins')[0]).toBe('🗑️');
  expect(emojiFor('Tea')[0]).toBe('🍵');
  expect(emojiFor('Lamp oil and dish soap, cat food').length).toBeLessThanOrEqual(5);
  expect(emojiFor('Widget')).toEqual([]);
  // Every one of them can be kept as it is.
  for (const name of ['Recycling', 'Printer ink', 'Passport', 'Sofa', 'Gym', 'Bed', 'Flight'])
    for (const one of emojiFor(name)) expect(checkEmoji(one), one).toBe(one);
});
