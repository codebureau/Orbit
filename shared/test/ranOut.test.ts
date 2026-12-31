import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { onItsWay } from '../src/onItsWay.ts';
import { nudge, summary } from '../src/reminders.ts';
import { attention, standing } from '../src/supply.ts';

const today = '2026-03-02'; // Monday
const tea = (more: Partial<Item> = {}): Item => ({
  id: 'tea',
  name: 'Tea',
  leadDays: 3,
  usualDays: 7,
  kind: 'buy',
  orderLasts: null,
  pack: null,
  packs: null,
  supply: null,
  low: { id: 'low', noticedOn: '2026-02-27', lastsDays: 7 },
  order: null,
  ranOut: { id: 'check', on: today },
  ...more,
});

test('it says it ran out, not that it probably will', () => {
  expect(attention(tea(), today)).toEqual({
    neededBy: today,
    actBy: today,
    soon: true,
    headline: 'ran out today',
    detail: 'Buy it locally, or order today.',
  });
  expect(attention(tea(), '2026-03-03')?.headline).toBe('ran out yesterday');
  expect(attention(tea({ leadDays: 0 }), today)?.detail).toBe('Buy it today.');
  expect(standing(tea({ low: null }), today)).toBe('ran out today');
});

test('held up, it says until when there is likely to be none', () => {
  const held = (more: object = {}) => ({ heldUp: { id: 'held', until: '2026-03-10', ...more } });
  expect(attention(tea(held()), today)).toMatchObject({
    headline: 'order from Tue 10 Mar',
    detail: 'Ran out today. You may be without it until about Fri 13 Mar.',
  });
  expect(attention(tea(held({ unsure: true })), today)?.detail).toBe(
    'Ran out today. Orbit will ask again Tue 10 Mar.',
  );
});

test('on its way, it says so instead of guessing', () => {
  const order = { id: 'order', orderedOn: '2026-03-01', expectedOn: null };
  const says = (more: Partial<Item> = {}, on = today) =>
    onItsWay({ ...tea(more), order }, on).detail;
  expect(says()).toBe('Ordered yesterday. It ran out today.');
  expect(says({ low: null })).toBe('Ordered yesterday. It ran out today.');
  expect(says({}, '2026-03-09')).toBe('It was expected about Wed 4 Mar. It ran out Mon 2 Mar.');
});

test('it is in the summary every day for a week, and never "the last day" after someone has said so', () => {
  expect(summary([tea()], today)?.title).toBe('Tea: ran out today');
  // Said after that morning's, the next is the first anyone else hears of it.
  expect(summary([tea()], '2026-03-03')?.title).toBe('Tea: ran out yesterday');
  expect(summary([tea({ low: null })], '2026-03-08')?.title).toBe('Tea: ran out Mon 2 Mar');
  expect(summary([tea()], '2026-03-09')).toBeUndefined();
  expect(nudge(tea(), today)).toBeUndefined();
  expect(nudge(tea(), today, true)?.title).toBe('Tea: ran out today');
  // It comes back once, on the day it can be ordered.
  const held = tea({ heldUp: { id: 'held', until: '2026-03-10' } });
  expect(summary([held], '2026-03-05')).toBeUndefined();
  expect(summary([held], '2026-03-10')?.title).toBe('Tea: ran out Mon 2 Mar');
  expect(summary([held], '2026-03-11')).toBeUndefined();
  const sooner = tea({ heldUp: { id: 'held', until: '2026-03-04' } });
  expect(summary([sooner], '2026-03-05')).toBeUndefined();
});
