import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { applyChange, type ItemChange } from '../src/changes.ts';
import { addDays } from '../src/dates.ts';
import { nextWeek } from '../src/heldUp.ts';
import { nudge, summary } from '../src/reminders.ts';
import { suggest } from '../src/suggest.ts';
import { attention } from '../src/supply.ts';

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
  low: { id: 'low', noticedOn: today, lastsDays: 4 }, // Friday
  order: null,
  heldUp: { id: 'held', until: '2026-03-10' }, // Tuesday of next week
  ...more,
});
const says = (more: Partial<Item> = {}, on = today) => {
  const { headline, detail } = attention(tea(more), on) ?? {};
  return [headline, detail];
};
const held = (more: Partial<NonNullable<Item['heldUp']>>) => ({
  heldUp: { id: 'held', until: '2026-03-10', ...more },
});

test('it waits for that day, and says how long there may be none', () => {
  expect(attention(tea(), today)).toEqual({
    neededBy: '2026-03-06',
    actBy: '2026-03-10',
    soon: false,
    headline: 'order from Tue 10 Mar',
    detail: 'Runs out about Friday, so you may be without it for about a week.',
  });
  expect(says(held({ why: 'Out of stock' }))[1]).toMatch(/^Out of stock\. Runs out about Friday/);
  expect(says({ leadDays: 0 })[0]).toBe('buy from Tue 10 Mar');
});

test('in time after all, it says nothing of running out early', () => {
  expect(says({ low: { id: 'low', noticedOn: today, lastsDays: 11 } })[1]).toBe(
    'Runs out about Fri 13 Mar.',
  );
  expect(says({ low: { id: 'low', noticedOn: today, lastsDays: 10 } })[1]).toBe(
    'Runs out about Thu 12 Mar, so you may be without it for about a day.',
  );
});

test('nobody knowing when claims no length of time', () => {
  expect(says(held({ unsure: true }))).toEqual([
    'can’t order it yet',
    'Runs out about Friday, so you may be without it for a while. Orbit will ask again Tue 10 Mar.',
  ]);
  expect(says({ leadDays: null })[1]).toBe(
    'Runs out about Friday, so you may be without it for a while.',
  );
});

test('once it has probably run out, or by a day someone gave, it says that', () => {
  expect(says({}, '2026-03-08')).toEqual([
    'order from Tuesday',
    'Probably run out. You may be without it until about Friday.',
  ]);
  const low = { id: 'low', noticedOn: today, lastsDays: 4, neededOn: '2026-03-06' };
  expect(says({ low })[1]).toBe('Needed by Friday, so it may be about a week late.');
  expect(says({ low, ...held({ unsure: true }) })[1]).toMatch(/so it may be late\. Orbit will ask/);
});

test('an estimate still says that it is one', () => {
  const supply = { on: '2026-03-01', left: 5, orders: 0 };
  expect(says({ low: null, supply })[1]).toMatch(/^Estimated to run out about Friday, so you may/);
});

test('an estimate that has passed is never told as if someone had noticed', () => {
  const supply = { on: '2026-02-20', left: 7, orders: 0 };
  expect(says({ low: null, supply })[1]).toBe(
    'Estimated to run out Fri 27 Feb, so it may have. You may be without it until about Fri 13 Mar.',
  );
});

test('something a Routine uses can be held up too', () => {
  const uses = [
    {
      parts: [{ id: 'p', name: null, every: 1, unit: 'day', startsOn: '2026-03-01', until: null }],
      portions: [
        { id: 'q', itemId: 'tea', name: null, halves: 2, from: '2026-03-01', until: null },
      ],
      done: [],
    },
  ] as unknown as NonNullable<Item['uses']>;
  const supply = { on: today, left: 0, orders: 0, count: { on: today, halves: 8 } };
  const plain = attention(tea({ low: null, supply, uses, heldUp: undefined }), today);
  const waits = attention(tea({ low: null, supply, uses }), today);
  expect(plain?.neededBy).toBe('2026-03-06');
  expect(waits).toMatchObject({
    neededBy: '2026-03-06',
    headline: 'order from Tue 10 Mar',
    soon: false,
  });
  expect(waits?.detail).toMatch(/^Estimated to run out about Friday, so you may be without it/);
});

