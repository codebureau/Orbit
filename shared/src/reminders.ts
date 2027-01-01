import type { Everything, Item } from './api.ts';
import { assignedTo, isShared, someoneElse } from './assigned.ts';
import { addDays, type Clock, clockIn, type DateOnly, daysFrom, instantOf } from './dates.ts';
import { onItsWay } from './onItsWay.ts';
import {
  adviseRoutine,
  isOver,
  minutesOf,
  type Occurrence,
  occurrences,
  type Remind,
  type Routine,
  SUMMARY_AT,
  timeName,
} from './routines.ts';
import { type Advice, inShort, sentence } from './runningLow.ts';
import { attention, isOneOff, soonDays } from './supply.ts';

/**
 * `routine`: at a Routine's own time, which someone chose. `late`: at the time chosen for telling everyone
 * that one still isn't done. `given` and `dealt`: what others did (shared/src/others.ts).
 */
export type ReminderKind = 'summary' | 'nudge' | 'routine' | 'late' | 'given' | 'dealt';
type Daily = 'summary' | 'nudge';

/** Minutes after midnight in the Household. The same for everyone until times can be chosen. */
const SEND_AT: Record<Daily, number> = { summary: SUMMARY_AT, nudge: 18 * 60 };
/** If the server was off at the time, a reminder is still worth sending for this long. */
const WINDOW_MINUTES = 4 * 60;
export const LATER_HOURS = 2;
/** A phone shows only a few lines, and push services refuse a message over about 4,000 bytes. */
const MOST_LINES = 5;

export interface Message {
  title: string;
  body: string;
  /** The one Item it is about, if Ordered would deal with it, and what that button says. */
  canOrder?: { itemId: string; label: string };
  /** The one Routine it is about, and the day that Done would be for. */
  canDo?: { routineId: string; on: DateOnly };
  /** The one-off it is about, if doing it is all there is to do. */
  canFinish?: { itemId: string; on: DateOnly };
}

interface Line {
  name: string;
  /** What can be tapped, if this is the only one. */
  button: Pick<Message, 'canOrder' | 'canDo' | 'canFinish'>;
  advice: Pick<Advice, 'headline' | 'detail'>;
  day: DateOnly;
}

/** Reminders that may be sent now, and for how many more minutes. */
export function dueNow(timeZone: string, now: Date): { kind: Daily; minutesLeft: number }[] {
  const { minutes } = clockIn(timeZone, now);
  return (['summary', 'nudge'] as const)
    .map((kind) => ({ kind, minutesLeft: SEND_AT[kind] + WINDOW_MINUTES - minutes }))
    .filter(({ minutesLeft }) => minutesLeft > 0 && minutesLeft <= WINDOW_MINUTES);
}

/** Every day from here on. Before that, only now and then. */
const DAILY_DAYS = 7;
const NOW_AND_THEN_DAYS = 14;

/**
 * Whether today's summary mentions something with this many days left to act, which is brought up `ahead`
 * of that: when it first is, every two weeks after, then every day of the last week. More notice is for
 * having time, not for hearing about it every morning.
 */
export const mentioned = (left: number, ahead: number): boolean =>
  left < DAILY_DAYS || (ahead - 1 - left) % NOW_AND_THEN_DAYS === 0;

/**
 * The Daily summary: what was brought up by now and is mentioned today, or nothing. Once the day to act has gone
 * it is left out, because overdue Items show only in the app. One the Person asked to have again also
 * mentions what became overdue at midnight. Something On its way needs nothing, unless this is the one
 * summary that asks whether it has arrived: `asking` has the ids of those orders. `doing` is from
 * `routinesInSummary`, and `used` is what those may use, even if it is for someone else to get.
 */
