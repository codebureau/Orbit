import type { Everything, Item, Person } from './api.ts';
import type { DateOnly } from './dates.ts';
import { occurrences, type Routine } from './routines.ts';
import { sharing } from './topics.ts';

type Thing = Item | Routine;

/** Said to be for anyone just this once, which is not the same as nobody having said. */
export const ANYONE = '';

/** The day the pattern says for what is done on this one, which stays the same if it is moved. */
export const turnOf = (routine: Routine, on: DateOnly): DateOnly =>
  occurrences(routine, on, on)[0]?.was ?? on;

/**
 * Whose it is just this once, if someone said: an Item's until it is next got, and a Routine's for the
 * time it comes round on that day.
 */
export function justOnce(thing: Thing, on?: DateOnly): string | undefined {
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
export const usuallyFor = (thing: Thing, all: Everything): Person | undefined =>
  personIn(
    all,
    sharing(thing, all)
      .map(({ assigned }) => assigned)
      .find((assigned) => assigned),
  );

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
