import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { addDays } from '../src/dates.ts';
import type { Past, Timing } from '../src/past.ts';
import {
  declined,
  deliveryWords,
  leadChanges,
  type Suggestion,
  suggest,
  suggestionWords,
} from '../src/suggest.ts';

/** Newest first, as the phone has them: how long each took, and how that went. */
function item(orders: [days: number | null, timing?: Timing, more?: Partial<Past>][], more = {}) {
  const past = orders.map(([days, timing, extra], n): Past => {
    const orderedOn = addDays('2026-03-20', -30 * n);
    const arrivedOn = days === null ? null : addDays(orderedOn, days);
    return { id: String(n), orderedOn, arrivedOn, ...(timing && { timing }), ...extra };
  });
  return { id: 'litter', name: 'Cat litter', kind: 'buy', leadDays: 3, past, ...more } as Item;
}
const offered = (...of: Parameters<typeof item>) => {
  const offer = suggest(item(...of));
  return offer && [offer.kind, offer.days];
};

test('a Lead time is offered once three orders say it is wrong by two days or more', () => {
  expect(offered([[5], [5]])).toBeUndefined();
  expect(offered([[5], [5], [5]])).toEqual(['lead', 5]);
  expect(offered([[4], [4], [4]])).toBeUndefined();
  expect(offered([[1], [1], [1]])).toEqual(['lead', 1]);
  // One very late order isn't usual.
  expect(offered([[21], [3], [3]])).toBeUndefined();
  // Of two in the middle, the longer.
  expect(offered([[3], [3], [6], [6]])).toEqual(['lead', 6]);
});

test('only orders that say how long they took count towards it', () => {
  expect(offered([[5], [5], [null]])).toBeUndefined();
  expect(offered([[9], [9], [0, undefined, { got: true }]])).toBeUndefined();
  expect(offered([[5], [5], [5]], { leadDays: null })).toBeUndefined();
  expect(offered([[5], [5], [5]], { kind: 'service' })).toBeUndefined();
  // Never none at all, which is how buying it locally is said.
  expect(offered([[0], [0], [0]])).toEqual(['lead', 1]);
});

test('a Lead time turned down is only offered again if it would be different', () => {
  expect(offered([[5], [5], [5]], { leadKept: 5 })).toBeUndefined();
  expect(offered([[6], [6], [6]], { leadKept: 5 })).toBeUndefined();
  expect(offered([[7], [7], [7]], { leadKept: 5 })).toEqual(['lead', 7]);
});

test('it is offered earlier after two of the last three came too late, though not slowly', () => {
  expect(offered([[3, 'ranOut']])).toBeUndefined();
  expect(
    offered([
      [3, 'ranOut'],
      [3, 'ranOut'],
    ]),
  ).toEqual(['soon', 14]);
  expect(
    offered([
      [3, 'ranOut'],
      [3, 'inTime'],
      [2, 'ranOut'],
    ]),
  ).toEqual(['soon', 14]);
  expect(
    offered([
      [3, 'inTime'],
      [3, 'inTime'],
      [3, 'ranOut'],
      [3, 'ranOut'],
    ]),
  ).toBeUndefined();
  expect(
    offered([
      [4, 'ranOut'],
      [4, 'ranOut'],
    ]),
  ).toBeUndefined();
  // Not sure, or not said, says nothing.
  expect(offered([[3, 'ranOut'], [3], [3, 'unsure'], [3, 'unsure'], [3, 'ranOut']])).toEqual([
    'soon',
    14,
  ]);
  expect(
    offered(
      [
        [3, 'ranOut'],
        [3, 'ranOut'],
      ],
      { soon: 21 },
    ),
  ).toBeUndefined();
});

test('it is offered later after two of the last three came too early', () => {
  expect(
    offered([
      [3, 'early'],
      [3, 'ranOut'],
      [3, 'early'],
    ]),
  ).toEqual(['soon', 3]);
  expect(
    offered(
      [
        [3, 'early'],
        [3, 'early'],
      ],
      { soon: 14 },
    ),
  ).toEqual(['soon', 7]);
  expect(
    offered(
      [
        [3, 'early'],
        [3, 'early'],
      ],
      { soon: 3 },
    ),
  ).toBeUndefined();
});

