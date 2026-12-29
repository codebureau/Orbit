import type { Item } from './api.ts';
import type { Portion } from './counting.ts';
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
      sameName(routine.name, item.name) &&
      comesRound(routine) &&
      !now(routine).some(({ itemId }) => kept.some(({ id }) => id === itemId)),
  );
}
