import type { Answers, Question } from './answers.ts';
import type { Everything, Item, Person, Says } from './api.ts';
import { changesFrom, countOn, inUse, type Portion, usesOf } from './counting.ts';
import { type DateOnly, todayIn } from './dates.ts';
import { stillMatters } from './heldUp.ts';
import { shareOf } from './much.ts';
import { cleanName, sameName } from './names.ts';
import { arrivalDay, dealsWith } from './onItsWay.ts';
import { clashes, clashesAgain, linked, named } from './pairs.ts';
import { type Facts, latest, type Past, ranOutFirst, type SaidFact } from './past.ts';
import { newRoutine, type Once, type Part, type Remind, type Routine } from './routines.ts';
import { FIRST_LASTS_DAYS } from './runningLow.ts';
import { olderShop } from './shops.ts';
import {
  afterCounting,
  afterGetting,
  afterSaying,
  afterSizing,
  arrivedAbout,
  isOneOff,
  keepsDay,
} from './supply.ts';

interface Kept {
  id: string;
  /** When they did it, by the phone's clock (milliseconds). */
  at: number;
  /** Only this Person saw what it is about when they did it, so it is not for anyone else. */
  private?: true;
}

/** Something a Person did, kept on their phone until the server has it. */
export type Change = ItemChange | RoutineChange | FixChange | SeenChange;

/** Puts right something recorded wrongly. `about` is the id of what was recorded. */
export type FixChange = Kept & {
  fixId: string;
  about: string;
} /** `back`: what there was before someone said there was none, to show that at once. */ & (
    | { kind: 'fix'; fix: Fix; back?: Pick<Item, 'supply' | 'ranOut'> }
    | { kind: 'undoFix'; back?: Pick<Item, 'supply' | 'ranOut'> & { itemId: string } }
  );
export type Fix =
  /** An order's: only those that were wrong. `arrivedOn` null: nobody is sure. */
  | { kind: 'dates'; orderedOn?: DateOnly; arrivedOn?: DateOnly | null }
  /** It never happened. `left` is anything said about how much there was. */
  | { kind: 'notSo'; what: 'low' | 'order' | 'left' | 'ranOut' }
  /** A Routine was not done that day, whoever said so. */
  | { kind: 'notDone'; on: DateOnly }
  /** An Item or a Routine. */
  | { kind: 'rename'; name: string }
  | { kind: 'bringBack' };

/** Who sees it, and all that it is linked with: only this Person, or someone who doesn't see everything too. */
export type SeenChange = Kept &
  ({ kind: 'justMe'; value: boolean } | { kind: 'share'; personId: string; value: boolean }) &
  ({ itemId: string } | { routineId: string });

export type RoutineChange = Kept & {
  routineId: string;
} /** `insteadOf` is an Item that turned out to be one, which goes. */ & (
    | { kind: 'addRoutine'; name: string; justMe?: true; insteadOf?: string }
    /** Adds a part, or changes its pattern from today. `version` is new each time. */
    | { kind: 'setPart'; version: string; part: Omit<Part, 'until'> }
    | { kind: 'removePart'; partId: string }
    /** What one recipient uses each time from today. `version` is new each time. */
    | { kind: 'setPortion'; version: string; portion: Omit<Portion, 'from' | 'until'> }
    | { kind: 'removePortion'; portionId: string }
    | { kind: 'remind'; remind: Remind }
    | { kind: 'cutOff'; value: string }
    /** Null takes it away. `ifNone`: only if it has none, as it may turn out to be someone else's. */
    | { kind: 'note' | 'topic' | 'emoji' | 'assigned'; value: string | null; ifNone?: true }
    /** Whose it is just this once, by the day the pattern says: '' for anyone. Null: as usual. */
    | { kind: 'turn'; on: DateOnly; value: string | null }
    /** Null for never. */
    | { kind: 'tellAll'; value: Remind | null }
    /** Moves or swaps one occurrence. To put it back: the day it was, and null. */
    | { kind: 'once'; once: Once }
    | { kind: 'done'; doneId: string; on: string }
    | { kind: 'undoDone'; doneId: string; on: string }
    | { kind: 'removeRoutine' }
    | { kind: 'undoRemoveRoutine'; routine: Routine }
  );

