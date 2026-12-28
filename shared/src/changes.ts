import type { Answers, Question } from './answers.ts';
import type { Item } from './api.ts';
import { todayIn } from './dates.ts';
import { sameName } from './names.ts';
import { arrivalDay, dealsWith } from './onItsWay.ts';
import { FIRST_LASTS_DAYS } from './runningLow.ts';
import { afterGetting, arrivedAbout } from './supply.ts';

/** Something a Person did, kept on their phone until the server has it. */
export type Change = {
  id: string;
  /** When they did it, by the phone's clock (milliseconds). */
  at: number;
  itemId: string;
} & (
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
  | { kind: 'remove' }
  | { kind: 'undoRemove'; item: Item }
);

/**
 * The Items as they should look once `change` is sent, so a tap shows at once and works offline.
 * The server has the last word: its answer replaces this.
 */
export function applyChange(items: Item[], change: Change, timeZone: string): Item[] {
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
      return edit((item) => ({ ...item, supply: { on: day, left: change.days, orders: 0 } }));
    case 'remove':
      return items.filter((item) => item.id !== change.itemId);
    case 'undoRemove':
      return items.some(({ name }) => sameName(name, change.item.name))
        ? items
        : [...items, change.item];
  }
}
