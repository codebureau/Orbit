import type { Everything, Item } from './api.ts';
import { assignedTo, someoneElse } from './assigned.ts';
import type { Clock, DateOnly } from './dates.ts';
import { onItsWay } from './onItsWay.ts';
import type { Message } from './reminders.ts';
import { dueNow, type Routine, upNext } from './routines.ts';
import { attention } from './supply.ts';

// What someone hears of what others did (ADR-0011).

/** Long enough to undo it before anyone is told. */
export const SETTLE_MS = 2 * 60 * 1000;
/** Someone still doing things doesn't hold up what they did first for longer than this. */
export const MOST_WAIT_MS = 10 * 60 * 1000;
/** Older than this, it is no longer news. */
export const NEWS_MS = 4 * 60 * 60 * 1000;
/** More than this would be cut off in a title. */
const MOST_IN_TITLE = 3;
const MOST_LINES = 5;

export type How = 'ordered' | 'booked' | 'got' | 'did';

/**
 * Whether it matters to this Person that someone else deals with this Item: it is Assigned to them, or it
 * shows as needing them. `asked`: they said it was Running low, or were nudged about it though it is
 * someone else's.
 */
export function itemMatters(
  item: Item,
  all: Everything,
  personId: string,
  today: DateOnly,
  asked: ReadonlySet<string>,
): boolean {
  const person = assignedTo(item, all);
  if (person?.id === personId) return true;
  if (item.order) return !person && onItsWay({ ...item, order: item.order }, today).late;
  const advice = attention(item, today);
  if (asked.has(item.id) && (item.low || advice)) return true;
  return !person && (item.low !== null || advice?.soon === true);
}

/** The same for a Routine: the days it is for. `told` has the days everyone was told it wasn't done. */
export function routineMatters(
  routine: Routine,
  all: Everything,
  personId: string,
  clock: Clock,
  told: readonly DateOnly[],
): DateOnly[] {
  const due = dueNow(routine, clock)?.on;
  const theirs = (on: DateOnly) => assignedTo(routine, all, on)?.id === personId;
  const days = new Set(told.filter((on) => on === due));
  if (due && !someoneElse(routine, all, personId, due)) days.add(due);
  // Looking ahead takes longer, and most are nobody's.
  if (routine.assigned || routine.turns?.length || all.items.some(({ assigned }) => assigned)) {
    const next = upNext(routine, clock)?.on;
    if (next && theirs(next)) days.add(next);
  }
  return [...days];
}

/** "Tea", "Tea and Soap", "Tea, Soap and Foil". */
const together = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

const some = (names: string[]) =>
  names.length > MOST_LINES
    ? `${names.slice(0, MOST_LINES).join(', ')} and ${names.length - MOST_LINES} more`
    : together(names);

/** "Sam got Cat litter and Tea, and did Bins." There is nothing to do about it. */
export function dealtWith(by: string, things: { name: string; how: How }[]): Message | undefined {
  if (things.length === 0) return undefined;
  const hows = [...new Set(things.map(({ how }) => how))];
  const did = hows.map((how) => ({
    how,
    names: things.filter((one) => one.how === how).map(({ name }) => name),
  }));
  if (things.length > MOST_IN_TITLE) {
    const lines = did.map(
      ({ how, names }) => `${how[0]?.toUpperCase()}${how.slice(1)} ${some(names)}`,
    );
    return { title: `${by} dealt with ${things.length} things`, body: lines.join('\n') };
  }
  const parts = did.map(({ how, names }) => `${how} ${together(names)}`);
  // Without the comma, "got Tea and Soap and did Bins" reads as one list.
  const comma = parts.length > 1 && things.length > parts.length ? ',' : '';
  const said = [parts.slice(0, -1).join(', '), parts.at(-1)].filter(Boolean).join(`${comma} and `);
  return { title: `${by} ${said}`, body: '' };
}

/** "Sam gave you Window clean." `once`: just this once. */
export function givenTo(
  by: string,
  things: { name: string; once: boolean }[],
): Message | undefined {
  if (things.length === 0) return undefined;
  const names = things.map(({ name }) => name);
  const once = things.filter((one) => one.once).map(({ name }) => name);
  const only =
    once.length === things.length
      ? 'Just this once.'
      : once.length > 0 && `Just this once: ${some(once)}.`;
  const many = things.length > MOST_IN_TITLE;
  return {
    title: `${by} gave you ${many ? `${things.length} things` : together(names)}`,
    body: [many && `${some(names)}.`, only].filter(Boolean).join('\n'),
  };
}
