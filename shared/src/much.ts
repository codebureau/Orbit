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
const compared = (percent: number) => ABOUT[percent] ?? `about ${percent}% of the usual`;
const ABOUT: Record<number, string> = {
  25: 'about a quarter of the usual',
  50: 'about half the usual',
  200: 'about double the usual',
};

/** The same, with how an amount compares, so that one taken wrongly can be seen. */
export function muchCompared(value: unknown): string {
  const { percent = USUAL, words } = readMuch(value) ?? {};
  if (!words) return muchWords(value);
  return `${words}, ${percent === USUAL ? 'the usual amount' : compared(percent)}`;
}

/** "5 kg", "about half the usual". Nothing if it was the usual, which needs no saying. */
export function muchWords(value: unknown): string {
  const much = readMuch(value);
  if (!much) return '';
  if (much.words) return much.words;
  if (much.percent === USUAL) return '';
  return compared(much.percent);
}

const UNITS: Record<string, [of: string, size: number]> = {
  mg: ['g', 0.001],
  g: ['g', 1],
  kg: ['g', 1000],
  ml: ['ml', 1],
  cl: ['ml', 10],
  l: ['ml', 1000],
};
const SPELT: [RegExp, string][] = [
  [/\b(?:kilograms?|kilos?|kgs)\b/g, 'kg'],
  [/\b(?:grams?|gms?|gs)\b/g, 'g'],
  [/\b(?:millilitres?|milliliters?|mls)\b/g, 'ml'],
  [/\b(?:litres?|liters?)\b/g, 'l'],
];
const PARTS: Record<string, string> = { '½': '.5', '¼': '.25', '¾': '.75' };
const SIZE = /(\d+(?:\.\d+)?) ?(mg|kg|g|ml|cl|l)(?![\p{L}\p{N}])/gu;
const COUNT = /\bof (\d+)\b/g;
const ONE = 'bag|box|pack|packet|bottle|tin|can|jar|tub|carton|tray|roll|sachet|pouch|case';
const MANY =
  'bags|boxes|packs|packets|bottles|tins|cans|jars|tubs|cartons|trays|rolls|sachets|pouches|cases';
/** All there may be before it, if that has a number: "2 x", "3 bags of". */
const BEFORE = new RegExp(
  `^(\\d+) (?:x (?:(?:${ONE}|${MANY})(?: of)? ?)?|(?:${MANY})(?: of)? ?|(?<=^1 )(?:${ONE})(?: of)? ?)$`,
);
/** And after: "x 2", "bag x 2". */
const AFTER = new RegExp(`^ ?(?:(?:${ONE}|${MANY}) )?x (\\d+)$`);
/** All else that may be typed with an amount. */
const PLAIN = new RegExp(`^(?:${ONE}|x|of|a|an|one|the|about|just|only|big|small|large)$`);
const SEVERAL = new RegExp(`^(?:${MANY})$`);
/** Words that change how much there is, in ways that aren't worked out. */
const UNSURE =
  /[%/+&]|[-–—] ?\d|\b(?:half|halves|quarters?|thirds?|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|couple|pair|few|several|some|double|twice|triple|to|or|and|plus|minus|less|more)\b/;

/**
 * How much "2 × 500 g bag" or "box of 80" is. Undefined unless every number in it is accounted for: a wrong
 * amount would quietly move the next reminder, and asking again costs little.
 */
function measure(typed: string, justSize = false): { of: string; size: number } | undefined {
  // Another script's digits, "⅓", or "Roast 3 ½ kg", where the 3 may be its name.
  if (/(?![\d½¼¾])\p{N}|\p{L} ?\d+ (?:½|¼|¾|1\/2)/iu.test(typed)) return undefined;
  let text = typed
    .toLowerCase()
    .replace(/([1-9]\d*),(\d{3})(?!\d)/g, '$1$2')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d+) 1\/2\b/g, '$1.5')
    .replace(/(^|[^\d/.])1\/2\b/g, '$10.5')
    .replace(/(\d*) ?([½¼¾])/g, (_, whole, part) => `${whole || 0}${PARTS[part]}`)
    .replace(/(^|[^\d])\.(\d)/g, '$10.$2')
    .replace(/[×*]/g, ' x ')
    .replace(/(\d)(?=[a-z])/g, '$1 ')
    .replace(/\bx(?=\d)/g, 'x ');
  for (const [word, unit] of SPELT) text = text.replace(word, unit);
  text = text.replace(/\s+/g, ' ').trim();
  if (UNSURE.test(text)) return undefined;
  const sizes = [...text.matchAll(SIZE)];
  const [only, another] = sizes.length > 0 ? sizes : [...text.matchAll(COUNT)];
  if (!only || another) return undefined;
  const [before, after] = [text.slice(0, only.index), text.slice(only.index + only[0].length)];
  // "of" is part of the count, but not of a size.
  const first = BEFORE.exec(before);
  const last = AFTER.exec(after);
  if ((/\d/.test(before) && !first) || (/\d/.test(after) && !last) || (first && last)) {
    return undefined;
  }
  const [of, size] = (sizes.length > 0 && UNITS[only[2] ?? '']) || ['', 1];
  const times = first ?? last;
  if (justSize) {
    // "Under 15 kg" isn't 15 kg, and "5 kg bags" are more than one.
    const rest = `${before} ${after}`.match(/[^\s\d.]+/g) ?? [];
    const plain = (word: string) => PLAIN.test(word) || (times !== null && SEVERAL.test(word));
    if (!rest.every(plain)) return undefined;
  }
  const all = Number(times?.[1] ?? 1) * size * Number(only[1]);
  return all > 0 ? { of, size: all } : undefined;
}

export type Usual = Pick<Item, 'pack' | 'packs'>;

/** Whether an amount can be compared with what is usually bought. */
export const isSized = ({ pack }: Usual) => pack !== null && measure(pack) !== undefined;

/** What someone typed, next to the usual. Undefined if the two can't be compared. */
export function compare(typed: string, { pack, packs }: Usual): Much | undefined {
  const words = cleanName(typed);
  const [this_, one] = [measure(words, true), pack === null ? undefined : measure(pack)];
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
  supply,
}: Pick<Item, 'kind' | 'orderLasts' | 'holds' | 'uses' | 'supply'>) =>
  kind !== 'service' && Boolean(orderLasts || (holds && supply?.count && inUse(uses)));
