import type { Everything, Item } from './api.ts';
import type { Portion } from './counting.ts';
import { sameThing } from './emoji.ts';
import { sameName } from './names.ts';
import type { Routine } from './routines.ts';

// Something bought, and the Routine it is for: often one need, thought of from either half.

const now = ({ portions = [] }: Pick<Routine, 'portions'>): Portion[] =>
  portions.filter(({ until }) => !until);

/** The Routines that use it. */
export const usedBy = (itemId: string, routines: Routine[]): Routine[] =>
  routines.filter((routine) => now(routine).some((one) => one.itemId === itemId));

/** What only this Routine uses, so belongs with it. Something several use belongs to none of them. */
export const onlyFor = (routine: Routine, items: Item[], routines: Routine[]): Item[] =>
  items.filter(({ id }) => {
    const [first, ...others] = usedBy(id, routines);
    return first?.id === routine.id && others.length === 0;
  });

/**
 * All that it goes with, itself too: what a Routine uses, whatever else uses that, and so on. They are
 * seen by the same people, so that no count is ever worked out from something one of them can't see.
 */
export function linked(thing: Item | Routine, { items, routines }: Everything): (Item | Routine)[] {
  const found = new Set<Item | Routine>([thing]);
  // What is added on the way is gone through too.
  for (const one of found) {
    const next =
      'parts' in one
        ? items.filter(({ id }) => usedBy(id, [one]).length > 0)
        : usedBy(one.id, routines);
    for (const other of next) found.add(other);
  }
  return [...found];
}

/** Whether the same people see both, so one can be for the other. */
export const seenTogether = (one: Pick<Item, 'justMe'>, other: Pick<Item, 'justMe'>) =>
  Boolean(one.justMe) === Boolean(other.justMe);

/**
 * What someone means by a name. What is only theirs is never taken for what everyone sees, or what they
 * said of it next would be said to everyone. The other way round nothing gets out.
 */
export function named<T extends Pick<Item, 'name' | 'justMe'>>(
  things: T[],
  name: string,
  justMe = false,
): T | undefined {
  const exact = things.filter((one) => sameName(one.name, name));
  const near = things.filter((one) => sameThing(one.name, name));
  // "Treatment" could be either of two told apart by their emoji, so it is neither.
  const [first, ...others] = near;
  const clear = others.every((one) => first && sameThing(one.name, first.name));
  const those = exact.length > 0 ? exact : clear ? near : [];
  return those.find((one) => Boolean(one.justMe) === justMe) ?? (justMe ? undefined : those[0]);
}

/** For a button, as everyone may see something else of that name. */
export const toldApart = ({ name, justMe }: Pick<Item, 'name' | 'justMe'>): string =>
  justMe ? `${name} · Just me` : name;

/** Whether the same people would see two of one name. */
export const clashes = (
  one: Pick<Item, 'name' | 'justMe'>,
  other: Pick<Item, 'name' | 'justMe'>,
): boolean => sameThing(one.name, other.name) && seenTogether(one, other);

/** The same, for one brought back. There may be two of a name if someone sees only one of them. */
export const clashesAgain = (one: Item | Routine, back: Item | Routine): boolean => {
  const [some = [], others = []] = [one.seenBy, back.seenBy];
  return (
    clashes(one, back) && some.length === others.length && some.every((id) => others.includes(id))
  );
};

/** Whether it is set up enough to come round. */
export const comesRound = ({ parts }: Pick<Routine, 'parts'>) => parts.some(({ until }) => !until);

/**
 * A Routine of the same name that uses nothing, so may well be what the Item is for. Only ever offered,
 * and not once someone has said no.
 */
export function likelyFor(
  item: Item,
  routines: Routine[],
  /** Everything kept track of: what a Routine used may since have been removed. */
  kept: Pick<Item, 'id'>[] = [item],
): Routine | undefined {
  if (item.kind === 'service' || item.regular || usedBy(item.id, routines).length > 0) {
    return undefined;
  }
  return routines.find(
    (routine) =>
      sameThing(routine.name, item.name) &&
      seenTogether(routine, item) &&
      comesRound(routine) &&
      !now(routine).some(({ itemId }) => kept.some(({ id }) => id === itemId)),
  );
}
