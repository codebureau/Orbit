import type { Item } from './api.ts';
import { type Portion, portionNames } from './counting.ts';
import { addDays, type Clock, type DateOnly, dayName, daysFrom } from './dates.ts';
import { duration, sentence } from './runningLow.ts';

/** Without a Cut-off, it stays this many days after its own, or until the next one comes up. */
const STAYS_DAYS = 3;
/** The Daily summary, in minutes after midnight. */
export const SUMMARY_AT = 8 * 60;
/** Far enough ahead to find the next of anything. */
/** Further than this isn't the same occurrence. */
export const FURTHEST_MOVE_DAYS = 60;
export const LONGEST_GAP_DAYS = 800;

export type Unit = 'day' | 'week' | 'month';
export const LONGEST_EVERY: Record<Unit, number> = { day: 60, week: 52, month: 24 };

/** Something that comes round at its own frequency: the whole Routine, or one part of a Rotation. */
export interface Part {
  id: string;
  /** Null if the Routine is always the same thing. */
  name: string | null;
  every: number;
  unit: Unit;
  startsOn: DateOnly;
  /** The first day it no longer applies, because the pattern was changed. */
  until: DateOnly | null;
}

export interface Routine {
  id: string;
  name: string;
  parts: Part[];
  /** `at` null is in the Daily summary. Null until someone says, which is that day's summary. */
  remind: Remind | null;
  /** When it stops mattering, on the day itself: a time such as "10:00", or "never". */
  cutOff: string | null;
  /** The days it was for, not when it was done. Only recent ones. */
  done: DateOnly[];
  /** What it uses each time. Missing if this phone last heard from an older Orbit. */
  portions?: Portion[];
  /** Occurrences moved or swapped, just that time. */
  once?: Once[];
  /** Anything else worth knowing, in someone's own words. Missing if there is nothing. */
  note?: string | null;
  /** What it is to do with, as for an Item. */
  topic?: string | null;
  /** One emoji to pick it out by, as for an Item. */
  emoji?: string | null;
  /** The id of the Person it is Assigned to, as for an Item. */
  assigned?: string | null;
  /** The times it is someone else's, or anyone's (''), by the day the pattern says. */
  turns?: { on: DateOnly; assigned: string }[];
  /** When everyone is told, once, if one that is Assigned still isn't done. Missing for never. */
  tellAll?: Remind | null;
  /** As for an Item. */
  justMe?: true;
  others?: true;
  seenBy?: string[];
  sharedWith?: string[];
  /** When it wasn't due, because it had been removed. */
  away?: Away[];
}

/** One nobody has said anything about yet. */
export const newRoutine = (id: string, name: string): Routine => ({
  id,
  name,
  parts: [],
  remind: null,
  cutOff: null,
  done: [],
  portions: [],
  once: [],
});

export interface Away {
  from: DateOnly;
  /** The day it was brought back. Null while it is still removed. */
  until: DateOnly | null;
}

export const isAway = ({ away = [] }: Pick<Routine, 'away'>, day: DateOnly) =>
  away.some(({ from, until }) => day >= from && (!until || day < until));

/** One occurrence that is different from the pattern, which carries on as before. */
export interface Once {
  /** The day it was to be. */
  on: DateOnly;
  /** The day it is instead, which can be the same. */
  to: DateOnly;
  /** The parts due instead, by id. Null for those the pattern says. */
  parts: string[] | null;
}

export interface Remind {
  daysBefore: number;
  at: string | null;
}

/** One time the Routine comes round, with the parts due then. */
export interface Occurrence {
  on: DateOnly;
  parts: Part[];
  /** The day the pattern says, if it has been moved. */
  was?: DateOnly;
  /** Another day whose occurrence was moved to this one, so both are done together. */
  joined?: DateOnly;
}

/** A date with no time, so clocks changing never moves it. The 31st is the last day of a short month. */
function addMonths(date: DateOnly, months: number): DateOnly {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, last)))
    .toISOString()
    .slice(0, 10);
}

/** Counted from the day it started, so doing one late never moves the next. */
function dayOf({ startsOn, every, unit }: Part, turn: number): DateOnly {
  if (unit === 'month') return addMonths(startsOn, every * turn);
  return addDays(startsOn, every * turn * (unit === 'week' ? 7 : 1));
}

