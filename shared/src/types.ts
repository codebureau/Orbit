import type { Item } from './api.ts';
import { everyName, type Routine } from './routines.ts';
import { duration } from './runningLow.ts';
import { isOneOff } from './supply.ts';

/** What someone does about a thing. A new one also needs a symbol, in `web/src/Glyph.tsx`. */
export const TYPES = ['buy', 'once', 'repeats'] as const;
export type Type = (typeof TYPES)[number];

export const TYPE_NAMES: Record<Type, string> = {
  buy: 'To buy',
  once: 'Once',
  repeats: 'Repeats',
};

type Thing =
  | Pick<Item, 'kind' | 'oneOff' | 'orderLasts'>
  | { parts: Pick<Routine['parts'][number], 'every' | 'unit'>[] };

/**
 * Until someone says what an Item is, it is spoken of as something to order, so it is shown as that.
 * A Service and a Routine both come round. How each works out when is no help in telling things apart.
 */
export function typeOf(thing: Thing): Type {
  if ('parts' in thing) return 'repeats';
  if (isOneOff(thing)) return 'once';
  return thing.kind === 'service' ? 'repeats' : 'buy';
}

/** "To buy", or "Repeats every 12 weeks" where it is always the same and someone has said. */
export function typeName(thing: Thing): string {
  const type = typeOf(thing);
  const name = TYPE_NAMES[type];
  if (type !== 'repeats') return name;
  if (!('parts' in thing)) {
    return thing.orderLasts
      ? `${name} every ${duration(thing.orderLasts).replace(/^a /, '')}`
      : name;
  }
  const [often, ...others] = new Set(thing.parts.map(everyName));
  return often && others.length === 0 ? `${name} ${often.toLowerCase()}` : name;
}
