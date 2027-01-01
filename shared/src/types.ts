import type { Item } from './api.ts';
import type { Routine } from './routines.ts';
import { isOneOff } from './supply.ts';

/** What someone does about a thing. A new one also needs a symbol, in `web/src/Glyph.tsx`. */
export const TYPES = ['buy', 'service', 'once', 'repeats'] as const;
export type Type = (typeof TYPES)[number];

export const TYPE_NAMES: Record<Type, string> = {
  buy: 'To buy',
  service: 'Now and then',
  once: 'Once',
  repeats: 'Repeats',
};

/** Until someone says what an Item is, it is spoken of as something to order, so it is shown as that. */
export function typeOf(thing: Pick<Item, 'kind' | 'oneOff'> | Pick<Routine, 'parts'>): Type {
  if ('parts' in thing) return 'repeats';
  if (isOneOff(thing)) return 'once';
  return thing.kind === 'service' ? 'service' : 'buy';
}