test('late already, it says when it may come instead', () => {
  const low = { id: 'low', noticedOn: '2026-02-20', lastsDays: 7 };
  expect(says({ kind: 'service', low })[1]).toBe(
    'Was due about Fri 27 Feb. It may not be done until about Fri 13 Mar.',
  );
  expect(says({ kind: 'service', low, ...held({ unsure: true }) })[1]).toMatch(
    /^Was due about Fri 27 Feb\. Orbit/,
  );
});

test('about nothing anyone had reported, it stops mattering a week after that day', () => {
  const later = (on: string, lowId?: string) =>
    says(
      { low: { id: 'low', noticedOn: on, lastsDays: 4 }, ...held({ unsure: true, lowId }) },
      on,
    )[1];
  expect(later('2026-03-17')).toMatch(/See if you can now/);
  expect(later('2026-03-18')).not.toMatch(/See if you can now/);
  expect(later('2026-03-18', 'low')).toMatch(/See if you can now/);
});

test('a Service can be held up, and a One-off can’t', () => {
  const service = { kind: 'service', leadDays: 3, ...held({ why: 'Nobody is free' }) } as const;
  expect(says(service)).toEqual([
    'book from Tue 10 Mar',
    'Nobody is free. Due about Friday, so it may be about a week late.',
  ]);
  for (const leadDays of [0, null]) {
    expect(says({ ...service, leadDays })).toEqual([
      'do it from Tue 10 Mar',
      'Nobody is free. Due about Friday, so it may be about 4 days late.',
    ]);
  }
  expect(says({ ...service, oneOff: 1, by: '2026-03-06' })[0]).not.toContain('from');
});

test('when it is Needed by stays, and follows if someone changes how long it will last', () => {
  const without = attention(tea({ heldUp: undefined }), today);
  expect(attention(tea(), today)?.neededBy).toBe(without?.neededBy);
  const [after] = applyChange(
    [tea()],
    { id: '1', at: Date.parse(today), itemId: 'tea', kind: 'lasts', lowId: 'low', days: 7 },
    'UTC',
  );
  expect(after && attention(after, today)).toMatchObject({
    neededBy: '2026-03-09',
    headline: 'order from Tue 10 Mar',
  });
});

test('nothing is sent until that day, then the summary has it once', () => {
  for (const day of ['2026-03-02', '2026-03-03', '2026-03-06', '2026-03-09']) {
    expect(summary([tea()], day)).toBeUndefined();
    expect(nudge(tea(), day)).toBeUndefined();
    expect(nudge(tea(), day, true)).toBeUndefined();
  }
  // Its Act by date was a week ago, which would otherwise leave it out.
  expect(summary([tea({ heldUp: undefined })], '2026-03-10')).toBeUndefined();
  expect(summary([tea()], '2026-03-10')).toMatchObject({
    title: 'Tea: probably run out',
    canOrder: { itemId: 'tea' },
  });
  expect(nudge(tea(), '2026-03-10')).toBeUndefined();
  // One put off from the evening before doesn't come as well.
  expect(nudge(tea(), '2026-03-10', true)).toBeUndefined();
  expect(summary([tea()], '2026-03-11')).toBeUndefined();
  // Asked for again that evening, it comes even after midnight.
  expect(summary([tea()], '2026-03-11', true)).toBeDefined();
});

