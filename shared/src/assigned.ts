import type { Everything, Item, Person } from './api.ts';
import type { Routine } from './routines.ts';
import { sharing } from './topics.ts';

/**
 * The Person it is Assigned to. Those that are one need share it, whichever it was said of. Nobody if
 * they are no longer in the Household.
 */
export function assignedTo(thing: Item | Routine, all: Everything): Person | undefined {
  const id = sharing(thing, all)
    .map(({ assigned }) => assigned)
    .find((assigned) => assigned);
  return all.people?.find((person) => person.id === id);
}

/** Whoever has taken it on, if that isn't this Person. */
export function someoneElse(
  thing: Item | Routine,
  all: Everything,
  personId: string,
): Person | undefined {
  const person = assignedTo(thing, all);
  return person?.id === personId ? undefined : person;
}

/** What a Person is reminded about: their own, and what is Assigned to nobody. */
export const remindedOf = (all: Everything, personId: string): Everything => ({
  ...all,
  items: all.items.filter((item) => !someoneElse(item, all, personId)),
  routines: all.routines.filter((routine) => !someoneElse(routine, all, personId)),
});