test('once settled, only what arrives afterwards counts', () => {
  const late: Parameters<typeof item>[0] = [
    [3, 'ranOut'],
    [3, 'ranOut'],
    [3, 'ranOut'],
  ];
  expect(offered(late, { soonAsked: '2026-03-23' })).toBeUndefined();
  expect(offered(late, { soonAsked: '2026-02-21' })).toBeUndefined(); // One since.
  expect(offered(late, { soonAsked: '2026-02-20' })).toEqual(['soon', 14]);
  // Changing the Lead time settles it too, or orders that were slow would now look prompt.
  expect(leadChanges(item(late), 4, '2026-03-24')).toEqual([
    { kind: 'lead', days: 4 },
    { kind: 'answer', question: 'soonAsked', value: '2026-03-24' },
  ]);
  // Nor does Orbit argue with what someone has just said.
  const five = item([[5], [5], [5]], { leadDays: 0 });
  expect(leadChanges(five, 0, '2026-03-24')).toContainEqual({
    kind: 'answer',
    question: 'leadKept',
    value: 5,
  });
  expect(leadChanges(five, 5, '2026-03-24')).toHaveLength(2);
  expect(leadChanges({}, 5, '2026-03-24')).toEqual([{ kind: 'lead', days: 5 }]);
});

test('turning one offer down doesn’t bring up another from the same orders', () => {
  const one = item([[4, 'early'], [4, 'early'], [4]], { leadDays: 10 });
  const offer = suggest(one);
  expect(offer?.kind).toBe('lead');
  const said = declined(offer as Suggestion, '2026-03-24');
  const after = Object.fromEntries(said.map(({ question, value }) => [question, value]));
  expect(suggest({ ...one, ...after })).toBeUndefined();
});

test('bookings say nothing about deliveries, nor lateness without a Lead time', () => {
  const booked = { booked: true } as const;
  const bookings: Parameters<typeof item>[0] = [
    [20, undefined, booked],
    [20, undefined, booked],
    [20, undefined, booked],
  ];
  expect(offered(bookings)).toBeUndefined();
  expect(
    offered(
      [
        [20, 'ranOut'],
        [20, 'ranOut'],
      ],
      { leadDays: null },
    ),
  ).toBeUndefined();
});

test('each offer says what each answer does', () => {
  const words = (...of: Parameters<typeof item>) => {
    const offer = suggest(item(...of));
    return offer && Object.values(suggestionWords(offer));
  };
  expect(words([[5], [5], [5]])).toEqual([
    'Cat litter usually takes about 5 days to arrive. Allow for that, instead of 3 days?',
    'Allow 5 days',
    'Keep 3 days',
  ]);
  expect(words([[7], [7], [7]], { leadDays: 0 })).toEqual([
    'Cat litter usually takes about a week to arrive. Allow for that?',
    'Allow a week',
    'Leave it',
  ]);
  expect(
    words([
      [3, 'ranOut'],
      [3, 'ranOut'],
    ]),
  ).toEqual([
    'Cat litter has often come after you had run out. Bring it up two weeks ahead, instead of a week?',
    'Two weeks ahead',
    'Keep a week',
  ]);
  expect(
    words([
      [3, 'early'],
      [3, 'early'],
    ])?.[0],
  ).toBe('Cat litter has often come too early. Bring it up 3 days ahead, instead of a week?');
});

test('how long orders have taken, by Supplier once there are two', () => {
  const from = (supplier: string) => ({ supplier });
  expect(deliveryWords(item([]))).toBe('');
  expect(deliveryWords(item([[null], [0, undefined, { got: true }]]))).toBe('');
  expect(deliveryWords(item([[0], [0]]))).toBe('Lately it has taken less than a day to arrive.');
  expect(deliveryWords(item([[4]]))).toBe('Last time it took 4 days to arrive.');
  expect(deliveryWords(item([[4, undefined, from('Example Pets')], [6]]))).toBe(
    'Lately it has taken about 6 days to arrive.',
  );
  expect(
    deliveryWords(
      item([
        [3, undefined, from('Example Pets')],
        [8, undefined, from('Example Teas')],
        [3, undefined, from('example pets')],
        [5],
      ]),
    ),
  ).toBe('Lately it has taken about 3 days from Example Pets; 8 days from Example Teas, once.');
  expect(deliveryWords(item([[4]], { kind: 'service' }))).toBe('');
});
