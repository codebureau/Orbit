import type { Item } from './api.ts';
import { type DateOnly, daysFrom, isDate } from './dates.ts';
import { cleanName } from './names.ts';
import { readPrice, SUPPLIER_LENGTH } from './past.ts';

// Reads the text of an order email. Only ever to suggest: a Person checks it before anything is recorded.
// A wrong suggestion is worse than none, so a day or an amount counts only straight after the words that
// say what it is, and if two of them disagree neither is used.

export interface OrderEmail {
  /** What it seems to be for, with the words that say so. */
  found: { itemId: string; line: string }[];
  supplier?: string;
  /** All of it, in hundredths. */
  price?: number;
  orderedOn?: DateOnly;
  /** The last day it should come. */
  expectedOn?: DateOnly;
  /** It is about something cancelled or refunded, so nothing else was read. */
  cancelled?: true;
}

/** Far more than an order needs. */
const MOST_TEXT = 60_000;
const MOST_LINE = 300;
const LONGEST_WAIT_DAYS = 180;
/** For a day in numbers alone, which may have been written the other way round. */
const LONGEST_UNSURE_DAYS = 45;
const LONGEST_AGO_DAYS = 90;

/** What comes after is about things nobody ordered. */
const ADVERTS =
  /\b(you (may|might) (also )?(like|love|enjoy)|(customers|others|people) (who|also) (also )?(bought|viewed)|(recommended|picked|chosen) for you|related (products|items)|(frequently|often) bought (together|with)|more to (love|explore)|why not try)\b/i;

/** Said of this order, not of what would happen if. */
const CANCELLED =
  /\b(order|booking|appointment|subscription|item|delivery)\b[^.!?]{0,40}\b(has been|have been|was|is|now) (cancell?ed|refunded|returned)\b|\b(order|booking) (cancell?ed|cancell?ation)\b|\b(your|a|the) (refund|return)\b[^.!?]{0,40}\b(has been|was|is|of|for)\b|\bwe(’|')?(ve| have) (refunded|cancell?ed)\b|\brefund (issued|processed|confirmation)\b/i;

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
    // One with no breaks in it is still read, a piece at a time.
    .flatMap((line) => line.match(PIECES) ?? [])
    .map(cleanName)
    .filter(Boolean);
  const end = every.findIndex((line) => ADVERTS.test(line));
  const lines = end < 0 ? every : every.slice(0, end);
  if (
    lines.some((line) => CANCELLED.test(line) && !/\b(if|unless|until|before|can)\b/i.test(line))
  ) {
    return { found: [], cancelled: true };
  }
  const reading = { today, monthFirst: MONTH_FIRST.test(timeZone) };
  const supplier = whoFrom(lines, suppliers);
  const price = total(lines);
  const orderedOn = dayAfter(lines, ORDERED, reading, ({ on }) => {
    const ago = daysFrom(on, today);
    return ago >= 0 && ago <= LONGEST_AGO_DAYS;
  });
  const expectedOn = dayAfter(lines, EXPECTED, reading, ({ on, unsure }) => {
    const wait = daysFrom(today, on);
    return wait >= 0 && wait <= (unsure ? LONGEST_UNSURE_DAYS : LONGEST_WAIT_DAYS);
  });
  return {
    found: whatFor(lines, items, supplier),
    ...(supplier && { supplier }),
    ...(price !== undefined && { price }),
    ...(orderedOn && { orderedOn }),
    ...(expectedOn && { expectedOn }),
  };
}

const PIECES = new RegExp(`.{1,${MOST_LINE}}(?:\\s|$)|.{1,${MOST_LINE}}`, 'gu');

/** The only one there is, or none if they disagree. */
function agreed<T>(all: T[]): T | undefined {
  return new Set(all).size === 1 ? all[0] : undefined;
}

// What it is for

/** One thing or many: "bulbs" is "bulb", and "batteries" is "battery". */
const single = (word: string) =>
  word.length <= 3
    ? word
    : word
        .replace(/ies$/, 'y')
        .replace(/(x|ch|sh|ss)es$/, '$1')
        .replace(/([^s])s$/, '$1');
const words = (text: string) =>
  (
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).map(single);

/** What can follow the name of a thing. Any other word makes it part of something else: "bread knife". */
const AFTER_NAME =
  /^(?:\d.*|x|qty|quantity|pack|box|bag|refill|tin|jar|bottle|tub|carton|roll|sachet|in|of|with|for|from|and|is|are|has|have|was|will|by|on|at|to|each|your|size|large|small|medium)$/;

/**
 * Items with every word of their name in one line. "Tea" isn't in "Tea towels", whether or not both are
 * kept, or in the name of who sent it.
 */