/** What an order email says. The day it was ordered is today unless it says so. */
export interface SaidOrder {
  orderedOn?: DateOnly;
  expectedOn?: DateOnly;
  supplier?: string;
  link?: string;
  price?: number;
}

export type ItemChange = Kept & { itemId: string } & (
    | { kind: 'add'; name: string; lowId: string; justMe?: true }
    | { kind: 'report'; lowId: string }
    /**
     * `on` is the very day it is Needed by, for this time only. Without it, `days` is the usual from now on.
     * `says` is what came with that day, in a reminder email. Without it, what came before stands.
     */
    | { kind: 'lasts'; lowId: string; days: number; on?: DateOnly; says?: Says }
    /**
     * Takes back the day this Person gave, `was`, to what came before. If someone has said something else since,
     * theirs stands.
     */
    | {
        kind: 'undoLasts';
        lowId: string;
        was: DateOnly;
        back?: { on: DateOnly; says?: Says };
        days: number;
      }
    | { kind: 'lead'; days: number }
    /** It can't be ordered until that day. `unsure`: that is only when to ask again. Null: it can be now. */
    | {
        kind: 'heldUp';
        heldId: string;
        until: DateOnly | null;
        unsure?: true;
        by?: Person;
        /** The report it is about, if there is one. */
        lowId?: string;
      }
    /** Null takes it back. */
    | { kind: 'whyHeldUp'; heldId: string; why: string | null }
    /** `was`: what had been said before. */
    | { kind: 'undoHeldUp'; heldId: string; was?: Item['heldUp'] }
    /** `orderId`: the order it is kept as, which arrived at once. Phones before v0.14 didn't say. */
    /** `knew` and `knewOn` are as for `got`. `dueOn`: the day it was due as this phone showed it, if it keeps one. */
    | {
        kind: 'gotIt';
        lowId: string;
        orderId?: string;
        dueOn?: DateOnly;
        knew?: string[];
        knewOn?: (string | null)[];
      }
    | {
        kind: 'undoGotIt';
        lowId: string;
        orderId?: string;
        low: NonNullable<Item['low']>;
        supply?: Item['supply'];
        heldUp?: Item['heldUp'];
        ranOut?: Item['ranOut'];
        assignedOnce?: Item['assignedOnce'];
      }
    | { kind: 'undoReport'; lowId: string; addedItem: boolean }
    /** `said`: what is known of it already. Only for this order, so none of it changes someone else's. */
    | { kind: 'ordered'; orderId: string; said?: SaidOrder }
    /** Something about an order, whether or not it has arrived. Null takes it back. */
    | ({
        kind: 'fact';
        orderId: string;
        /** Only to undo: what it was changed to. If it is no longer that, it stands. */
        was?: string | number | null;
        /** The same, for the address given with who it is from, or the barcode with which product. */
        wasLink?: string | null;
        wasCode?: string | null;
      } & SaidFact)
    /** `everyone`: it wasn't ordered at all, rather than only not by this Person. */
    | { kind: 'undoOrdered'; orderId: string; everyone: boolean }
    /** Takes back an undoOrdered. */
    | { kind: 'keepOrder'; orderId: string; order: NonNullable<Item['order']> }
    /** The day given for it, or null to go back to the Lead time. */
    | { kind: 'expected'; orderId: string; on: string | null }
    /** `daysAgo` null: nobody is sure when. */
    | { kind: 'arrived'; orderId: string; daysAgo: number | null; dueOn?: DateOnly }
    | {
        kind: 'undoArrived';
        orderId: string;
        order: NonNullable<Item['order']>;
        low: Item['low'];
        supply?: Item['supply'];
        heldUp?: Item['heldUp'];
        ranOut?: Item['ranOut'];
        assignedOnce?: Item['assignedOnce'];
        /** As it was, if that Done took away a One-off. */
        item?: Item;
      }
    /**
     * Got something nobody had reported. `since` and `orders` are from the Supply it was judged by,
     * and `knew` the orders already known to have arrived. Phones before v0.6 didn't say. `knewOn` is
     * the day of each, which those before v0.31 didn't.
     */
    | {
        kind: 'got';
        orderId: string;
        dueOn?: DateOnly;
        since: string;
        orders: number;
        knew?: string[];
        knewOn?: (string | null)[];
      }
    | {
        kind: 'undoGot';
        orderId: string;
        supply: Item['supply'];
        heldUp?: Item['heldUp'];
        ranOut?: Item['ranOut'];
        assignedOnce?: Item['assignedOnce'];
        item?: Item;
      }
    /** Adds an Item that isn't Running low. */
    | { kind: 'track'; name: string; justMe?: true }
    /** `order`: what came that is the usual from now on. It only counts if that is what was said of it. */
    | { kind: 'answer'; question: Question; value: Answers[Question]; order?: string }
    /**
     * Null takes it away. Without `data`, a JPEG as base64, it is one it had before. `was`: the
     * one it replaces. To undo, only that one is replaced: if someone has chosen another, theirs stands.
     */
    | { kind: 'photo'; photoId: string | null; data?: string; was: string | null; undo?: true }
    /** What there is now will last this many days. */
    | { kind: 'left'; checkId: string; days: number }
    /** There are this many now, in halves. */
    | { kind: 'count'; checkId: string; halves: number }
    | { kind: 'remove' }
    | { kind: 'undoRemove'; item: Item }
  );