export function summary(
  items: Item[],
  today: DateOnly,
  askedFor = false,
  asking: ReadonlySet<string> = new Set(),
  doing: { routine: Routine; occurrence: Occurrence }[] = [],
  used = items,
): Message | undefined {
  const earliest = askedFor ? -1 : 0;
  const routines = doing.map(
    ({ routine, occurrence }): Line => ({
      name: routine.name,
      button: { canDo: { routineId: routine.id, on: occurrence.on } },
      advice: adviseRoutine(routine, occurrence, today, used),
      day: occurrence.on,
    }),
  );
  const lines = items
    .flatMap((item): Line[] => {
      const button = canOrder(item, today);
      if (item.order) {
        const waiting = onItsWay({ ...item, order: item.order }, today);
        const ask = asking.has(item.order.id) && waiting.late;
        return ask
          ? [{ button, name: item.name, advice: waiting, day: waiting.expectedOn ?? today }]
          : [];
      }
      const advice = attention(item, today);
      if (!advice) return [];
      const act = advice.actBy ?? advice.neededBy;
      // The day it was held up until is when it can first be acted on, though it should have been sooner.
      const until = !isOneOff(item) && item.heldUp?.until;
      const back = until && until <= today && until > act;
      const day = back ? until : act;
      // It is still wanted, and not everyone may know yet. After a week they do.
      const gone = !back && item.ranOut && !item.low?.neededOn ? item.ranOut : undefined;
      const lately = gone && daysFrom(gone.on, today) < DAILY_DAYS;
      const left = lately ? 0 : daysFrom(today, day);
      if (!advice.soon || left < earliest) return [];
      // Asked for again, it is wanted whatever the day.
      if (!askedFor && until !== today && !mentioned(left, soonDays(item))) return [];
      return [{ button, name: item.name, advice, day }];
    })
    .concat(routines)
    .sort((a, b) => a.day.localeCompare(b.day));
  const [first] = lines;
  if (!first) return undefined;
  if (lines.length === 1) {
    const { button, name, advice } = first;
    return { title: `${name}: ${advice.headline}`, body: advice.detail, ...button };
  }
  return {
    title: `${lines.length} things need you`,
    body: [
      ...lines.slice(0, MOST_LINES).map(({ name, advice }) => `${name}: ${inShort(advice)}`),
      ...(lines.length > MOST_LINES ? [`And ${lines.length - MOST_LINES} more`] : []),
    ].join('\n'),
  };
}

/**
 * The Last-day nudge for one Item, if today is its Act by date and it hasn't been dealt with. One the
 * Person asked to have again arrives even if that day has since ended.
 */
export function nudge(item: Item, today: DateOnly, askedFor = false): Message | undefined {
  const advice = attention(item, today);
  if (!advice?.actBy) return undefined;
  const left = daysFrom(today, advice.actBy);
  // The summary that morning says so.
  if (item.heldUp?.until === today && left < 0) return undefined;
  // Nobody needs telling it is the last day once it has run out, unless they asked to be.
  if (askedFor && (left < 0 || item.ranOut)) {
    return {
      title: `${item.name}: ${advice.headline}`,
      body: advice.detail,
      ...canOrder(item, today),
    };
  }
  if (left !== 0 || item.ranOut) return undefined;
  return {
    title: `Last day for ${item.name}`,
    body: `${sentence(advice.headline)}. ${advice.detail}`.trim(),
    ...canOrder(item, today),
  };
}

/** Someone to be reminded, and whether they want to know about what others are doing. */
export interface Reminded {
  id: string;
  hearsOthers: boolean;
}

/** Whether they get its Last-day nudge: not if it is someone else's and that is turned off. */
export const hearsOf = (person: Reminded, item: Item, all: Everything): boolean =>
  !someoneElse(item, all, person.id) || (person.hearsOthers && item.othersToo !== 'no');

/**
 * The Last-day nudge as one Person gets it. Everyone hears of one that is Assigned too, as it may have
 * been forgotten, unless it or they have that turned off.
 */
export function nudgeFor(
  person: Reminded,
  item: Item,
  all: Everything,
  today: DateOnly,
  askedFor = false,
): Message | undefined {
  if (!hearsOf(person, item, all)) return undefined;
  const other = someoneElse(item, all, person.id);
  const message = nudge(item, today, askedFor);
  if (!message || !other) return message;
  return { ...message, body: `${message.body} ${other.name} was doing this.` };
}

/** The Routines without a time of their own that today's summary brings up. One not done isn't repeated. */
export function routinesInSummary(routines: Routine[], clock: Clock, askedFor = false) {
  return routines.flatMap((routine) => {
    if (routine.remind?.at) return [];
    const to = addDays(clock.today, routine.remind?.daysBefore ?? 0);
    const occurrence = occurrences(routine, askedFor ? addDays(to, -1) : to, to)
      .filter(({ on }) => !routine.done.includes(on) && !isOver(routine, on, clock))
      .at(-1);
    return occurrence ? [{ routine, occurrence }] : [];
  });
}

/** The moment it stops mattering, if it does. */
export function cutOffAt({ cutOff }: Routine, on: DateOnly, timeZone: string): Date | undefined {
  if (!cutOff || cutOff === 'never') return undefined;
  return instantOf(timeZone, on, minutesOf(cutOff));
}

/**
 * The days whose reminder, at the Routine's own time, may be sent now, done or not. One the server
 * couldn't send on time is worth sending until the Cut-off, or for a few hours if there is none.
 */
export function ownReminders(
  routine: Routine,
  timeZone: string,
  now: Date,
  remind = routine.remind,
): { on: DateOnly; due: Date; expires: Date }[] {
  const { at = null, daysBefore = 0 } = remind ?? {};
  if (at === null) return [];
  const { today } = clockIn(timeZone, now);
  return occurrences(routine, addDays(today, -1), addDays(today, daysBefore))
    .map(({ on }) => {
      const due = instantOf(timeZone, addDays(on, -daysBefore), minutesOf(at));
      const later = new Date(due.getTime() + WINDOW_MINUTES * 60_000);
      return { on, due, expires: cutOffAt(routine, on, timeZone) ?? later };
    })
    .filter(({ due, expires }) => due <= now && now < expires);
}

