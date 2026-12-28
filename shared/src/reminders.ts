import type { Item } from './api.ts';
import { type DateOnly, daysFrom } from './dates.ts';
import { onItsWay } from './onItsWay.ts';
import { type Advice, inShort, sentence } from './runningLow.ts';
import { attention } from './supply.ts';

export type ReminderKind = 'summary' | 'nudge';

/** Minutes after midnight in the Household. The same for everyone until times can be chosen. */
const SEND_AT: Record<ReminderKind, number> = { summary: 8 * 60, nudge: 18 * 60 };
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
}

interface Line {
  item: Item;
  name: string;
  advice: Pick<Advice, 'headline' | 'detail'>;
  day: DateOnly;
}

/** Reminders that may be sent now, and for how many more minutes. */
export function dueNow(timeZone: string, now: Date): { kind: ReminderKind; minutesLeft: number }[] {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const minutes = part('hour') * 60 + part('minute');
  return (['summary', 'nudge'] as const)
    .map((kind) => ({ kind, minutesLeft: SEND_AT[kind] + WINDOW_MINUTES - minutes }))
    .filter(({ minutesLeft }) => minutesLeft > 0 && minutesLeft <= WINDOW_MINUTES);
}

/**
 * The Daily summary: everything to act on within the week, or nothing. Once the day to act has gone
 * it is left out, because overdue Items show only in the app. One the Person asked to have again also
 * mentions what became overdue at midnight. Something On its way needs nothing, unless this is the one
 * summary that asks whether it has arrived: `asking` has the ids of those orders.
 */
export function summary(
  items: Item[],
  today: DateOnly,
  askedFor = false,
  asking: ReadonlySet<string> = new Set(),
): Message | undefined {
  const earliest = askedFor ? -1 : 0;
  const lines = items
    .flatMap((item): Line[] => {
      if (item.order) {
        const waiting = onItsWay({ ...item, order: item.order }, today);
        const ask = asking.has(item.order.id) && waiting.late;
        return ask
          ? [{ item, name: item.name, advice: waiting, day: waiting.expectedOn ?? today }]
          : [];
      }
      const advice = attention(item, today);
      if (!advice) return [];
      const day = advice.actBy ?? advice.neededBy;
      if (!advice.soon || daysFrom(today, day) < earliest) return [];
      return [{ item, name: item.name, advice, day }];
    })
    .sort((a, b) => a.day.localeCompare(b.day));
  const [first] = lines;
  if (!first) return undefined;
  if (lines.length === 1) {
    const { item, name, advice } = first;
    return { title: `${name}: ${advice.headline}`, body: advice.detail, ...canOrder(item) };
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
  if (askedFor && left < 0) {
    return { title: `${item.name}: ${advice.headline}`, body: advice.detail, ...canOrder(item) };
  }
  if (left !== 0) return undefined;
  return {
    title: `Last day for ${item.name}`,
    body: `${sentence(advice.headline)}. ${advice.detail}`,
    ...canOrder(item),
  };
}

/** Not for something bought locally, or already On its way. */
const canOrder = (item: Item) =>
  item.order || item.leadDays === 0
    ? {}
    : { canOrder: { itemId: item.id, label: item.kind === 'service' ? 'Booked' : 'Ordered' } };
