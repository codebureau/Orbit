import type { Item } from './api.ts';
import { todayIn } from './dates.ts';
import { sameName } from './names.ts';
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
);

/**
 * The Items as they should look once `change` is sent, so a tap shows at once and works offline.
 * The server has the last word: its answer replaces this.
 */
export function applyChange(items: Item[], change: Change, timeZone: string): Item[] {
  const edit = (update: (item: Item) => Item) =>
    items.map((item) => (item.id === change.itemId ? update(item) : item));
  const lowFor = (item: Item, lowId: string) =>
    item.low ?? {
      id: lowId,
      noticedOn: todayIn(timeZone, new Date(change.at)),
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
        return items.filter((item) => item.id !== change.itemId || item.low?.id !== change.lowId);
      }
      return edit((item) => (item.low?.id === change.lowId ? { ...item, low: null } : item));
  }
}