/** The reminder at a Routine's own time, unless that day has been dealt with or no longer matters. */
export function routineReminder(
  routine: Routine,
  on: DateOnly,
  clock: Clock,
  items: Item[] = [],
): Message | undefined {
  const [occurrence] = occurrences(routine, on, on);
  if (!occurrence || noLongerNeeded(routine, on, clock)) return undefined;
  const { headline, detail } = adviseRoutine(routine, occurrence, clock.today, items);
  return {
    title: `${routine.name}: ${headline}`,
    body: detail,
    canDo: { routineId: routine.id, on },
  };
}

/** Minutes from the start of the day it is for. */
const minutesFrom = ({ daysBefore, at }: Remind) =>
  (at ? minutesOf(at) : SUMMARY_AT) - daysBefore * 24 * 60;

/** Why everyone couldn't be told then: it is before the first reminder, or after it stops mattering. */
export function untimely(
  { remind, cutOff }: Pick<Routine, 'remind' | 'cutOff'>,
  tell: Remind,
): 'early' | 'late' | undefined {
  if (minutesFrom(tell) <= minutesFrom(remind ?? { daysBefore: 0, at: null })) return 'early';
  const over = cutOff && cutOff !== 'never' && minutesFrom(tell) >= minutesOf(cutOff);
  return over ? 'late' : undefined;
}

/** The same as `ownReminders`, for telling everyone that it still isn't done. */
export function lateReminders(routine: Routine, timeZone: string, now: Date) {
  if (!routine.tellAll || untimely(routine, routine.tellAll)) return [];
  const { at = null, daysBefore = 0 } = routine.remind ?? {};
  const minutes = at ? minutesOf(at) : SUMMARY_AT;
  // On the night the clocks go forward, a time that is skipped can come after a later one.
  return ownReminders(routine, timeZone, now, routine.tellAll).filter(
    ({ on, due }) => due > instantOf(timeZone, addDays(on, -daysBefore), minutes),
  );
}

/** What one Person is told then. Whoever it is Assigned to is always reminded again. */
export function lateReminder(
  person: Reminded,
  routine: Routine,
  on: DateOnly,
  clock: Clock,
  all: Everything,
): Message | undefined {
  const message = routineReminder(routine, on, clock, all.items);
  const [occurrence] = occurrences(routine, on, on);
  // Whoever is left on their own has had the ordinary one.
  if (!isShared(all)) return undefined;
  if (!message || !occurrence || !assignedTo(routine, all, on)) return undefined;
  const other = someoneElse(routine, all, person.id, on);
  if (other && !person.hearsOthers) return undefined;
  const { headline } = adviseRoutine(routine, occurrence, clock.today);
  return {
    ...message,
    title: `${routine.name}: not marked as done yet`,
    body: [other && `${other.name} was doing this.`, `${sentence(headline)}.`, message.body]
      .filter(Boolean)
      .join(' '),
  };
}

/**
 * What quietly takes the place of a Routine's reminder once there is nothing more to do (ADR-0007). `by` is
 * who did it, if that was someone else.
 */
export function noLongerNeeded(
  routine: Routine,
  on: DateOnly,
  clock: Clock,
  by?: string,
): Message | undefined {
  if (routine.done.includes(on)) {
    return { title: `${routine.name}: done${by ? ` by ${by}` : ''}`, body: '' };
  }
  if (isOver(routine, on, clock)) {
    return {
      title: `${routine.name}: about ${timeName(routine.cutOff ?? '')} has passed`,
      body: 'Orbit has stopped reminding you about this one.',
    };
  }
  return occurrences(routine, on, on).length > 0 ? undefined : notDue(routine.name);
}

/** For one that has been removed, or moved to another day. */
export const notDue = (name: string): Message => ({
  title: name ? `${name}: no longer due` : 'No longer due',
  body: '',
});

/** For whoever was reminded before someone else took it on. */
export const takenOn = (name: string, by: string): Message => ({
  title: `${name}: ${by} is doing this`,
  body: '',
});

/** Not for something bought locally or that needs no booking, or already On its way. */
function canOrder(item: Item, today: DateOnly): Pick<Message, 'canOrder' | 'canFinish'> {
  if (item.order) return {};
  if (isOneOff(item) && !item.leadDays) return { canFinish: { itemId: item.id, on: today } };
  const service = item.kind === 'service';
  if (item.leadDays === 0 || (service && !item.leadDays)) return {};
  return { canOrder: { itemId: item.id, label: service ? 'Booked' : 'Ordered' } };
}