/** Everything as it should look once `change` is sent. */
export function applyTo(all: Everything, change: Change, timeZone: string): Everything {
  if ('fixId' in change) {
    if (change.kind === 'fix') return applyFix(all, change);
    if (!change.back) return all;
    const { itemId, ...back } = change.back;
    return {
      ...all,
      items: all.items.map((item) => (item.id === itemId ? { ...item, ...back } : item)),
    };
  }
  if (change.kind === 'justMe' || change.kind === 'share') return seenBy(all, change);
  if ('itemId' in change) {
    const items = applyChange(all.items, change, timeZone);
    // One brought back may have been taken from differently since.
    return change.kind === 'undoRemove' ? joined({ ...all, items }) : { ...all, items };
  }
  const turned = change.kind === 'addRoutine' ? change.insteadOf : undefined;
  const items = all.items.filter(({ id }) => id !== turned);
  const next = joined({ ...all, items, routines: applyToRoutines(all.routines, change, timeZone) });
  if (change.kind !== 'removeRoutine') return next;
  const gone = all.routines.filter(({ id }) => id === change.routineId);
  return { ...next, items: next.items.map((item) => afterRemoving(item, gone, change, timeZone)) };
}

function sharedNow<T extends Item | Routine>(
  one: T,
  share: { personId: string; value: boolean },
): T {
  const { personId, value } = share;
  const after = (ids: string[] = []) => [
    ...ids.filter((id) => id !== personId),
    ...(value ? [personId] : []),
  ];
  return { ...one, seenBy: after(one.seenBy), sharedWith: after(one.sharedWith) };
}

function seenBy(all: Everything, change: SeenChange): Everything {
  const about = 'itemId' in change ? change.itemId : change.routineId;
  const thing = [...all.items, ...all.routines].find(({ id }) => id === about);
  if (!thing) return all;
  const those = new Set(linked(thing, all).map(({ id }) => id));
  const marked = <T extends Item | Routine>(one: T): T =>
    !those.has(one.id)
      ? one
      : change.kind === 'share'
        ? sharedNow(one, change)
        : { ...one, justMe: change.value || undefined };
  return { ...all, items: all.items.map(marked), routines: all.routines.map(marked) };
}