function whatFor(
  lines: string[],
  items: Pick<Item, 'id' | 'name'>[],
  supplier = '',
): OrderEmail['found'] {
  const named = items
    .map(({ id, name }) => ({ itemId: id, all: [...new Set(words(name))] }))
    .filter(({ all }) => all.length > 0);
  const from = words(supplier).join(' ');
  const found = new Map<string, string>();
  for (const line of lines) {
    if (/\bnot included\b/i.test(line)) continue;
    // Each run of words with nothing between them: "Green tea, box of 80" is two.
    const runs = line.split(/[^\p{L}\p{N}\s'’&-]+/u).map((run) => {
      const all = words(run).join(' ');
      return (from ? ` ${all} `.replaceAll(` ${from} `, ' | ') : all).trim().split(' ');
    });
    const inLine = new Set(runs.flat());
    const here = named.filter(({ all: [only, ...more] }) =>
      more.length > 0
        ? [only, ...more].every((word) => inLine.has(word ?? ''))
        : runs.some((run) =>
            run.some((word, at) => {
              const next = run[at + 1];
              return word === only && (!next || next === '|' || AFTER_NAME.test(next));
            }),
          ),
    );
    for (const one of here) {
      const partOfOther = here.some(
        ({ all }) => all.length > one.all.length && one.all.every((word) => all.includes(word)),
      );
      if (!partOfOther && !found.has(one.itemId)) found.set(one.itemId, line);
    }
  }
  return [...found].map(([itemId, line]) => ({ itemId, line }));
}

// Who it is from

const NAME = "\\p{Lu}(?:[\\p{L}\\p{N}&'’-]|\\.(?=\\p{L}))*";
const THANKS = new RegExp(
  `\\b(?:[Oo]rder(?:ing|ed)?|[Ss]hopping|[Pp]urchase|[Bb]ooking|[Bb]ooked)\\s+(?:with|from|at)\\s+` +
    `(${NAME}(?:\\s+(?:&|and|of|the|\\d+|${NAME})(?![\\p{L}\\p{N}]))*)`,
  'u',
);
const SENDER = /^from:\s*"?([^"<@]+?)"?\s*(?:<|$)/i;
const NOT_WHO =
  /^(mon|tues|wednes|thurs|fri|satur|sun)day\b|^(january|february|march|april|may|june|july|august|september|october|november|december)\b|^(our|your|us|the)$/i;

function whoFrom(lines: string[], suppliers: string[]): string | undefined {
  const known = (line: string) => {
    const all = ` ${words(line).join(' ')} `;
    return suppliers.filter((name) => {
      const own = words(name).join(' ');
      return own && all.includes(` ${own} `);
    });
  };
  const right = (name = '') =>
    name && name.length <= SUPPLIER_LENGTH && !NOT_WHO.test(name) ? name : undefined;
  const thanked = lines
    .map((line) => right(THANKS.exec(line)?.[1]?.replace(/\s+(?:&|and|of|the)$/, '')))
    .find(Boolean);
  if (thanked) return known(thanked)[0] ?? thanked;
  // One forwarded says who passed it on first.
  const sent = lines.map((line) => right(SENDER.exec(line)?.[1]?.trim())).findLast(Boolean);
  if (sent) return known(sent)[0] ?? sent;
  // Someone known, unless there are several, such as whoever delivers it.
  return agreed(lines.flatMap(known));
}

// What it cost

const TOTAL =
  /^(?:your )?(?:order |grand |overall |final )?total(?: (?:paid|charged|cost|price|amount|due|payable|to pay))?(?![\p{L}\p{N}-])/iu;
const PAID = /^(?:amount|you)(?: (?:paid|charged|due|payable))(?![\p{L}\p{N}-])/iu;
/** Surer than "total" alone, which can be of anything. */
const SURE = /^(?:your )?(?:order|grand|overall|final)\b|\b(?:paid|charged|due|payable|to pay)$/i;
/** What can stand between those words and the amount. */
const BEFORE_AMOUNT =
  /^(?:[\s:=|–-]|\bincl?(?:uding|udes|\.)?\s+(?:gst|vat|tax(?:es)?|delivery|shipping|postage)\b|\b\d+ items?\b|\b[A-Z]{3}\b(?=\s*\p{Sc}?\s?\d))*$/iu;
const NUMBER = "\\d{1,3}(?:[ .,'’]\\d{3})+(?:[.,]\\d{2})?|\\d+(?:[.,]\\d{2})?";
const AMOUNT = new RegExp(
  `(\\p{Sc}|\\b[A-Z]{3})?\\s?(?<![\\d.,])(${NUMBER})(?![\\d%]|[.,]\\d)\\s?(\\p{Sc}|[A-Z]{3}\\b)?(?!\\s?(?:kg|g|ml|l|cm|mm|m|items?|points?|pcs)\\b)`,
  'gu',
);

