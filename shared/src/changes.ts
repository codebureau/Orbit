import type { Item } from './api.ts';
import { todayIn } from './dates.ts';
import { sameName } from './names.ts';
import { arrivalDay, dealsWith } from './onItsWay.ts';
import { FIRST_LASTS_DAYS } from './runningLow.ts';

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
  | { kind: 'undoGotIt'; lowId: string; low: NonNullable<Item['low']> }
  | { kind: 'undoReport'; lowId: string; addedItem: boolean }
  | { kind: 'ordered'; orderId: string }
  /** `everyone`: it wasn't ordered at all, rather than only not by this Person. */
  | { kind: 'undoOrdered'; orderId: string; everyone: boolean }
  /** Takes back an undoOrdered. */
  | { kind: 'keepOrder'; orderId: string; order: NonNullable<Item['order']> }
  /** `daysAgo` null: nobody is sure when. */
  | { kind: 'arrived'; orderId: string; daysAgo: number | null }
  | {
      kind: 'undoArrived';
      orderId: string;
      order: NonNullable<Item['order']>;
      low: Item['low'];
    }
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

  switch (change.kind) {
    case 'add': {
      const known = items.find((item) => sameName(item.name, change.name));
      if (known) {
        const low = lowFor(known, change.lowId);
        return items.map((item) => (item === known ? { ...item, low } : item));
      }
      const added: Item = {
        id: change.itemId,
        name: change.name,
        leadDays: null,
        usualDays: FIRST_LASTS_DAYS,
        low: null,
        order: null,
      };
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
      return edit((item) => (item.low?.id === change.lowId ? { ...item, low: null } : item));
    case 'undoGotIt':
      return edit((item) => ({ ...item, low: item.low ?? change.low }));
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
        order: item.order ?? { id: change.orderId, orderedOn: day },
      }));
    case 'undoOrdered':
      return edit((item) => (item.order?.id === change.orderId ? { ...item, order: null } : item));
    case 'keepOrder':
      return edit((item) => ({ ...item, order: item.order ?? change.order }));
    case 'arrived':
      return edit((item) => {
        if (item.order?.id !== change.orderId) return item;
        const arrivedOn = arrivalDay(item.order.orderedOn, day, change.daysAgo);
        const dealtWith = item.low && dealsWith(arrivedOn, item.low.noticedOn);
        return { ...item, order: null, low: dealtWith ? null : item.low };
      });
    case 'undoArrived':
      return edit((item) =>
        item.order ? item : { ...item, order: change.order, low: item.low ?? change.low },
      );
  }
}
