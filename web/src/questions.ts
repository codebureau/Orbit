import type { Item } from '../../shared/src/api.ts';
import { duration, LASTS_DAYS, sentence } from '../../shared/src/runningLow.ts';
import { SOON_CHOICES } from '../../shared/src/suggest.ts';

// Questions asked in more than one place.

export const LEAD_LABEL = 'How long does it usually take to arrive?';
export const LEAD = [
  { value: 0, label: 'I buy it locally' },
  { value: 3, label: 'A few days' },
  { value: 7, label: 'A week' },
  { value: 14, label: 'Two weeks' },
];

/** The same question about something that needs doing. */
export const AHEAD_LABEL = 'Does it need booking ahead?';
export const AHEAD = [
  { value: 0, label: 'No' },
  { value: 3, label: 'A few days' },
  { value: 7, label: 'A week' },
  { value: 14, label: 'Two weeks' },
  { value: 30, label: 'A month' },
];
export const leadQuestion = (kind: Item['kind']) =>
  kind === 'service'
    ? { label: AHEAD_LABEL, options: AHEAD }
    : { label: LEAD_LABEL, options: LEAD };

/** Said from either half of a pair. */
export const PAIR_HINT = 'If so, Orbit can work out when to order, in time for the next one.';

/** What the next of something that repeats is counted from. */
export const FROM_LABEL = 'What is the next one counted from?';
export const FROM = [
  { value: 'done', label: 'When it was last done' },
  { value: 'due', label: 'The day it was due' },
] as const;
export const fromName = (value: 'done' | 'due') =>
  value === 'due' ? 'the day it was due' : 'when it was last done';

export const DUE_LABEL = 'When is it next due?';
export const LEFT_LABEL = 'How much is left?';
/** Where nothing else says it has run out. */
export const NONE_LEFT = { value: 0, label: 'None' };
/** Rough on purpose: Orbit never asks anyone to count. Each is how many days that much lasts. */
export const leftChoices = (orderLasts: number) =>
  [
    { value: orderLasts, label: 'Nearly all of it' },
    { value: Math.round(orderLasts / 2), label: 'About half' },
    { value: Math.round(orderLasts / 5), label: 'Not much' },
    // None would say that it has run out.
  ].filter(({ value }) => value > 0);

const lengths = (days: number[]) =>
  days.map((value) => ({ value, label: sentence(duration(value)) }));
export const ORDER_LASTS = lengths([14, 30, 60, 90]);
/** Roughly, from the day someone noticed. */
export const LASTS = LASTS_DAYS.map((value) => ({
  value,
  label: value === 3 ? 'A few days' : sentence(duration(value)),
}));
export const SOON = lengths(SOON_CHOICES);
export const EVERY = lengths([30, 90, 180, 365]);
export const PACKS = [1, 2, 3, 4, 6].map((value) => ({ value, label: String(value) }));