/** The first amount in the text, and what comes before it. */
function amountIn(text: string): { before: string; price: number; after: string } | undefined {
  for (const found of text.matchAll(AMOUNT)) {
    const [whole, sign, number = '', after] = found;
    // Without a sign, only something to the hundredth is surely money.
    if (!sign && !after && !/[.,]\d{2}$/.test(number)) continue;
    const price = readPrice(number.replace(/[ '’]/g, ''));
    if (price === undefined) return undefined;
    const at = found.index;
    return { before: text.slice(0, at), price, after: text.slice(at + whole.length) };
  }
  return undefined;
}

function total(lines: string[]): number | undefined {
  const sentences = lines.flatMap((line) =>
    line.split(/(?<=[.!?])\s+(?=(?:your|order|grand|overall|final|total|amount|you)\b)/i),
  );
  const all = sentences.flatMap((line, at) => {
    const label = (TOTAL.exec(line) ?? PAID.exec(line))?.[0];
    if (!label) return [];
    // "(inc. GST of $3.86)" is about a part of it.
    const rest = line.slice(label.length).replace(/\([^)]*\)?/g, ' ');
    const sure = SURE.test(label);
    const here = amountIn(rest);
    if (here) return BEFORE_AMOUNT.test(here.before) ? [{ sure, price: here.price }] : [];
    // Pasted from a table, the amount is often on a line of its own.
    const next = BEFORE_AMOUNT.test(rest) ? amountIn(sentences[at + 1] ?? '') : undefined;
    return next && !next.before.trim() && !next.after.trim() ? [{ sure, price: next.price }] : [];
  });
  const sure = all.filter((one) => one.sure);
  return agreed((sure.length > 0 ? sure : all).map(({ price }) => price));
}

// Which days

const ORDERED =
  /\b(?:order date|date (?:of order|ordered)|(?:order )?(?:was )?placed|(?:you )?(?:ordered|purchased)|purchase date)\b/gi;
const EXPECTED =
  /\b(?:(?:estimated |expected |scheduled |guaranteed |new )*(?:delivery|arrival)|arriv(?:es|ing|e)|(?:will|to|should|can) be delivered|delivered (?=by|between)|expected|get it|eta|booked(?: in)?|appointment|scheduled|due)\b/gi;
/** A day in the same breath as any of these is a day for something else. */
const OTHER_DAY =
  /\b(?:free|payments?|paid|pay|refund|returns?|returned|cancel\w*|previous(?:ly)?|original(?:ly)?|was|were|offers?|sale|ends?|next|subscription|address|again|renews?|invoice|if|not)\b/i;
/** What can stand between those words and the day. */
const BEFORE_DAY =
  /^(?:[\s:,|@–-]|\b(?:is|are|on|by|in|date|day|time|window|estimate|between|from|before|for|will|be|to|now|with|you|your|home|arrive|expected|estimated|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?)\b\.?)*$/i;
/** "12 March Street" is a place. */
const PLACE =
  /^\s+(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|court|ct|place|pl|way|close|crescent|terrace|parade)\b/i;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?';
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?';
const WEEKDAY = '(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\\b\\.?,?\\s*)?';
const YEAR = '(?:,?[\\s-]\\s*(20\\d\\d)\\b)?';
/** "8-10am", "10am to 2pm", "9:30": none of it is a day. */
const CLOCK = '\\d{1,2}(?:[:.]\\d\\d)?\\s*(?:[ap]\\.?m\\b\\.?)?';
const TIMES = new RegExp(
  `(?<!${MONTH}\\s*)\\b${CLOCK}\\s*(?:-|–|—|to|and|until)\\s*\\d{1,2}(?:[:.]\\d\\d)?\\s*[ap]\\.?m\\b\\.?` +
    `|\\b\\d{1,2}(?:[:.]\\d\\d)?\\s*[ap]\\.?m\\b\\.?|\\b\\d{1,2}:\\d\\d(?::\\d\\d)?\\b`,
  'gi',
);

interface Reading {
  today: DateOnly;
  /** 3/2 is 2 March, except where it would be 3 February. */
  monthFirst: boolean;
}
const MONTH_FIRST =
  /^(?:America\/(?:New_York|Chicago|Denver|Phoenix|Los_Angeles|Anchorage|Detroit|Boise|Juneau|Indiana\/.*|Kentucky\/.*|North_Dakota\/.*)|Pacific\/Honolulu)$/;

interface Day {
  on: DateOnly;
  /** In numbers alone. */
  unsure?: boolean;
}
type Written = { year?: string; month: string | number; day: string; unsure?: boolean };

/** Every way of writing a day. A range gives its last. */
const DAYS: { pattern: RegExp; read: (found: RegExpExecArray, reading: Reading) => Written }[] = [
  {
    pattern: /(?<![\d-])(\d{4})([-/])(\d\d)\2(\d\d)(?![\d/-])/,
    read: ([, year, , month = '', day = '']) => ({ year, month, day }),
  },
  {
    pattern: new RegExp(
      `(?<![\\d/.:-])(?:\\d{1,2}(?:st|nd|rd|th)?\\s*(?:-|–|—|to|and)\\s*${WEEKDAY})?${DAY}[\\s-]+(?:of\\s+)?${MONTH}${YEAR}`,
      'i',
    ),
    read: ([, day = '', month = '', year]) => ({ year, month: monthOf(month), day }),
  },
  {
    pattern: new RegExp(
      `\\b${MONTH}\\s+${DAY}(?![\\d/:])(?:\\s*(?:-|–|—|to)\\s*${WEEKDAY}(\\d{1,2})(?:st|nd|rd|th)?(?![\\d/:]))?${YEAR}`,
      'i',
    ),
    read: ([, month = '', day = '', last, year]) => ({
      year,
      month: monthOf(month),
      day: last ?? day,
    }),
  },
  {
    pattern: /(?<![\d/.])(\d{1,2})([/.])(\d{1,2})\2(20\d\d|\d\d)(?![\d/]|\.\d)/,
    read: ([, a = '', , b = '', year = ''], { monthFirst }) => {
      const [day, month] = Number(b) > 12 || (monthFirst && Number(a) <= 12) ? [b, a] : [a, b];
      const unsure = Number(day) <= 12 && day !== month;
      return { year: year.length === 2 ? `20${year}` : year, month, day, unsure };
    },
  },
];

const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/** The first day in the text, what comes before it, and what comes after. */
function dayIn(
  text: string,
  reading: Reading,
): (Day & { before: string; after: string }) | undefined {
  const [first] = DAYS.flatMap(({ pattern, read }) => {
    const found = pattern.exec(text);
    return found ? [{ found, read }] : [];
  }).sort((a, b) => a.found.index - b.found.index);
  if (!first) return undefined;
  const { found, read } = first;
  const after = text.slice(found.index + found[0].length);
  // "It may" rather than May.
  if (/\bmay\b/.test(found[0]) || PLACE.test(after)) return undefined;
  const { year, month, day, unsure } = read(found, reading);
  const now = Number(reading.today.slice(0, 4));
  // Whichever year puts it nearest, if it doesn't say.
  const [on] = (year ? [year] : [now, now - 1, now + 1])
    .map((y) => `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`)
    .filter(isDate)
    .sort((a, b) => Math.abs(daysFrom(reading.today, a)) - Math.abs(daysFrom(reading.today, b)));
  return on ? { on, unsure, before: text.slice(0, found.index), after } : undefined;
}

/** The day that comes straight after such words, if every place that says one agrees. */
function dayAfter(
  lines: string[],
  about: RegExp,
  reading: Reading,
  fits: (day: Day) => boolean,
): DateOnly | undefined {
  const breaths = lines.map((line) =>
    line
      .replace(TIMES, ' @ ')
      .replace(/T@|T(?=\s@)/g, ' ')
      .split(/[!?;()]|\.\s+(?=\p{Lu})/u),
  );
  const all: Day[] = [];
  for (const [at, line] of breaths.entries()) {
    for (const [n, breath] of line.entries()) {
      for (const found of breath.matchAll(about)) {
        const rest = breath.slice(found.index + found[0].length);
        // Pasted from a table, the day is often on a line of its own.
        const more =
          n === line.length - 1 && BEFORE_DAY.test(rest) ? (breaths[at + 1]?.[0] ?? '') : '';
        const day = dayIn(`${rest} ${more}`, reading);
        if (!day || !BEFORE_DAY.test(day.before)) continue;
        const said = breath.slice(0, found.index).split(',').at(-1) + found[0] + day.before;
        if (OTHER_DAY.test(said.replace(/\bwas placed\b/i, ''))) continue;
        // "Wed 4 March – Fri 6 March" is one answer.
        const to = /^\s*(?:-|–|—|to|and|or)\s*/.exec(day.after);
        const last = to && dayIn(day.after.slice(to[0].length), reading);
        const until = last && BEFORE_DAY.test(last.before) && last.on > day.on ? last : day;
        if (fits(until)) all.push(until);
      }
    }
  }
  return agreed(all.map(({ on }) => on));
}
