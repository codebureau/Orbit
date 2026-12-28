import type { Item } from './api.ts';
import { cleanName } from './names.ts';

/** What setting up an Item can ask, besides its Lead time. Each can be left unanswered. */
export type Answers = Pick<Item, 'kind' | 'orderLasts' | 'pack' | 'packs'>;
export type Question = keyof Answers;

export const LONGEST_ORDER_DAYS = 730;
export const PACK_LENGTH = 40;

const whole = (value: unknown, most: number) =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= most;

/** The answer as it should be kept, or undefined if it isn't one. Null takes an answer back. */
export function checkAnswer(question: string, value: unknown): string | number | null | undefined {
  if (value === null)
    return ['kind', 'orderLasts', 'pack', 'packs'].includes(question) ? null : undefined;
  if (question === 'orderLasts') {
    return whole(value, LONGEST_ORDER_DAYS) ? Number(value) : undefined;
  }
  if (question === 'kind') return value === 'buy' || value === 'service' ? value : undefined;
  if (question === 'packs') return whole(value, 99) ? Number(value) : undefined;
  if (question !== 'pack' || typeof value !== 'string') return undefined;
  const pack = cleanName(value);
  return pack && pack.length <= PACK_LENGTH ? pack : undefined;
}