function redated(item: Item, about: string, fix: Fix): Item {
  if (fix.kind !== 'dates' || !item.past?.some(({ id }) => id === about)) return item;
  const { orderedOn, arrivedOn } = fix;
  const past = item.past.map((one) =>
    one.id === about
      ? { ...one, ...(orderedOn && { orderedOn }), ...(arrivedOn !== undefined && { arrivedOn }) }
      : one,
  );
  return { ...item, past };
}

/** What the phone can tell by itself. The rest, such as an older order, shows once it is sent. */
function applyFix(
  { items, routines, ...rest }: Everything,
  { about, fix, back }: FixChange & { kind: 'fix' },
) {
  const renamed = <T extends Item | Routine>(all: T[]) => {
    const name = fix.kind === 'rename' && cleanName(fix.name);
    const own = all.find(({ id }) => id === about);
    const used =
      name &&
      !sameName(name, own?.name ?? '') &&
      all.some((one) => one.id !== about && clashes(one, { name, justMe: own?.justMe }));
    return name && !used ? all.map((one) => (one.id === about ? { ...one, name } : one)) : all;
  };
  return joined({
    ...rest,
    items: renamed(items).map((all): Item => {
      const item = fix.kind === 'notSo' ? withoutPast(all, about) : redated(all, about, fix);
      const { low, order, ranOut } = item;
      if (ranOut?.id === about && fix.kind === 'notSo')
        return { ...item, ranOut: undefined, ...back };
      if (order?.id === about) {
        if (fix.kind === 'dates') {
          return { ...item, order: { ...order, orderedOn: fix.orderedOn ?? order.orderedOn } };
        }
        if (fix.kind === 'notSo') return { ...item, order: null };
      }
      return low?.id === about && fix.kind === 'notSo' ? { ...item, low: null } : item;
    }),
    routines: renamed(routines).map((routine) =>
      routine.id === about && fix.kind === 'notDone'
        ? { ...routine, done: routine.done.filter((on) => on !== fix.on) }
        : routine,
    ),
  });
}

/** Nothing said is the same as it missing. */
const saidOf = ({ supplier, price }: Says = {}): { says?: Says } => {
  const says = { ...(supplier && { supplier }), ...(typeof price === 'number' && { price }) };
  return Object.keys(says).length > 0 ? { says } : {};
};

function withPast({ past = [], shop }: Item, one: Past): Pick<Item, 'past' | 'shop'> {
  const all = [one, ...past];
  const older = olderShop([...all, ...(shop ? [shop] : [])]);
  return { past: latest(all), shop: older };
}
const pastOf = (
  { id, orderedOn, supplier, link, price, much, product, code, again }: NonNullable<Item['order']>,
  arrivedOn: string | null,
  { kind, heldUp, ranOut }: Pick<Item, 'kind' | 'heldUp' | 'ranOut'>,
): Past => ({
  id,
  orderedOn,
  arrivedOn,
  ...(kind === 'service' && { booked: true as const }),
  ...(supplier && { supplier }),
  ...(link && { link }),
  ...(typeof price === 'number' && { price }),
  ...(much && { much }),
  ...(product && { product }),
  ...(code && { code }),
  ...(again && { again }),
  ...(heldUp && stillMatters(heldUp, orderedOn, ranOut) && { heldUp: true as const }),
  ...(ranOutFirst(ranOut, arrivedOn) && { timing: 'ranOut' as const }),
});
/** Something got there and then. */
const gotOn = (id: string, day: DateOnly, { kind }: Item): Past => ({
  id,
  orderedOn: day,
  arrivedOn: day,
  got: true,
  ...(kind === 'service' && { booked: true as const }),
});
function withoutPast({ past, ...item }: Item, orderId: string): Item {
  const others = past?.filter(({ id }) => id !== orderId) ?? [];
  return others.length > 0 ? { ...item, past: others } : item;
}

/** Each Item with what the Routines take from it. */
const joined = ({ items, routines, ...rest }: Everything): Everything => ({
  ...rest,
  items: items.map((item) => ({ ...item, uses: usesOf(routines, item.id) })),
  routines,
});