test('with time to spare after that day, it is reminded about as usual', () => {
  const low = { id: 'low', noticedOn: today, lastsDays: 13 }; // Act by Thursday 12 March
  const spare = tea({ low });
  expect(summary([spare], '2026-03-09')).toBeUndefined();
  expect(summary([spare], '2026-03-10')?.title).toBe('Tea: order by Thursday');
  expect(summary([spare], '2026-03-11')).toBeDefined();
  expect(nudge(spare, '2026-03-11')).toBeUndefined();
  expect(nudge(spare, '2026-03-12')?.title).toBe('Last day for Tea');
});

test('that day is mentioned even between the times it would be, with plenty of notice', () => {
  const low = { id: 'low', noticedOn: today, lastsDays: 23 }; // Act by 22 March
  const notice = tea({ low, soon: 30 });
  expect(summary([{ ...notice, heldUp: undefined }], '2026-03-10')).toBeUndefined();
  expect(summary([notice], '2026-03-10')).toBeDefined();
  expect(summary([notice], '2026-03-11')).toBeUndefined();
});

test('on the day to ask again, it asks', () => {
  expect(summary([tea(held({ unsure: true }))], '2026-03-10')?.body).toMatch(
    /See if you can now\.$/,
  );
  expect(says({}, '2026-03-10')[1]).not.toContain('See if');
});

test('next week is the Monday after, whatever today is', () => {
  expect(nextWeek('2026-03-02')).toBe('2026-03-09');
  expect(nextWeek('2026-03-07')).toBe('2026-03-09');
  expect(nextWeek('2026-03-08')).toBe('2026-03-09');
  // Over the end of daylight saving in Sydney, and of a year.
  expect(nextWeek('2026-04-04')).toBe('2026-04-06');
  expect(nextWeek('2026-12-30')).toBe('2027-01-04');
});

test('running out because of it is never a reason for different timing', () => {
  const past = (heldUp?: true) =>
    [1, 2, 3].map((n) => ({
      id: String(n),
      orderedOn: `2026-0${n}-01`,
      arrivedOn: `2026-0${n}-04`,
      timing: 'ranOut' as const,
      ...(heldUp && { heldUp }),
    }));
  expect(suggest(tea({ past: past() }))?.kind).toBe('soon');
  expect(suggest(tea({ past: past(true) }))).toBeUndefined();
  // Nor for a longer Lead time, though each took three weeks to come.
  const slow = (heldUp?: true) =>
    past(heldUp).map(({ timing: _, ...one }) => ({
      ...one,
      arrivedOn: addDays(one.orderedOn, 21),
    }));
  expect(suggest(tea({ past: slow() }))?.kind).toBe('lead');
  expect(suggest(tea({ past: slow(true) }))).toBeUndefined();
});

test('the phone shows it at once, and puts back what was there', () => {
  let items = [tea({ heldUp: undefined })];
  const at = Date.parse('2026-03-02T09:00:00Z');
  const act = (change: Record<string, unknown>) => {
    items = applyChange(items, { id: 'x', at, itemId: 'tea', ...change } as ItemChange, 'UTC');
    return items[0]?.heldUp;
  };
  expect(act({ kind: 'heldUp', heldId: 'a', until: '2026-03-05' })).toEqual({
    id: 'a',
    until: '2026-03-05',
  });
  const was = act({ kind: 'whyHeldUp', heldId: 'a', why: 'Out of stock' });
  expect(was?.why).toBe('Out of stock');
  expect(act({ kind: 'whyHeldUp', heldId: 'other', why: 'No' })).toEqual(was);
  act({ kind: 'heldUp', heldId: 'b', until: null });
  expect(items[0]?.heldUp).toBeUndefined();
  expect(act({ kind: 'undoHeldUp', heldId: 'b', was })).toEqual(was);
  // An order hides it, and says so once it has come.
  act({ kind: 'ordered', orderId: 'o' });
  expect(items[0]?.heldUp).toEqual(was);
  act({ kind: 'arrived', orderId: 'o', daysAgo: 0 });
  expect(items[0]?.heldUp).toBeUndefined();
  expect(items[0]?.past?.[0]?.heldUp).toBe(true);
});
