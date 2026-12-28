import type { Answers, Question } from './answers.ts';
import type { Everything, Item } from './api.ts';
import { type Portion, usesOf } from './counting.ts';
import { todayIn } from './dates.ts';
import { sameName } from './names.ts';
import { arrivalDay, dealsWith } from './onItsWay.ts';
import type { Once, Part, Remind, Routine } from './routines.ts';
import { FIRST_LASTS_DAYS } from './runningLow.ts';
import { afterCounting, afterGetting, afterSaying, arrivedAbout } from './supply.ts';

interface Kept {
  id: string;
  /** When they did it, by the phone's clock (milliseconds). */
  at: number;
}

/** Something a Person did, kept on their phone until the server has it. */
export type Change = ItemChange | RoutineChange;

export type RoutineChange = Kept & { routineId: string } & (
    | { kind: 'addRoutine'; name: string }
    /** Adds a part, or changes its pattern from today. `version` is new each time. */
    | { kind: 'setPart'; version: string; part: Omit<Part, 'until'> }
    | { kind: 'removePart'; partId: string }
    /** What one recipient uses each time from today. `version` is new each time. */
    | { kind: 'setPortion'; version: string; portion: Omit<Portion, 'from' | 'until'> }
    | { kind: 'removePortion'; portionId: string }
    | { kind: 'remind'; remind: Remind }
    | { kind: 'cutOff'; value: string }
    /** Moves or swaps one occurrence. To put it back: the day it was, and null. */
    | { kind: 'once'; once: Once }
    | { kind: 'done'; doneId: string; on: string }
    | { kind: 'undoDone'; doneId: string; on: string }
    | { kind: 'removeRoutine' }
    | { kind: 'undoRemoveRoutine'; routine: Routine }
  );

export type ItemChange = Kept & { itemId: string } & (
    | { kind: 'add'; name: string; lowId: string }
    | { kind: 'report'; lowId: string }
    | { kind: 'lasts'; lowId: string; days: number }
    | { kind: 'lead'; days: number }
    | { kind: 'gotIt'; lowId: string }
    | { kind: 'undoGotIt'; lowId: string; low: NonNullable<Item['low']>; supply?: Item['supply'] }
    | { kind: 'undoReport'; lowId: string; addedItem: boolean }
    | { kind: 'ordered'; orderId: string }
    /** `everyone`: it wasn't ordered at all, rather than only not by this Person. */
    | { kind: 'undoOrdered'; orderId: string; everyone: boolean }
    /** Takes back an undoOrdered. */
    | { kind: 'keepOrder'; orderId: string; order: NonNullable<Item['order']> }
    /** The day given for it, or null to go back to the Lead time. */
    | { kind: 'expected'; orderId: string; on: string | null }
    /** `daysAgo` null: nobody is sure when. */
    | { kind: 'arrived'; orderId: string; daysAgo: number | null }
    | {
        kind: 'undoArrived';
        orderId: string;
        order: NonNullable<Item['order']>;
        low: Item['low'];
        supply?: Item['supply'];
      }
    /** Got something nobody had reported. `since` and `orders` are from the Supply it was judged by. */
    | { kind: 'got'; orderId: string; since: string; orders: number }
    | { kind: 'undoGot'; orderId: string; supply: Item['supply'] }
    /** Adds an Item that isn't Running low. */
    | { kind: 'track'; name: string }
    | { kind: 'answer'; question: Question; value: Answers[Question] }
    /** What there is now will last this many days. */
    | { kind: 'left'; checkId: string; days: number }
    /** There are this many now, in halves. */
    | { kind: 'count'; checkId: string; halves: number }
    | { kind: 'remove' }
    | { kind: 'undoRemove'; item: Item }
  );

/** Everything as it should look once `change` is sent. */
export function applyTo(all: Everything, change: Change, timeZone: string): Everything {
  if ('itemId' in change) {
    const items = applyChange(all.items, change, timeZone);
    // One brought back may have been taken from differently since.
    return change.kind === 'undoRemove' ? joined({ ...all, items }) : { ...all, items };
  }
  return joined({ ...all, routines: applyToRoutines(all.routines, change, timeZone) });
}

/** Each Item with what the Routines take from it. */
const joined = ({ items, routines }: Everything): Everything => ({
  items: items.map((item) => ({ ...item, uses: usesOf(routines, item.id) })),
  routines,
});

function applyToRoutines(all: Routine[], change: RoutineChange, timeZone: string): Routine[] {
  const edit = (update: (routine: Routine) => Partial<Routine>) =>
    all.map((one) => (one.id === change.routineId ? { ...one, ...update(one) } : one));
  const today = todayIn(timeZone, new Date(change.at));
  /** What came before stays as it was. */
  const ending = (parts: Part[], partId: string) =>
    parts.flatMap((part) => {
      if (part.id !== partId || part.until) return [part];
      return part.startsOn < today ? [{ ...part, until: today }] : [];
    });
  const endingPortion = (portions: Portion[], portionId: string) =>
    portions.flatMap((portion) => {
      if (portion.id !== portionId || portion.until) return [portion];
      return portion.from < today ? [{ ...portion, until: today }] : [];
    });
  switch (change.kind) {
    case 'addRoutine':
      if (all.some(({ name }) => sameName(name, change.name))) return all;
      return [
        ...all,
        {
          id: change.routineId,
          name: change.name,
          parts: [],
          remind: null,
          cutOff: null,
          done: [],
          portions: [],
          once: [],
        },
      ];
    case 'setPart':
      return edit(({ parts }) => ({
        parts: [...ending(parts, change.part.id), { ...change.part, until: null }],
      }));
    case 'removePart':
      return edit(({ parts }) => ({ parts: ending(parts, change.partId) }));
    case 'setPortion':
      return edit(({ portions = [] }) => ({
        portions: [
          ...endingPortion(portions, change.portion.id),
          { ...change.portion, from: today, until: null },
        ],
      }));
    case 'removePortion':
      return edit(({ portions = [] }) => ({ portions: endingPortion(portions, change.portionId) }));
    case 'remind':
      return edit(() => ({ remind: change.remind }));
    case 'cutOff':
      return edit(() => ({ cutOff: change.value }));
    case 'once':
      return edit(({ once = [] }) => ({
        once: [...once.filter(({ on }) => on !== change.once.on), change.once].sort((a, b) =>
          a.on.localeCompare(b.on),
        ),
      }));
    case 'done':
      return edit(({ done }) => ({ done: [...new Set([...done, change.on])].sort() }));
    case 'undoDone':
      return edit(({ done }) => ({ done: done.filter((on) => on !== change.on) }));
    case 'removeRoutine':
      return all.filter(({ id }) => id !== change.routineId);
    case 'undoRemoveRoutine':
      return all.some(({ name }) => sameName(name, change.routine.name))
        ? all
        : [...all, change.routine];
  }
}

