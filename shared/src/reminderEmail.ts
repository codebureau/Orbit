import type { Item } from './api.ts';
import { type DateOnly, daysFrom } from './dates.ts';
import { sameName } from './names.ts';
import {
  agreed,
  amountIn,
  dayAfter,
  emails,
  howGone,
  type Known,
  LONGEST_UNSURE_DAYS,
  LONGEST_WAIT_DAYS,
  readingOf,
  total,
  whatFor,
  whoFrom,
  withoutAdverts,
  withoutDays,
} from './orderEmail.ts';

// Reads an email that says something is due, such as a renewal. As with an order email it only suggests, and
// leaves out whatever it can't tell.

export interface ReminderEmail {
  dueOn: DateOnly;
  /** In hundredths. */
  price?: number;
  supplier?: string;
  /** The services it seems to be about. */
  found: string[];
}

type Service = Pick<Item, 'id' | 'name'> & Partial<Pick<Item, 'low' | 'past'>>;

/** What a day it is due comes straight after. */
const DUE =
  /\b(?:(?:payment |balance |amount |now )?due(?: date| for (?:payment|renewal))?|(?:pay|paid|payable|renew(?:ed)?|payment)(?: (?:it|this|your \w+(?: \w+)?|in full|now|online|of \p{Sc}?[\d.,]+|\p{Sc}[\d.,]+))?(?= (?:by|before|no later than)\b)|(?:renewal|expiry|expiration)(?: date)?|(?:will |is due to )?(?:automatically |auto-?)?(?:renews?|expires?)|expiring)(?![\p{L}\p{N}])/giu;
/** In the same breath, it is a day for something else. */
const NOT_DUE =
  /\b(?:refund\w*|returns?|cancel\w*|previous(?:ly)?|original(?:ly)?|was|were|offers?|sale|discount|voucher|coupon|code|quote|last|no|unable|failed|if|not|card|link|password|trial)\b|\bfrom\W*$/i;
/** What the whole of it costs, in the words of a renewal. */
const COSTS =
  /^(?:your )?(?:(?:new|annual|yearly|renewal|registration|total|plan|subscription) )*(?:premium|price|fee|cost|balance due|payment due|amount to pay)(?![\p{L}\p{N}-])/iu;
/** About what it would cost to be late, or to save. */
const NOT_COST = /\b(?:late|penalt\w*|avoid|save|off|discount|extra|excess|up to|was|last)\b/i;
/** An order can say when it is due too, and so can a booking. */
const AN_ORDER =
  /\b(?:your (?:\w+ )?(?:order|parcel|package|delivery|booking|appointment)\b(?! (?:paper|book))|order (?:number|no\b|date|confirm\w*|#)|(?:estimated|expected) (?:delivery|arrival))/i;

/** Nothing unless it says which day something is due. */
export function readReminderEmail(
  text: string,
  known: Omit<Known, 'items'> & { services: Service[] },
): ReminderEmail | undefined {
  for (const one of emails(text)) {
    const read = readOne(withoutAdverts(one), known);
    if (read) return read;
  }
  return undefined;
}

function readOne(
  lines: string[],
  known: Omit<Known, 'items'> & { services: Service[] },
): ReminderEmail | undefined {
  if (howGone(lines) || lines.some((line) => AN_ORDER.test(line))) return undefined;
  const { services, suppliers, today } = known;
  const dueOn = dayAfter(
    lines,
    DUE,
    readingOf(known),
    ({ on, unsure }) => {
      const wait = daysFrom(today, on);
      return wait >= 0 && wait <= (unsure ? LONGEST_UNSURE_DAYS : LONGEST_WAIT_DAYS);
    },
    NOT_DUE,
  );
  if (!dueOn) return undefined;
  const supplier = whoFrom(lines, suppliers);
  const price = costs(lines);
  const named = whatFor(lines, services).map(({ itemId }) => itemId);
  return {
    dueOn,
    ...(price !== undefined && { price }),
    ...(supplier && { supplier }),
    found: named.length > 0 ? named : withThem(services, supplier),
  };
}

function costs(lines: string[]): number | undefined {
  const labelled = total(lines.map(withoutDays), COSTS);
  if (labelled !== undefined) return labelled;
  // "Please pay $220.50 by 14 March", where nothing else says what it all comes to.
  const said = lines
    .filter((line) => line.search(DUE) >= 0 && !NOT_COST.test(line))
    .flatMap((line) => amountIn(withoutDays(line))?.price ?? []);
  return agreed(said);
}

/** Who it is from says what it is for, if only one thing is with them. */
function withThem(services: Service[], supplier?: string): string[] {
  if (!supplier) return [];
  const theirs = services.filter(({ low, past = [] }) => {
    const with_ = low?.says?.supplier ?? past.find((one) => one.supplier)?.supplier;
    return with_ && sameName(with_, supplier);
  });
  return theirs.length === 1 ? theirs.map(({ id }) => id) : [];
}
