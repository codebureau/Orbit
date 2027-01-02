import type { Item } from './api.ts';
import { ANYONE } from './assigned.ts';
import { readBarcode } from './barcodes.ts';
import { MOST_HOLDS } from './counting.ts';
import { isDate } from './dates.ts';
import { checkEmoji } from './emoji.ts';
import { cleanName } from './names.ts';
import { checkNote } from './notes.ts';
import { checkProduct } from './past.ts';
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
    | 'product'
    | 'usedTo'
    | 'unit'
    | 'holds'
    | 'soon'
    | 'soonAsked'
    | 'leadKept'
    | 'regular'
    | 'oneOff'
    | 'by'
    | 'nextFrom'
    | 'note'
    | 'barcode'
    | 'topic'
    | 'emoji'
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
  'product',
  'usedTo',
  'unit',
  'holds',
  'soon',
  'soonAsked',
  'leadKept',
  'regular',
  'oneOff',
  'by',
  'nextFrom',
  'note',
  'barcode',
  'topic',
  'emoji',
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

/** Those that came from one day to another really lasted no longer than so many days. */
export interface Lasted {
  from: string;
  to: string;
  days: number;
}
/** As many times as that can be said of one thing. */
export const MOST_LASTED = 9;

/** "2026-03-01 2026-06-30 35", with a comma between if it was said more than once. Undefined if it isn't that. */
export function readLasted(value: unknown): Lasted[] | undefined {
  if (typeof value !== 'string') return undefined;
  const all = value.split(',').map((one) => {
    const [from = '', to = '', count = '', ...more] = one.split(' ');
    const fits = isDate(from) && isDate(to) && from <= to && /^[1-9]\d{0,2}$/.test(count);
    return { from, to, days: fits && more.length === 0 ? Number(count) : 0 };
  });
  const isOne = all.every(({ days }) => days > 0 && days <= LONGEST_ORDER_DAYS);
  return isOne && all.length <= MOST_LASTED ? all : undefined;
}
export const lastedValue = (all: Lasted[]) =>
  all.map(({ from, to, days }) => `${from} ${to} ${days}`).join(',');

/** What was usual before something else took its place. Either may be missing. */
export interface UsedTo {
  name?: string;
  code?: string;
}
/** As many as are remembered. */
const MOST_USED_TO = 9;
/** "2000000000015 Example Clumping", or only one of them, a line each with the latest first. */
export const readUsedTo = (value: unknown): UsedTo[] =>
  (typeof value === 'string' ? value.split('\n') : []).flatMap((line) => {
    const [, code, name] = /^(\d{8,14}(?= |$))? ?(.*)$/u.exec(line) ?? [];
    return code || name ? [{ ...(name && { name }), ...(code && { code }) }] : [];
  });
/** Undefined if there is none. A name that starts like a barcode is told from one by the space before it. */
export const usedToValue = (all: UsedTo[]): string | undefined =>
  all
    .flatMap(({ name, code }) => (name ? [`${code ?? ''} ${name}`] : code ? [code] : []))
    .slice(0, MOST_USED_TO)
    .join('\n') || undefined;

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
  if (question === 'nextFrom') return value === 'done' || value === 'due' ? value : undefined;
  if (question === 'soon') return whole(value, MOST_SOON_DAYS) ? Number(value) : undefined;
  if (question === 'leadKept') return whole(value, 365) ? Number(value) : undefined;
  if (question === 'regular') return value === 'no' ? value : undefined;
  if (question === 'soonAsked') return isDate(value) ? value : undefined;
  if (question === 'packs') return whole(value, 99) ? Number(value) : undefined;
  if (question === 'holds') return whole(value, MOST_HOLDS) ? Number(value) : undefined;
  if (question === 'barcode') return readBarcode(value);
  if (question === 'product') return checkProduct(value);
  if (question === 'usedTo') {
    return usedToValue(
      readUsedTo(value).map(({ name, code }) => ({
        name: checkProduct(name),
        code: readBarcode(code),
      })),
    );
  }
  if (question === 'note') return checkNote(value);
  if (question === 'topic') return checkTopic(value);
  if (question === 'emoji') return checkEmoji(value);
  if (question === 'assigned') return checkAssigned(value);
  if (question === 'assignedOnce') return value === ANYONE ? value : checkAssigned(value);
  if (question === 'othersToo') return value === 'no' ? value : undefined;
  const most = { pack: PACK_LENGTH, unit: UNIT_LENGTH }[question];
  if (!most || typeof value !== 'string') return undefined;
  const words = cleanName(value);
  return words && words.length <= most ? words : undefined;
}
