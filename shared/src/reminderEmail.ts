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
  senderOf,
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

/** What a day it is due comes straight after, once any amounts are taken out. */
const DUE =
  /\b(?:(?:payment |balance |amount |now )?(?:due|payable|owing)(?: date| for (?:payment|renewal)| to end)?|(?:pay|renew(?:ed)?|payment|(?:payment must|to) be (?:received|paid|made))(?: (?:it|this|your \w+(?: \w+)?|in full|now|online|of))?(?= (?:by|before|no later than)\b)|(?:renewal|expiry|expiration)(?: date)?|(?:will )?(?:automatically |auto-?)?(?:renews?|expires?)(?: automatically)?|expiring|(?:policy|cover|membership) ends)(?![\p{L}\p{N}])/giu;
/**
 * What is paid for or renewed. A day counts only when it is said of one of these: an advert, a parcel and a
 * visit can all be due or expire, in more words than could ever be listed.
 */
const OWED =
  /\b(?:bills?|invoices?|payments?|pay|payable|paid|instalments?|premiums?|rates|fees?|balance|amount|rent|levy|tuition|policy|insurance|cover|rego|registration|licen[cs]e|permit|membership|domain|passport|pass|concession|recharge|treatment|plan|subscription|renewals?|renew|service|servicing|vaccinations?|contract)\b/i;
/** As far down as what an email is about is usually said. */
const OPENING = 3;
/** "It ", or the mark before a line in a list. */
const LEAD_IN = 3;
/** In the same breath, it is a day for something else. */
const NOT_DUE =
  /\b(?:refund\w*|returns?|cancel\w*|previous(?:ly)?|original(?:ly)?|was|were|quote|last|no(?! later than)|unable|failed|if|not|link|password|paid)\b|\bfrom\W*$/i;
/** Something to use up or take advantage of, rather than to deal with. Often a line before the day is. */
const PERK =
  /\b(?:offers?|sale|deals?|discounts?|vouchers?|coupons?|codes?|gift|rewards?|points|promo\w*|trial|switch|free|bonus|complimentary|cashback|competition|stamps|loyalty|half price|early ?bird|save|off|credit of|(?:store|account) credit|(?:credit |debit |gift )?card (?:ending|number))\b|%/i;