/**
 * The Items as they should look once `change` is sent, so a tap shows at once and works offline.
 * The server has the last word: its answer replaces this.
 */
export function applyChange(items: Item[], change: ItemChange, timeZone: string): Item[] {
  const edit = (update: (item: Item) => Item) =>
    items.map((item) => (item.id === change.itemId ? update(item) : item));
  const day = todayIn(timeZone, new Date(change.at));
  const lowFor = (item: Item, lowId: string) =>
    item.low ?? {
      id: lowId,
      noticedOn: day,
      lastsDays: item.usualDays,
    };

  const blank = (name: string): Item => ({
    id: change.itemId,
    name,
    leadDays: null,
    usualDays: FIRST_LASTS_DAYS,
    kind: null,
    orderLasts: null,
    pack: null,
    packs: null,
    unit: null,
    holds: null,
    uses: [],
    supply: null,
    low: null,
    order: null,
  });

  switch (change.kind) {
    case 'add': {
      const known = items.find((item) => sameName(item.name, change.name));
      if (known) {
        const low = lowFor(known, change.lowId);
        return items.map((item) => (item === known ? { ...item, low } : item));
      }
      const added = blank(change.name);
      return [...items, { ...added, low: lowFor(added, change.lowId) }];
    }
    case 'report':
      return edit((item) => ({ ...item, low: lowFor(item, change.lowId) }));
    case 'lead':
      return edit((item) => ({ ...item, leadDays: change.days }));
    case 'lasts':
      return edit((item) =>
        item.low?.id === change.lowId
          ? { ...item, usualDays: change.days, low: { ...item.low, lastsDays: change.days } }
          : item,
      );
    case 'gotIt':
      return edit((item) =>
        item.low?.id === change.lowId
          ? { ...item, low: null, supply: afterGetting(item, day) }
          : item,
      );
    case 'undoGotIt':
      return edit((item) =>
        item.low ? item : { ...item, low: change.low, supply: change.supply ?? null },
      );
    case 'undoReport':
      if (change.addedItem) {
        return items.flatMap((item) => {
          if (item.id !== change.itemId || item.low?.id !== change.lowId) return [item];
          return item.order ? [{ ...item, low: null }] : [];
        });
      }
      return edit((item) => (item.low?.id === change.lowId ? { ...item, low: null } : item));
    case 'ordered':
      return edit((item) => ({
        ...item,
        order: item.order ?? { id: change.orderId, orderedOn: day, expectedOn: null },
      }));
    case 'undoOrdered':
      return edit((item) => (item.order?.id === change.orderId ? { ...item, order: null } : item));
    case 'keepOrder':
      return edit((item) => ({ ...item, order: item.order ?? change.order }));
    case 'expected':
      return edit((item) =>
        item.order?.id === change.orderId
          ? { ...item, order: { ...item.order, expectedOn: change.on } }
          : item,
      );
    case 'arrived':
      return edit((item) => {
        if (item.order?.id !== change.orderId) return item;
        const arrivedOn = arrivalDay(item.order.orderedOn, day, change.daysAgo);
        const dealtWith = item.low && dealsWith(arrivedOn, item.low.noticedOn);
        const arrived = arrivedAbout(
          item.order,
          arrivedOn,
          day,
          item.leadDays,
          dealtWith ? item.low?.noticedOn : undefined,
        );
        return {
          ...item,
          order: null,
          low: dealtWith ? null : item.low,
          supply: afterGetting(dealtWith ? item : { ...item, low: null }, arrived),
        };
      });
    case 'got':
      return edit((item) => ({ ...item, low: null, supply: afterGetting(item, day) }));
    case 'undoGot':
      return edit((item) => ({ ...item, supply: change.supply }));
    case 'undoArrived':
      return edit((item) =>
        item.order
          ? item
          : {
              ...item,
              order: change.order,
              low: item.low ?? change.low,
              supply: change.supply ?? null,
            },
      );
    case 'track':
      return items.some((item) => sameName(item.name, change.name))
        ? items
        : [...items, blank(change.name)];
    case 'answer':
      return edit((item) => ({ ...item, [change.question]: change.value }));
    case 'left':
      return edit((item) => ({ ...item, supply: afterSaying(change.days, item.uses ?? [], day) }));
    case 'count':
      return edit((item) => ({
        ...item,
        supply: afterCounting(change.halves, item.uses ?? [], day),
      }));
    case 'remove':
      return items.filter((item) => item.id !== change.itemId);
    case 'undoRemove':
      return items.some(({ name }) => sameName(name, change.item.name))
        ? items
        : [...items, change.item];
  }
}