function daysOf(part: Part, from: DateOnly, to: DateOnly): DateOnly[] {
  const days: DateOnly[] = [];
  const shortest = part.every * { day: 1, week: 7, month: 31 }[part.unit];
  let turn = Math.max(0, Math.floor(daysFrom(part.startsOn, from) / shortest));
  for (let day = dayOf(part, turn); day <= to; day = dayOf(part, turn)) {
    if (day >= from && (!part.until || day < part.until)) days.push(day);
    turn += 1;
  }
  return days;
}

/** Every time it comes round from one day to another, both included, soonest first. */
export function occurrences(
  { parts, once = [], away }: Pick<Routine, 'parts' | 'once' | 'away'>,
  from: DateOnly,
  to: DateOnly,
): Occurrence[] {
  const usual = byPattern(parts, from, to).filter(({ on }) => !once.some((one) => one.on === on));
  const changed = once
    .filter((one) => one.to >= from && one.to <= to)
    .flatMap((one) =>
      // Nothing, if the pattern has since changed so that it no longer comes round then.
      byPattern(parts, one.on, one.on).map(
        (occurrence): Occurrence => ({
          on: one.to,
          parts: instead(parts, one) ?? occurrence.parts,
          ...(one.to !== one.on && { was: one.on }),
        }),
      ),
    )
    // A day's own first, so what was moved there is what joins it.
    .sort((a, b) => Number('was' in a) - Number('was' in b));
  const all = new Map<DateOnly, Occurrence>();
  for (const next of [...usual, ...changed]) {
    const there = all.get(next.on);
    // Moved to a day that has its own: both are done together.
    all.set(
      next.on,
      there
        ? { ...there, parts: both(there.parts, next.parts), joined: next.was ?? there.was }
        : next,
    );
  }
  // By the day it is really on, so one moved out of the time away still counts.
  return [...all.values()]
    .filter(({ on }) => !isAway({ away }, on))
    .sort((a, b) => a.on.localeCompare(b.on));
}

const both = (some: Part[], others: Part[]) => [
  ...some,
  ...others.filter(({ id }) => !some.some((part) => part.id === id)),
];

function byPattern(parts: Part[], from: DateOnly, to: DateOnly): Occurrence[] {
  const due = new Map<DateOnly, Part[]>();
  for (const part of parts) {
    for (const day of daysOf(part, from, to)) {
      // A changed part can cover days its earlier self did.
      const others = (due.get(day) ?? []).filter(({ id }) => id !== part.id);
      due.set(day, [...others, part]);
    }
  }
  return [...due].map(([on, those]) => ({ on, parts: those }));
}

/** The parts chosen for one time, if there still are any. */
function instead(parts: Part[], { on, parts: chosen }: Once): Part[] | undefined {
  const those = parts.filter(
    ({ id, until }) => chosen?.includes(id) && (until === null || until > on),
  );
  const latest = those.filter(({ id }, at) => !those.slice(at + 1).some((part) => part.id === id));
  return latest.length > 0 ? latest : undefined;
}

/** The next day any of these come round. */
export const nextDay = (parts: Part[], from: DateOnly): DateOnly | undefined =>
  occurrences({ parts }, from, addDays(from, LONGEST_GAP_DAYS))[0]?.on;

/**
 * The one to do now, if there is one: today's, then one brought up early, then one still waiting from
 * before. Once another has come round, an older one is Not confirmed.
 */
export function dueNow(
  routine: Omit<Routine, 'id' | 'name'>,
  clock: Clock,
): Occurrence | undefined {
  const { today } = clock;
  const { remind, cutOff, done } = routine;
  const ahead = addDays(today, remind?.daysBefore ?? 0);
  const from = !cutOff || cutOff === 'never' ? addDays(today, -STAYS_DAYS) : today;
  const all = occurrences(routine, from, ahead);
  const last = all.filter(({ on }) => on <= today).slice(-1);
  const early = all.filter(({ on }) => on > today);
  const waiting = [...last, ...early].filter(
    ({ on }) => !done.includes(on) && !isOver(routine, on, clock),
  );
  return waiting.find(({ on }) => on >= today) ?? waiting[0];
}

/** The next one that isn't for doing yet, and hasn't been done early. */
export function upNext(routine: Routine, clock: Clock): Occurrence | undefined {
  const current = dueNow(routine, clock)?.on;
  const from = clock.today;
  return occurrences(routine, from, addDays(from, LONGEST_GAP_DAYS)).find(
    ({ on }) => on !== current && !routine.done.includes(on) && !isOver(routine, on, clock),
  );
}

/** The day of the one to do now, or else of the next. */
export const turnNow = (routine: Routine, clock: Clock): DateOnly | undefined =>
  (dueNow(routine, clock) ?? upNext(routine, clock))?.on;