/** Nothing is left to do, or the day it gives is no longer so. */
const SETTLED =
  /\b(?:has been|was|all|already|now|been) (?:paid|extended|waived|settled|moved|changed)\b|\bpaid (?:in full|up)\b|\bstatus:? paid\b|\bi(?:(?:’|')ve)? paid\b|\bis (?:now )?overdue\b|\bnothing (?:is |to )?(?:due|pay|owing)\b|\b(?:won(?:’|')t|will not|does not|doesn(?:’|')t) (?:\w+ )?renew\b|\bin credit\b|\bpayment (?:was |has been )?(?:successful|confirmed|complete|confirmation)\b|\bdirect debit successful\b|\bwent through\b|\bgot your payment\b|\breceipt\b|\bthank(?:s| you) for (?:your payment|paying)\b/i;
const NOTHING_LEFT = /\bbalance\b[^\d]*\b0(?:\.00)?$/i;
/** The same, unless it is what was paid of the bill before, which the next one often says. */
const RECEIVED = /\bpayments? received\b|\breceived \p{Sc}[\d.,]+|\p{Sc}[\d.,]+ received\b/iu;
const BEFORE_THIS = /\b(?:previous|opening|last) (?:balance|bill|amount|account)\b/i;
/** An order can say when it is due too, and so can a booking, a parcel or a visit. */
const AN_ORDER =
  /\b(?<!\b(?:in|money|standing|postal) )(?:back)?orders?\b|\b(?:parcels?|packages?|shipments?|shipped|dispatched|deliver(?:y|ies|ed|ing)|arriv(?:e|es|ing|al)|booked|bookings?|appointments?|check-?in|on (?:its|their) way|see you|reservations?|your stay|nights|deposit|collection|sign-?in)\b|\bshopping with\b/i;

/** Nothing unless it says which day something is due. */
export function readReminderEmail(
  text: string,
  known: Omit<Known, 'items'> & { services: Service[] },
): ReminderEmail | undefined {
  // Said above a bill that was passed on, it goes for the bill too.
  const all = emails(text);
  const every = all.flat();
  if (every.some((line) => SETTLED.test(line))) return undefined;
  const received = every.some((line) => RECEIVED.test(line) || NOTHING_LEFT.test(line));
  if (received && !every.some((line) => BEFORE_THIS.test(line))) return undefined;
  for (const one of all) {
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
  const dueOn = dayDue(lines, known);
  if (!dueOn || daysFrom(today, dueOn) < 0) return undefined;
  const price = costs(lines);
  // Nothing to pay, so nothing is due.
  if (price === 0) return undefined;
  const about = lines.filter((line) => !ELSEWHERE.test(line));
  const sender = senderOf(about);
  // As it is known here, but one with a longer name is someone else.
  const supplier = sender
    ? (suppliers.find((name) => sameName(name, sender)) ?? sender)
    : whoFrom(about, suppliers);
  // What comes after it says what is due is often about what else they do.
  const first = about.findIndex((line) => line.search(DUE) >= 0);
  const named = whatFor(about.slice(0, first + 1), services).map(({ itemId }) => itemId);
  return {
    dueOn,
    ...(price !== undefined && { price }),
    ...(supplier && { supplier }),
    found: named.length > 0 ? named : withThem(services, supplier),
  };
}

/** Where it can be paid, what else they do, and "From: 9am" or "From: 20 March". */
const ELSEWHERE =
  /\b(?:in person|at any|pay (?:at|with|by phone)|did you know|we also|also (?:do|offer|cover)|why not|interested in)\b|^from:\s*(?=\S)[^\p{L}"]|^from:\s*(?:mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b[\s,]*\d/iu;

function dayDue(every: string[], known: Pick<Known, 'today' | 'timeZone'>): DateOnly | undefined {
  const { today } = known;
  const opening = every.slice(0, OPENING).some((line) => OWED.test(line));
  const lines = every.map((line, at) => {
    const words = withoutAmounts(line);
    const from = words.search(DUE);
    if (from < 0) return words;
    const perk = [line, every[at - 1] ?? ''].some((one) => PERK.test(one));
    // "Due: 14 March" on a line of its own is about what the email is, or the amount above it. "Expires" can
    // be of anything.
    const bill = opening || OWED.test(every[at - 1] ?? '');
    const label = from <= LEAD_IN && bill && !/^\W*expir(?:es?|ing)\b/i.test(words);
    const said = words
      .split(/(?<=[.!?])\s+/)
      .filter((one) => one.search(DUE) >= 0)
      .every((one) => OWED.test(/^it\b/i.test(one) ? words : one) || /^due date\b/i.test(one));
    return (said || label) && !perk ? words : '';
  });
  // Pasted from a table, which day goes with which heading can't be told.
  const days = lines.map((line) => {
    const rest = withoutDays(line, '\uFFFC');
    return /\p{L}/u.test(rest) ? 0 : rest.split('\uFFFC').length - 1;
  });
  const inTable = lines.some((line, at) => {
    const next = days[at + 1] ?? 0;
    // "2 March Statement date": each has its heading after it.
    const led = /^\uFFFC\W*\p{L}/u.test(withoutDays(lines[at + 1] ?? '', '\uFFFC').trim());
    if (led && line.search(DUE) >= 0 && line === withoutDays(line)) return true;
    if (next === 0 || line.search(DUE) < 0) return false;
    return next > 1 || (days[at + 2] ?? 0) > 0 || /\bdate\b.*\bdate\b/i.test(line);
  });
  if (inTable) return undefined;
  return dayAfter(
    lines,
    DUE,
    readingOf(known),
    ({ on, unsure }) => {
      const wait = daysFrom(today, on);
      return wait >= 0 && wait <= (unsure ? LONGEST_UNSURE_DAYS : LONGEST_WAIT_DAYS);
    },
    NOT_DUE,
  );
}

/** All that is to be paid, and nothing else it could mean. */
const TO_PAY =
  /^(?:(?:your |the )?(?:(?:total|new|full|final) )*(?:amount|balance|total|payment|instalment)(?: now)? (?:due|payable|owing|to pay)(?: now)?|total due|instalment amount|(?:what )?you (?:need to |have to |must )?pay|(?:this year(?:’|')s|your new|your renewal|renewal|your annual|annual|your) (?:annual )?(?:premium|price|fee|cost)|please pay|pay)(?![\p{L}\p{N}-])/iu;
/** What is insured, owed back, only a part, or only if. */
const NOT_COST =
  /\b(?:late|penalt\w*|avoid|save|off|discount|extra|excess|up to|was|last|previous|paid|cr|credit|cover|insured|per|each|excluding|ex|excl|before gst|without|deposit|part|or|from|if|month(?:ly)?|week(?:ly)?|more|less|up|down|average|received)\b|[-–−]\s?\p{Sc}/iu;

/** The only amount there is counts too, where it is plainly the price, or said with the day. */
const PRICE =
  /^(?:(?:total|price|plan price|cost|fee)\s*(?::|(?:AUD|NZD|USD|GBP|EUR)?\s?\p{Sc}?\d)|(?:the|your) (?:\w+ )?(?:fee|price|cost|premium) is\b)/iu;

/**
 * Only where it plainly says what there is to pay, and everywhere that does agrees. A renewal often has last
 * year's, each part, and what it would be by the month.
 */
function costs(lines: string[]): number | undefined {
  // Whether that is one of them or all of them can't be told.
  if (
    lines.some((line) => /\b\d+ (?:\w+ )?(?:instalments|payments)\b|\bpayment plan\b/i.test(line))
  ) {
    return undefined;
  }
  const sentences = lines.map((line) => line.split(/(?<=[.!?])\s+/));
  const fits = (words: string) => !NOT_COST.test(withoutDays(words)) && !PERK.test(words);
  const plain = sentences.flatMap((those, at) =>
    those.flatMap((words, n) => {
      if (!TO_PAY.test(words)) return [];
      const here = amountsIn(words);
      // Pasted from a table, it is often on a line of its own. If there are several, whose each is can't be told.
      const [more = '', after = ''] = n === those.length - 1 ? lines.slice(at + 1, at + 3) : [];
      const below = here.length > 0 || /\p{L}/u.test(more) ? [] : amountsIn(more);
      if (here.length + below.length === 0) return [];
      const alone = below.length === 0 || /\p{L}/u.test(after) || amountsIn(after).length === 0;
      const [sum, ...others] = [...here, ...below];
      return [others.length === 0 && alone && fits(words) ? sum : undefined];
    }),
  );
  if (plain.length > 0) return agreed(plain);
  const all = sentences.flat().flatMap((words) => amountsIn(words).map((sum) => ({ words, sum })));
  const sure = all.every(
    ({ words }) => (PRICE.test(words) || withoutAmounts(words).search(DUE) >= 0) && fits(words),
  );
  return sure ? agreed(all.map(({ sum }) => sum)) : undefined;
}

/** Every amount in the text. */
function amountsIn(text: string): number[] {
  const all: number[] = [];
  let rest = withoutDays(text);
  for (let found = amountIn(rest); found; found = amountIn(rest)) {
    all.push(found.price);
    rest = found.after;
  }
  return all;
}

/** So that "pay $30.00 by 14 March" says it as "pay by 14 March" does. */
const withoutAmounts = (line: string) =>
  line.replace(/\p{Sc}\s?\d[\d,]*(?:\.\d\d)?/gu, ' ').replace(/\s+/g, ' ');

/** Who it is from says what it is for, if only one thing is with them. */
function withThem(services: Service[], supplier?: string): string[] {
  if (!supplier) return [];
  const theirs = services.filter(({ low, past = [] }) => {
    const with_ = low?.says?.supplier ?? past.find((one) => one.supplier)?.supplier;
    return with_ && sameName(with_, supplier);
  });
  return theirs.length === 1 ? theirs.map(({ id }) => id) : [];
}
