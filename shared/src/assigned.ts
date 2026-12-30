import type { Everything, Item, Person } from './api.ts';
import type { DateOnly } from './dates.ts';
import { linked } from './pairs.ts';
import { occurrences, type Routine } from './routines.ts';
import { sharing } from './topics.ts';

type Thing = Item | Routine;

/** Said to be for anyone just this once, which is not the same as nobody having said. */
export const ANYONE = '';

/** In a Household of one there is nobody to choose from, and nobody else to tell. */
export const isShared = ({ people = [] }: Everything): boolean => people.length > 1;

/**
 * The days the pattern says for what is done on this one, which stay the same if it is moved. Two when
 * one was moved to another's day.
 */
export function turnDays(routine: Routine, on: DateOnly): DateOnly[] {
  const [occurrence] = occurrences(routine, on, on);
  const joined = occurrence?.joined;
  return [occurrence?.was ?? on, ...(joined ? [joined] : [])];
}

/** The one of those that someone has said something about, or else the first. */
export function turnOf(routine: Routine, on: DateOnly): DateOnly {
  const days = turnDays(routine, on);
  const said = days.find((day) => routine.turns?.some((one) => one.on === day));
  return said ?? days[0] ?? on;
}

/**
 * What to say of which days, so that it is this Person's just this once, and what takes that back. As
 * usual is said of both days when two are joined, or the other's would show instead.
 */
export function sayTurn(routine: Routine, on: DateOnly, value: string | null) {
  const known = turnDays(routine, on).flatMap(
    (day) => routine.turns?.filter((one) => one.on === day) ?? [],
  );
  const days = value === null ? known.map((one) => one.on) : [turnOf(routine, on)];
  return {
    said: days.map((day) => ({ on: day, value })),
    back: days.map((day) => ({
      on: day,
      value: known.find((one) => one.on === day)?.assigned ?? null,
    })),
  };
}

/**
 * Whose it is just this once, if someone said: an Item's until it is next got, and a Routine's for the
 * time it comes round on that day.
 */
export function justOnce(thing: Thing, on?: DateOnly): string | undefined {
  if (thing.justMe) return undefined;
  if (!('parts' in thing)) return thing.assignedOnce ?? undefined;
  if (!on || !thing.turns?.length) return undefined;
  const turn = turnOf(thing, on);
  return thing.turns.find((one) => one.on === turn)?.assigned;
}

const personIn = ({ people }: Everything, id?: string | null) =>
  people?.find((person) => person.id === id);

/**
 * The Person it is Assigned to every time. Those that are one need share it, whichever it was said of.
 * Nobody if they are no longer in the Household.
 */
export function usuallyFor(thing: Thing, all: Everything): Person | undefined {
  // Nobody else could do it.
  if (thing.justMe) return undefined;
  const said = sharing(thing, all).map(({ assigned }) => assigned);
  return personIn(
    all,
    said.find((assigned) => assigned),
  );
}

/** The Person it is Assigned to now. For a Routine, `on` is the day it is for. */
export function assignedTo(thing: Thing, all: Everything, on?: DateOnly): Person | undefined {
  const once = justOnce(thing, on);
  return once === undefined ? usuallyFor(thing, all) : personIn(all, once);
}

/** Whoever has taken it on, if that isn't this Person. */
export function someoneElse(
  thing: Thing,
  all: Everything,
  personId: string,
  on?: DateOnly,
): Person | undefined {
  const person = assignedTo(thing, all, on);
  return person?.id === personId ? undefined : person;
}

/**
 * Whether it can be marked Just me. Not once someone else has recorded something about it, or was asked
 * to do it, as it would be taken from them. The same goes for all that it is linked with.
 */
export const canBeJustMe = (thing: Thing, all: Everything, personId: string): boolean =>
  linked(thing, all).every(
    (one) =>
      !one.others &&
      [
        one.assigned,
        ...('parts' in one ? (one.turns ?? []).map((turn) => turn.assigned) : [one.assignedOnce]),
      ].every((id) => !id || id === personId),
  );