/** What it had used by then stays used. */
function afterRemoving(item: Item, gone: Routine[], { at }: Kept, timeZone: string): Item {
  const uses = usesOf(gone, item.id);
  const { count } = item.supply ?? {};
  if (!item.supply || !count || uses.length === 0) return item;
  const done = uses.flatMap((use) => use.done);
  const left = countOn(count, uses, changesFrom(done, todayIn(timeZone, new Date(at))));
  // Anything else that uses it still has its own to take since then.
  const on = inUse(item.uses ?? []) ? count.on : left.on;
  return { ...item, supply: { ...item.supply, count: { on, halves: left.halves } } };
}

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
  const endingPortion = (portions: Portion[], portionId: string, from: string) =>
    portions.flatMap((portion) => {
      if (portion.id !== portionId || portion.until) return [portion];
      return portion.from < from ? [{ ...portion, until: from }] : [];
    });
  switch (change.kind) {
    case 'addRoutine':
      if (named(all, change.name, change.justMe)) return all;
      return [
        ...all,
        { ...newRoutine(change.routineId, change.name), ...(change.justMe && { justMe: true }) },
      ];
    case 'setPart':
      return edit(({ parts }) => ({
        parts: [...ending(parts, change.part.id), { ...change.part, until: null }],
      }));
    case 'removePart':
      return edit(({ parts }) => ({ parts: ending(parts, change.partId) }));
    case 'setPortion':
      return edit(({ portions = [], done }) => {
        const from = changesFrom(done, today);
        const others = endingPortion(portions, change.portion.id, from);
        return { portions: [...others, { ...change.portion, from, until: null }] };
      });
    case 'removePortion':
      return edit(({ portions = [], done }) => ({
        portions: endingPortion(portions, change.portionId, changesFrom(done, today)),
      }));
    case 'remind':
      return edit(() => ({ remind: change.remind }));
    case 'cutOff':
      return edit(() => ({ cutOff: change.value }));
    case 'note':
    case 'topic':
    case 'emoji':
    case 'assigned':
      return edit(({ [change.kind]: known }) => ({
        [change.kind]: change.ifNone && (known ?? null) !== null ? known : change.value,
      }));
    case 'tellAll':
      return edit(() => ({ tellAll: change.value }));
    case 'turn': {
      const { on, value } = change;
      return edit(({ turns = [] }) => {
        const others = turns.filter((one) => one.on !== on);
        const next = value === null ? others : [...others, { on, assigned: value }];
        next.sort((a, b) => a.on.localeCompare(b.on));
        return { turns: next.length > 0 ? next : undefined };
      });
    }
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
      return all.some((one) => clashesAgain(one, change.routine)) ? all : [...all, change.routine];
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

  /** After saying how much there is. None, said again, is still from the first time. A service is due, not used up. */
  const said = (item: Item, id: string, none: boolean, supply: Item['supply']): Item => {
    if (!none || item.kind === 'service') return { ...item, supply, ranOut: undefined };
    return item.ranOut ? item : { ...item, supply, ranOut: { id, on: day } };
  };

  /** Once done, a One-off is no longer kept track of. */
  const goes = items.some((item) => item.id === change.itemId && isOneOff(item));
  const without = () => items.filter((item) => item.id !== change.itemId);
  const putBack = (back: Item) =>
    items.some((item) => clashesAgain(item, back)) ? items : [...items, back];

  const blank = ({ name, justMe }: { name: string; justMe?: true }): Item => ({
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
    ...(justMe && { justMe }),
  });

  switch (change.kind) {
    case 'add': {
      const known = named(items, change.name, change.justMe);
      if (known) {
        const low = lowFor(known, change.lowId);
        return items.map((item) => (item === known ? { ...item, low } : item));
      }
      const added = blank(change);
      return [...items, { ...added, low: lowFor(added, change.lowId) }];
    }
    case 'report':
      return edit((item) => ({ ...item, low: lowFor(item, change.lowId) }));
    case 'lead':
      return edit((item) => ({ ...item, leadDays: change.days }));
    case 'lasts':
      return edit((item) =>
        item.low?.id === change.lowId
          ? {
              ...item,
              // A day given once says nothing about how long it usually lasts.
              ...(!change.on && { usualDays: change.days, ranOut: undefined }),
              ...(!change.on && item.ranOut && { supply: null }),
              low: {
                id: item.low.id,
                noticedOn: item.low.noticedOn,
                lastsDays: change.days,
                ...(change.on && { neededOn: change.on, ...saidOf(change.says ?? item.low.says) }),
              },
            }
          : item,
      );
    case 'undoLasts':
      return edit((item) => {
        // This phone may know it by the id of a report someone else had made.
        if (item.low?.neededOn !== change.was) return item;
        const { id, noticedOn } = item.low;
        const { on, says } = change.back ?? {};
        const back = on && { neededOn: on, ...saidOf(says) };
        return { ...item, low: { id, noticedOn, lastsDays: change.days, ...back } };
      });
    case 'heldUp': {
      const { heldId: id, until, unsure, by, lowId } = change;
      return edit((item) => ({
        ...item,
        heldUp: until
          ? { id, until, ...(unsure && { unsure }), ...(by && { by }), ...(lowId && { lowId }) }
          : undefined,
      }));
    }
    case 'whyHeldUp':
      return edit((item) =>
        item.heldUp?.id === change.heldId
          ? { ...item, heldUp: { ...item.heldUp, why: change.why ?? undefined } }
          : item,
      );
    case 'undoHeldUp':
      return edit((item) =>
        (item.heldUp?.id ?? change.heldId) === change.heldId
          ? { ...item, heldUp: change.was }
          : item,
      );
    case 'gotIt':
      if (goes) return without();
      return edit((item) =>
        item.low?.id === change.lowId
          ? {
              ...item,
              low: null,
              heldUp: undefined,
              ranOut: undefined,
              assignedOnce: undefined,
              supply: afterGetting(item, day, change.dueOn),
              ...(change.orderId && withPast(item, gotOn(change.orderId, day, item))),
            }
          : item,
      );
    case 'undoGotIt':
      return edit((item) =>
        item.low
          ? item
          : {
              ...(change.orderId ? withoutPast(item, change.orderId) : item),
              low: change.low,
              supply: change.supply ?? null,
              heldUp: change.heldUp,
              ranOut: change.ranOut,
              assignedOnce: change.assignedOnce,
            },
      );
    case 'undoReport':
      if (change.addedItem) {
        return items.flatMap((item) => {
          if (item.id !== change.itemId || item.low?.id !== change.lowId) return [item];
          return item.order ? [{ ...item, low: null }] : [];
        });
      }
      return edit((item) =>
        item.low?.id === change.lowId
          ? {
              ...item,
              low: null,
              heldUp: item.heldUp?.lowId === change.lowId ? undefined : item.heldUp,
            }
          : item,
      );
    case 'ordered':
      return edit((item) => ({
        ...item,
        order: item.order ?? {
          id: change.orderId,
          orderedOn: day,
          expectedOn: null,
          ...change.said,
        },
      }));
    case 'undoOrdered':
      return edit((item) => (item.order?.id === change.orderId ? { ...item, order: null } : item));
    case 'keepOrder':
      return edit((item) => ({ ...item, order: item.order ?? change.order }));
    case 'fact': {
      const said = <T extends { id: string }>(one: T): T => {
        if (one.id !== change.orderId) return one;
        if (change.what === 'supplier') {
          const { supplier: _, link: __, ...rest } = one as T & Facts;
          const { value: supplier, link } = change;
          return { ...rest, ...(supplier && { supplier, ...(link && { link }) }) } as unknown as T;
        }
        if (change.what === 'product') {
          const { product: _, code: __, ...rest } = one as T & Facts;
          const { value: product, code } = change;
          return { ...rest, ...(product && { product, ...(code && { code }) }) } as unknown as T;
        }
        const { [change.what]: _, ...rest } = one as T & Facts;
        return (change.value === null ? rest : { ...rest, [change.what]: change.value }) as T;
      };
      return edit((item) => ({
        ...item,
        order: item.order && said(item.order),
        // Only the latest is still in what there is now. The rest shows once it is sent.
        ...(change.what === 'much' &&
          item.past?.[0]?.id === change.orderId &&
          item.past[0].arrivedOn === item.supply?.on && {
            supply: afterSizing(item, shareOf(change.value)),
          }),
        ...(item.past && { past: item.past.map(said) }),
      }));
    }
    case 'expected':
      return edit((item) =>
        item.order?.id === change.orderId
          ? { ...item, order: { ...item.order, expectedOn: change.on } }
          : item,
      );
    case 'arrived':
      if (goes) return without();
      return edit((item) => {
        if (item.order?.id !== change.orderId) return item;
        const arrivedOn = arrivalDay(item.order.orderedOn, day, change.daysAgo);
        const dealtWith = item.low && dealsWith(arrivedOn, item.low.noticedOn);
        const arrived = arrivedAbout(
          item.order,
          arrivedOn,
          day,
          item.leadDays,
          [dealtWith && item.low?.noticedOn, item.ranOut?.on]
            .filter((on) => typeof on === 'string')
            .sort()
            .at(-1),
        );
        // One that came before it ran out is what ran out.
        const gone = item.ranOut && !ranOutFirst(item.ranOut, arrivedOn);
        return {
          ...item,
          order: null,
          heldUp: undefined,
          ranOut: gone ? item.ranOut : undefined,
          assignedOnce: undefined,
          low: dealtWith ? null : item.low,
          supply: gone
            ? item.supply
            : afterGetting(
                dealtWith ? item : { ...item, low: null },
                arrived,
                change.dueOn,
                shareOf(item.order.much),
              ),
          ...withPast(item, pastOf(item.order, arrivedOn, item)),
        };
      });
    case 'got':
      if (goes) return without();
      return edit((item) => ({
        ...item,
        low: null,
        heldUp: undefined,
        ranOut: undefined,
        assignedOnce: undefined,
        supply: afterGetting(item, day, change.dueOn),
        ...withPast(item, gotOn(change.orderId, day, item)),
      }));
    case 'undoGot':
      if (change.item) return putBack(change.item);
      return edit((item) => ({
        ...withoutPast(item, change.orderId),
        supply: change.supply,
        heldUp: change.heldUp,
        ranOut: change.ranOut,
        assignedOnce: change.assignedOnce,
      }));
    case 'undoArrived':
      if (change.item) return putBack(change.item);
      return edit((item) =>
        item.order
          ? item
          : {
              ...withoutPast(item, change.orderId),
              order: change.order,
              low: item.low ?? change.low,
              supply: change.supply ?? null,
              heldUp: change.heldUp,
              ranOut: change.ranOut,
              assignedOnce: change.assignedOnce,
            },
      );
    case 'track':
      return named(items, change.name, change.justMe) ? items : [...items, blank(change)];
    case 'answer':
      return edit((item) => {
        const from = [item.order, ...(item.past ?? [])].find((one) => one?.id === change.order);
        // Someone else had already said that it isn't the usual from now on.
        if (change.order && from?.again !== 'yes') return item;
        return { ...item, [change.question]: change.value };
      });
    case 'photo':
      return edit((item) =>
        change.undo && (item.photo ?? null) !== change.was
          ? item
          : { ...item, photo: change.photoId },
      );
    case 'left':
      return edit((item) => {
        const last = keepsDay(item) ? item.supply?.due : undefined;
        const supply = afterSaying(change.days, item.uses ?? [], day, last);
        return said(item, change.checkId, change.days === 0, supply);
      });
    case 'count':
      return edit((item) => {
        const supply = afterCounting(change.halves, item.uses ?? [], day);
        return said(item, change.checkId, change.halves === 0, supply);
      });
    case 'remove':
      return without();
    case 'undoRemove':
      return putBack(change.item);
  }
}
