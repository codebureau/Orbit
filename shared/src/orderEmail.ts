import type { Item } from './api.ts';
import { type DateOnly, daysFrom, isDate } from './dates.ts';
import { cleanName } from './names.ts';
import { readPrice, SUPPLIER_LENGTH } from './past.ts';

// Reads the text of an order email. Only ever to suggest: a Person checks it before anything is recorded,
// and what can't be told for certain is left out rather than guessed.

export interface OrderEmail {
  /** What it seems to be for, with the words that say so. */
  found: { itemId: string; line: string }[];
  supplier?: string;
  /** All of it, in hundredths. */
  price?: number;
  orderedOn?: DateOnly;
  /** The last day it should come. */
  expectedOn?: DateOnly;
}

/** Far more than an order needs. */
const MOST_TEXT = 60_000;
const MOST_LINE = 300;
const LONGEST_WAIT_DAYS = 180;
const LONGEST_AGO_DAYS = 90;

/** What comes after is about things nobody ordered. */
const ADVERTS =
  /\b(you (may|might) (also )?(like|love|enjoy)|(customers|others|people) (who|also)\b.*\b(bought|viewed|like)|recommended for you|more to (love|explore)|why not try)\b/i;

const words = (text: string) =>
  (
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).map((word) => (word.length > 3 ? word.replace(/s$/, '') : word));

export function readOrderEmail(
  text: string,
  {
    items,
    suppliers,
    today,
    timeZone,
  }: {
    items: Pick<Item, 'id' | 'name'>[];
    suppliers: string[];
    today: DateOnly;
    timeZone: string;
  },
): OrderEmail {
  const every = text
    .slice(0, MOST_TEXT)
    .split(/[\r\n]+/)
    .map((line) => cleanName(line.slice(0, MOST_LINE)))
    .filter(Boolean);
  const end = every.findIndex((line) => ADVERTS.test(line));
  const lines = end < 0 ? every : every.slice(0, end);
  const reading = { today, dayFirst: !timeZone.startsWith('America/') };
  const supplier = whoFrom(lines, suppliers);
  const price = total(lines);
  const orderedOn = dayAfter(lines, ORDERED, /never/, reading, (on) => {
    const ago = daysFrom(on, today);
    return ago >= 0 && ago <= LONGEST_AGO_DAYS;
  })[0];
  const expectedOn = dayAfter(
    lines,
    EXPECTED,
    /order(ed)? (date|placed|on)|placed on/i,
    reading,
    (on) => {
      const wait = daysFrom(today, on);
      return wait >= 0 && wait <= LONGEST_WAIT_DAYS;
    },
  ).at(-1);
  return {
    found: whatFor(lines, items),
    ...(supplier && { supplier }),
    ...(price !== undefined && { price }),
    ...(orderedOn && { orderedOn }),
    ...(expectedOn && { expectedOn }),
  };
}

/** Items with every word of their name in one line. "Tea" isn't in "Tea towels" if both are kept. */
function whatFor(lines: string[], items: Pick<Item, 'id' | 'name'>[]): OrderEmail['found'] {
  const named = items
    .map(({ id, name }) => ({ itemId: id, all: [...new Set(words(name))] }))
    .filter(({ all }) => all.length > 0);
  const found = new Map<string, string>();
  for (const line of lines) {
    const inLine = new Set(words(line));
    const here = named.filter(({ all }) => all.every((word) => inLine.has(word)));
    for (const one of here) {
      const partOfOther = here.some(
        ({ all }) => all.length > one.all.length && one.all.every((word) => all.includes(word)),
      );
      if (!partOfOther && !found.has(one.itemId)) found.set(one.itemId, line);
    }
  }
  return [...found].map(([itemId, line]) => ({ itemId, line }));
}

const THANKS =
  /\b(?:order(?:ing)?|shopping|purchase|booking)\s+(?:with|from|at)\s+(\p{Lu}[^.!?,;:|<>()\n]*)/u;
const SENDER = /^from:\s*"?([^"<@]+?)"?\s*(?:<|$)/i;

function whoFrom(lines: string[], suppliers: string[]): string | undefined {
  const all = ` ${lines.map((line) => words(line).join(' ')).join(' ')} `;
  const at = (name: string) => all.indexOf(` ${words(name).join(' ')} `);
  const [known] = suppliers
    .filter((name) => words(name).length > 0 && at(name) >= 0)
    .sort((a, b) => at(a) - at(b));
  if (known) return known;
  for (const pattern of [THANKS, SENDER]) {
    for (const line of lines) {
      const name = pattern
        .exec(line)?.[1]
        // "Example Pets on 2 March" is about more than who.
        ?.replace(/\s+(?:on|and|has|is|was|today|online|for|we)\b.*$/i, '')
        .trim();
      if (name && name.length <= SUPPLIER_LENGTH && !/^\d/.test(name)) return name;
    }
  }
  return undefined;
}

