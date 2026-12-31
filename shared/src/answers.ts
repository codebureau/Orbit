import type { Item } from './api.ts';
import { ANYONE } from './assigned.ts';
import { readBarcode } from './barcodes.ts';
import { MOST_HOLDS } from './counting.ts';
import { isDate } from './dates.ts';
import { cleanName } from './names.ts';
import { checkNote } from './notes.ts';
import { checkTopic } from './topics.ts';

/** What setting up an Item can ask, besides its Lead time. Each can be left unanswered. */
export type Answers = Required<
  Pick<
    Item,
    | 'kind'
    | 'orderLasts'
    | 'lastedFrom'
    | 'pack'
    | 'packs'
    | 'unit'
    | 'holds'
    | 'soon'
    | 'soonAsked'
    | 'leadKept'
    | 'regular'
    | 'oneOff'
    | 'by'
    | 'note'
    | 'barcode'
    | 'topic'
    | 'assigned'
    | 'assignedOnce'
    | 'othersToo'
  >
>;
export type Question = keyof Answers;
const QUESTIONS = [
  'kind',
  'orderLasts',
  'lastedFrom',
  'pack',
  'packs',
  'unit',
  'holds',
  'soon',
  'soonAsked',
  'leadKept',
  'regular',
  'oneOff',
  'by',
  'note',
  'barcode',
  'topic',
  'assigned',
  'assignedOnce',
  'othersToo',
];

const PERSON_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The id of a Person, or null for nobody. Undefined if it is neither. */
export const checkAssigned = (value: unknown): string | null | undefined =>
  value === null || (typeof value === 'string' && PERSON_ID.test(value)) ? value : undefined;

export const LONGEST_ORDER_DAYS = 730;
export const MOST_SOON_DAYS = 60;
export const PACK_LENGTH = 40;
export const UNIT_LENGTH = 20;

/** "2026-03-01 35": each that has come since that day really lasted about so long. Undefined if it isn't one. */
export function readLasted(value: unknown): { from: string; days: number } | undefined {
  const [from = '', count = '', ...more] = typeof value === 'string' ? value.split(' ') : [];
  if (!isDate(from) || !/^[1-9]\d{0,2}$/.test(count) || more.length > 0) return undefined;
  const days = Number(count);
  return days <= LONGEST_ORDER_DAYS ? { from, days } : undefined;
}

const whole = (value: unknown, most: number) =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= most;

/** The answer as it should be kept, or undefined if it isn't one. Null takes an answer back. */
export function checkAnswer(question: string, value: unknown): string | number | null | undefined {
  if (value === null) return QUESTIONS.includes(question) ? null : undefined;
  if (question === 'orderLasts') {
    return whole(value, LONGEST_ORDER_DAYS) ? Number(value) : undefined;
  }
  if (question === 'lastedFrom') return readLasted(value) ? String(value) : undefined;
  if (question === 'kind') return value === 'buy' || value === 'service' ? value : undefined;
  if (question === 'oneOff') return value === 1 ? value : undefined;
  if (question === 'by') return value === 'any' || isDate(value) ? String(value) : undefined;
  if (question === 'soon') return whole(value, MOST_SOON_DAYS) ? Number(value) : undefined;
  if (question === 'leadKept') return whole(value, 365) ? Number(value) : undefined;
  if (question === 'regular') return value === 'no' ? value : undefined;
  if (question === 'soonAsked') return isDate(value) ? value : undefined;
  if (question === 'packs') return whole(value, 99) ? Number(value) : undefined;
  if (question === 'holds') return whole(value, MOST_HOLDS) ? Number(value) : undefined;
  if (question === 'barcode') return readBarcode(value);
  if (question === 'note') return checkNote(value);
  if (question === 'topic') return checkTopic(value);
  if (question === 'assigned') return checkAssigned(value);
  if (question === 'assignedOnce') return value === ANYONE ? value : checkAssigned(value);
  if (question === 'othersToo') return value === 'no' ? value : undefined;
  const most = { pack: PACK_LENGTH, unit: UNIT_LENGTH }[question];
  if (!most || typeof value !== 'string') return undefined;
  const words = cleanName(value);
  return words && words.length <= most ? words : undefined;
}