/** Whether the Cut-off for that day has passed. */
export function isOver(
  { cutOff }: Pick<Routine, 'cutOff'>,
  on: DateOnly,
  { today, minutes }: Clock,
): boolean {
  if (!cutOff || cutOff === 'never') return false;
  return on < today || (on === today && minutes >= minutesOf(cutOff));
}

export function minutesOf(time: string | null): number {
  const [hours = 0, minutes = 0] = (time ?? '').split(':').map(Number);
  return hours * 60 + minutes;
}

/** "7pm", "7:30am", "midday". */
export function timeName(time: string): string {
  const total = minutesOf(time);
  if (total === 12 * 60) return 'midday';
  const [hours, minutes] = [Math.floor(total / 60), total % 60];
  const past = minutes ? `:${String(minutes).padStart(2, '0')}` : '';
  return `${hours % 12 || 12}${past}${hours < 12 ? 'am' : 'pm'}`;
}

/** "general waste and recycling", or nothing if it is always the same thing. */
export function partNames(parts: Part[]): string {
  const names = parts.flatMap(({ name }) => name ?? []);
  const last = names.pop();
  if (last === undefined) return '';
  return names.length > 0 ? `${names.join(', ')} and ${last}` : last;
}

export interface Doing {
  headline: string;
  detail: string;
}

/** What to tell someone about one that is for doing now. */
export function adviseRoutine(
  routine: Routine,
  { on, parts, was }: Occurrence,
  today: DateOnly,
  items?: Pick<Item, 'id' | 'unit'>[],
): Doing {
  const what = partNames(parts);
  const day = dayName(on, today);
  const headline =
    on < today ? `${what ? `${what}, ` : ''}was due ${day}` : `${what} ${day}`.trim();
  const { cutOff } = routine;
  const moved = was && `Moved from ${dayName(was, today)}, just this time.`;
  const amounts = portionNames(routine, on, items);
  const until =
    cutOff && cutOff !== 'never'
      ? `Until about ${timeName(cutOff)}${on === today ? '' : ` ${day}`}.`
      : '';
  return {
    headline,
    detail: [amounts && `${sentence(amounts)}.`, until, moved].filter(Boolean).join(' '),
  };
}

/** Where it stands, in a few words. */
export function routineStanding(routine: Routine, clock: Clock): string {
  const now = dueNow(routine, clock);
  if (now) return adviseRoutine(routine, now, clock.today).headline;
  const next = upNext(routine, clock);
  if (!next) return 'not set up yet';
  const what = partNames(next.parts);
  return `${what ? `${what} ` : 'due '}${dayName(next.on, clock.today)}`;
}

/** What Orbit will do with what it knows, so the answers can be seen to matter. */
export function routinePlan(routine: Routine, clock: Clock): string {
  const now = dueNow(routine, clock);
  if (now) return `${sentence(adviseRoutine(routine, now, clock.today).headline)}.`;
  const next = upNext(routine, clock);
  if (!next) return 'Say how often it comes round, and Orbit can tell you when it’s time.';
  const what = partNames(next.parts);
  const { daysBefore = 0, at = null } = routine.remind ?? {};
  const told = { today: next.on, minutes: at ? minutesOf(at) : SUMMARY_AT };
  if (daysBefore === 0 && isOver(routine, next.on, told)) {
    return `Next is ${what ? `${what}, ` : ''}${dayName(next.on, clock.today)}. The reminder would come after it stops mattering, so there won’t be one.`;
  }
  const day = addDays(next.on, -daysBefore);
  const when =
    day <= clock.today
      ? 'today'
      : `on ${dayName(day, clock.today)}`.replace('on tomorrow', 'tomorrow');
  return `Next is ${what ? `${what}, ` : ''}${dayName(next.on, clock.today)}. Orbit will bring it up ${when}${at ? ` at ${timeName(at)}` : ''}.`;
}

/** "Every week", "Every two weeks". */
export function everyName({ every, unit }: Pick<Part, 'every' | 'unit'>): string {
  if (every === 1) return `Every ${unit}`;
  if (unit === 'day') return `Every ${every} days`;
  const words = duration(every * (unit === 'week' ? 7 : 30));
  return `Every ${words.endsWith(`${unit}s`) ? words : `${every} ${unit}s`}`;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (value: unknown): value is string =>
  typeof value === 'string' && TIME.test(value);

export function isPattern(every: number, unit: string): unit is Unit {
  const most = LONGEST_EVERY[unit as Unit];
  return Number.isInteger(every) && every >= 1 && most !== undefined && every <= most;
}