/** Surest first. */
const TOTALS = [
  /\b(grand total|order total|total (paid|charged|cost|price|amount)|amount (paid|charged)|you paid)\b/i,
  /\btotal\b/i,
];
/** A total of something else. */
const NOT_ALL =
  /\bsub-?\s?total|\btotal (savings?|saved|discount|items?|gst|vat|tax|points|weight|qty|quantity)\b|\b(gst|vat|tax|savings?|discount|shipping|delivery|points) total\b/i;
const AMOUNT = /(?:\p{Sc}\s?\d[\d.,]*|\b\d[\d,]*[.,]\d{2}\b)/gu;

function total(lines: string[]): number | undefined {
  for (const pattern of TOTALS) {
    for (const [at, line] of lines.entries()) {
      const start = NOT_ALL.test(line) ? -1 : line.search(pattern);
      if (start < 0) continue;
      const next = lines[at + 1] ?? '';
      const here = line.slice(start).match(AMOUNT);
      // Pasted from a table, the amount is often on a line of its own.
      const amount =
        here?.at(-1) ?? (words(next).length <= 4 ? next.match(AMOUNT)?.[0] : undefined);
      const price = amount && readPrice(amount.replace(/[.,]$/, ''));
      if (typeof price === 'number') return price;
    }
  }
  return undefined;
}

const ORDERED =
  /\b(order(ed)? (date|placed|on)|date of order|placed on|purchased on|order date)\b/i;
const EXPECTED =
  /\b(deliver(y|ed|s|ing)?|arriv(e|es|ing|al)|expected|estimated|eta|get it|appointment|booked (in )?for|scheduled)\b/i;

interface Reading {
  today: DateOnly;
  /** 2/3 is 2 March, except where it would be February 3. */
  dayFirst: boolean;
}

/** The days that come with such words, soonest first, from the first place that has any. */
function dayAfter(
  lines: string[],
  about: RegExp,
  notAbout: RegExp,
  reading: Reading,
  fits: (on: DateOnly) => boolean,
): DateOnly[] {
  for (const [at, line] of lines.entries()) {
    const start = line.search(about);
    if (start < 0) continue;
    const after = line.slice(start);
    const next = lines[at + 1] ?? '';
    const before = notAbout.test(line) ? '' : line.slice(0, start);
    for (const part of [
      after,
      words(next).length <= 10 && !notAbout.test(next) ? next : '',
      before,
    ]) {
      const days = daysIn(part.split(notAbout)[0] ?? '', reading).filter(fits);
      if (days.length > 0) return days.sort();
    }
  }
  return [];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?';
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?';
const WEEKDAY = '(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\\b,?\\s*)?';
const TO = `\\s*(?:-|–|—|to|and)\\s*${WEEKDAY}`;
const YEAR = '(?:,?\\s*(\\d{4}))?';
/** Every way of writing a day. A range gives its last. */
const DAYS: { pattern: RegExp; read: (found: RegExpExecArray, reading: Reading) => unknown[] }[] = [
  {
    pattern: /\b(\d{4})-(\d\d)-(\d\d)\b/g,
    read: ([, year, month, day]) => [year, month, day],
  },
  {
    pattern: new RegExp(
      `\\b(?:\\d{1,2}(?:st|nd|rd|th)?${TO})?${DAY}\\s+(?:of\\s+)?${MONTH}${YEAR}`,
      'gi',
    ),
    read: ([, day, month, year]) => [year, monthOf(month), day],
  },
  {
    pattern: new RegExp(`\\b${MONTH}\\s+${DAY}(?!\\d)(?:${TO}${DAY}(?![\\d:]))?${YEAR}`, 'gi'),
    read: ([, month, day, last, year]) => [year, monthOf(month), last ?? day],
  },
  {
    pattern: /\b(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d\d)\b/g,
    read: ([, a, b, year], { dayFirst }) => {
      const [day, month] = Number(b) > 12 || (!dayFirst && Number(a) <= 12) ? [b, a] : [a, b];
      return [year?.length === 2 ? `20${year}` : year, month, day];
    },
  },
];

const monthOf = (name = '') => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

function daysIn(text: string, reading: Reading): DateOnly[] {
  return DAYS.flatMap(({ pattern, read }) =>
    [...text.matchAll(pattern)].flatMap((found) => {
      const [year, month, day] = read(found, reading);
      const on = (y: unknown) =>
        `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (year) return [on(year)];
      // Whichever year puts it nearest.
      const now = Number(reading.today.slice(0, 4));
      return [now - 1, now, now + 1]
        .map(on)
        .filter(isDate)
        .sort((a, b) => Math.abs(daysFrom(reading.today, a)) - Math.abs(daysFrom(reading.today, b)))
        .slice(0, 1);
    }),
  ).filter(isDate);
}
