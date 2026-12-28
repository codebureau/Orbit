import { duration, sentence } from '../../shared/src/runningLow.ts';

// Questions asked in more than one place.

export const LEAD_LABEL = 'How long does it usually take to arrive?';
export const LEAD = [
  { value: 0, label: 'I buy it locally' },
  { value: 3, label: 'A few days' },
  { value: 7, label: 'A week' },
  { value: 14, label: 'Two weeks' },
];

export const LEFT_LABEL = 'How much is left?';
/** Rough on purpose: Orbit never asks anyone to count. Each is how many days that much lasts. */
export const leftChoices = (orderLasts: number) => [
  { value: orderLasts, label: 'Nearly all of it' },
  { value: Math.round(orderLasts / 2), label: 'About half' },
  { value: Math.round(orderLasts / 5), label: 'Not much' },
];

export const ORDER_LASTS = [14, 30, 60, 90].map((value) => ({
  value,
  label: sentence(duration(value)),
}));
export const PACKS = [1, 2, 3, 4, 6].map((value) => ({ value, label: String(value) }));
