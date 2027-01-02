import type { Item } from './api.ts';
import { inUse } from './counting.ts';
import { cleanName } from './names.ts';

// How much came, next to what is usually bought. Only for that one: the usual stays as it is.

export const MUCH_LENGTH = 40;
/** As much as usual, in hundredths. */
export const USUAL = 100;
const MOST = 1000;

/** What someone said: how it compares, and the amount itself if they gave it. */
export interface Much {
  percent: number;
  words?: string;
}

/** Kept as "50", or "50 5 kg". Undefined if it isn't one. */
export function readMuch(value: unknown): Much | undefined {
  const found = typeof value === 'string' && /^([1-9]\d{0,3})(?: (.+))?$/.exec(value);
  if (!found || Number(found[1]) > MOST) return undefined;
  const words = cleanName(found[2] ?? '');
  if (words.length > MUCH_LENGTH) return undefined;
  return { percent: Number(found[1]), ...(words && { words }) };
}
export const muchValue = ({ percent, words }: Much) => `${percent}${words ? ` ${words}` : ''}`;

/** In hundredths of the usual. If nobody has said, it is taken to be that. */
export const shareOf = (value: unknown) => readMuch(value)?.percent ?? USUAL;

/** Rough on purpose, as how long it lasts is an estimate anyway. */
export const MUCHES = [
  { value: '100', label: 'The same' },
  { value: '50', label: 'Half' },
  { value: '25', label: 'A quarter' },
  { value: '200', label: 'Double' },
];
const ABOUT: Record<number, string> = {
  25: 'about a quarter of the usual',
  50: 'about half the usual',
  200: 'about double the usual',
};

/** "5 kg", "about half the usual". Nothing if it was the usual, which needs no saying. */
export function muchWords(value: unknown): string {
  const much = readMuch(value);
  if (!much) return '';
  if (much.words) return much.words;
  if (much.percent === USUAL) return '';
  return ABOUT[much.percent] ?? `about ${much.percent}% of the usual`;
}

const UNITS: Record<string, [of: string, size: number]> = {
  mg: ['g', 0.001],
  g: ['g', 1],
  kg: ['g', 1000],
  ml: ['ml', 1],
  l: ['ml', 1000],
};
const SIZE = /(\d+(?:\.\d+)?)\s*(mg|kg|g|ml|l)(?:s\b|\b)/gi;
const SPELT: [RegExp, string][] = [
  [/\b(?:kilograms?|kilos?)\b/gi, 'kg'],
  [/\bgrams?\b/gi, 'g'],
  [/\b(?:millilitres?|milliliters?|mls)\b/gi, 'ml'],
  [/\b(?:litres?|liters?)\b/gi, 'l'],
];

/** How much "2 × 500 g bag" or "box of 80" is. Undefined unless there is only one way to take it. */
function measure(typed: string): { of: string; size: number } | undefined {
  // "kilos" can follow a number without a space.
  const spaced = typed.replace(/(\d)(?=[a-z])/gi, '$1 ').replace(/(\d),(\d{3})(?!\d)/g, '$1$2');
  const text = SPELT.reduce((all, [word, unit]) => all.replace(word, unit), spaced).replace(
    /(\d),(\d)/g,
    '$1.$2',
  );
  const sizes = [...text.matchAll(SIZE)];
  const counts = [...text.matchAll(/\bof\s+(\d+)\b(?!\s*[x×.])/gi)];
  const [only] = sizes.length > 0 ? sizes : counts;
  if (!only || sizes.length > 1 || (sizes.length === 0 && counts.length > 1)) return undefined;
  const before = /(\d+)\s*[x×]\s*$/i.exec(text.slice(0, only.index));
  const following = /^\s*[x×]\s*(\d+)\b/i.exec(text.slice(only.index + only[0].length));
  // "2 boxes of 40", and "3 bags of 5 kg".
  const several = /(\d+)\s+[a-z]+\s+(?:of\s+)?$/i.exec(text.slice(0, only.index));
  const times = Number((before ?? following ?? several)?.[1] ?? 1);
  const [of, size] = UNITS[(sizes.length > 0 && only[2]?.toLowerCase()) || ''] ?? ['', 1];
  const all = times * size * Number(only[1]);
  return all > 0 ? { of, size: all } : undefined;
}

export type Usual = Pick<Item, 'pack' | 'packs'>;

/** Whether an amount can be compared with what is usually bought. */
export const isSized = ({ pack }: Usual) => pack !== null && measure(pack) !== undefined;

/** What someone typed, next to the usual. Undefined if the two can't be compared. */
export function compare(typed: string, { pack, packs }: Usual): Much | undefined {
  const words = cleanName(typed);
  const [this_, one] = [measure(words), pack === null ? undefined : measure(pack)];
  if (!this_ || !one || this_.of !== one.of) return undefined;
  const percent = Math.round((USUAL * this_.size) / (one.size * (packs ?? 1)));
  return readMuch(muchValue({ percent, words }));
}

/** Whether how much came changes anything: what is left is estimated, or counted. */
export const asksMuch = ({
  kind,
  orderLasts,
  holds,
  uses = [],
}: Pick<Item, 'kind' | 'orderLasts' | 'holds' | 'uses'>) =>
  kind !== 'service' && Boolean(orderLasts || (holds && inUse(uses)));
