import type { Everything, Item } from './api.ts';
import { type Clock, type DateOnly, daysFrom } from './dates.ts';
import { expectedOn } from './onItsWay.ts';
import { dueNow, type Routine, upNext } from './routines.ts';
import { attention, isOneOff, oneOffBy, runsOutOn } from './supply.ts';

/** How close to home something is. The rings are Today, This week and Later. */
export type Ring = 0 | 1 | 2;

/** More than this on a ring can't be read, so the rest are left to Everything. */
const MOST: Record<Ring, number> = { 0: 3, 1: 4, 2: 5 };

/** The size the layout is worked out for. The screen stretches it to fit. */
export const SKY = { width: 360, height: 440 };
export const RINGS: Record<Ring, { x: number; y: number; dot: number }> = {
  0: { x: 70, y: 84, dot: 44 },
  1: { x: 104, y: 132, dot: 34 },
  2: { x: 136, y: 174, dot: 24 },
};
/** Its moon goes behind any name it meets. */
const HOME = 48;
const NAME = { width: 88, height: 32 };
const TURNS = 48;
/** Goes over the whole sky this many times, moving each planet to its best place. */
const PASSES = 8;

/** One or the other. */
type Thing = { item: Item; routine?: undefined } | { routine: Routine; item?: undefined };

export type Planet = Thing & {
  id: string;
  name: string;
  ring: Ring;
  /** From the top left, in the units of SKY. */
  x: number;
  y: number;
};

function when(item: Item, today: DateOnly): DateOnly | undefined {
  if (item.order) return expectedOn({ order: item.order, leadDays: item.leadDays });
  const advice = attention(item, today);
  if (advice) return advice.actBy ?? advice.neededBy;
  return (isOneOff(item) ? oneOffBy(item) : runsOutOn(item)) ?? undefined;
}

function ringOf(item: Item, today: DateOnly): Ring {
  const day = when(item, today);
  if (!day || (!item.order && !attention(item, today))) return 2;
  const days = daysFrom(today, day);
  if (days <= 0) return 0;
  return days < 7 ? 1 : 2;
}

/** Today from when it is first brought up, which can be the day before. */
function whereRoutine(routine: Routine, clock: Clock): { ring: Ring; day: DateOnly } {
  const now = dueNow(routine, clock);
  if (now) return { ring: 0, day: now.on };
  const day = upNext(routine, clock)?.on;
  if (!day) return { ring: 2, day: '9999' };
  return { ring: daysFrom(clock.today, day) < 7 ? 1 : 2, day };
}

/**
 * Everything circling home, the most urgent first, placed so names don't cover each other. `keep` is
 * the one someone is looking at, which is shown however full its ring is.
 */
export function orbit(
  { items, routines }: Everything,
  clock: Clock,
  keep?: string,
): { planets: Planet[]; more: number } {
  const { today } = clock;
  const all = [
    ...items.map((item) => ({
      item,
      id: item.id,
      name: item.name,
      ring: ringOf(item, today),
      day: when(item, today) ?? (item.order ? '9998' : '9999'),
    })),
    ...routines.map((routine) => ({
      routine,
      id: routine.id,
      name: routine.name,
      ...whereRoutine(routine, clock),
    })),
  ].sort((a, b) => a.ring - b.ring || a.day.localeCompare(b.day));
  const planets: Planet[] = [];
  const fixed: Box[] = [
    box(SKY.width / 2, SKY.height / 2, HOME, HOME),
    // Each ring's own name, at its top.
    ...([0, 1, 2] as const).map((ring) =>
      box(SKY.width / 2, SKY.height / 2 - RINGS[ring].y, 70, 20),
    ),
  ];
  const taken = [...fixed];
  for (const ring of [0, 1, 2] as const) {
    const every = all.filter((one) => one.ring === ring);
    const here = every.slice(0, MOST[ring]);
    const left = every.slice(MOST[ring]).find(({ id }) => id === keep);
    if (left) here.splice(-1, 1, left);
    let best: { cost: number; places: Place[] } | undefined;
    for (let turn = 0; turn < TURNS && here.length > 0; turn += 1) {
      const places = here.map((_, index) => at(ring, (index + turn / TURNS) / here.length));
      const boxes = places.map((place) => around(place, RINGS[ring].dot));
      const cost = boxes.reduce(
        (sum, one, index) =>
          sum + outside(one) + overlaps(one, [...taken, ...boxes.slice(0, index)]),
        0,
      );
      if (!best || cost < best.cost) best = { cost, places };
    }
    for (const [index, place] of (best?.places ?? []).entries()) {
      const one = here[index];
      if (!one) continue;
      const { day, ...thing } = one;
      planets.push({ ...thing, ...place });
      taken.push(around(place, RINGS[ring].dot));
    }
  }
  settle(planets, fixed);
  return { planets, more: all.length - planets.length };
}

/** Moves each planet along its own ring, away from whatever its name still covers. */
function settle(planets: Planet[], fixed: Box[]): void {
  for (let pass = 0; pass < PASSES; pass += 1) {
    let moved = false;
    for (const planet of planets) {
      const { dot } = RINGS[planet.ring];
      const others = planets
        .filter((other) => other !== planet)
        .map((other) => around(other, RINGS[other.ring].dot));
      const cost = (place: Place) => {
        const one = around(place, dot);
        return outside(one) + overlaps(one, [...fixed, ...others]);
      };
      let least = cost(planet);
      for (let turn = 0; turn < TURNS && least > 0; turn += 1) {
        const place = at(planet.ring, turn / TURNS);
        if (cost(place) >= least) continue;
        least = cost(place);
        Object.assign(planet, place);
        moved = true;
      }
    }
    if (!moved) return;
  }
}

interface Place {
  x: number;
  y: number;
}
interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** A point part of the way round a ring. */
function at(ring: Ring, part: number): Place {
  const angle = part * 2 * Math.PI;
  return {
    x: SKY.width / 2 + RINGS[ring].x * Math.cos(angle),
    y: SKY.height / 2 + RINGS[ring].y * Math.sin(angle),
  };
}

const box = (x: number, y: number, width: number, height: number): Box => ({
  left: x - width / 2,
  right: x + width / 2,
  top: y - height / 2,
  bottom: y + height / 2,
});

/** A planet with its name underneath. */
export function around({ x, y }: Place, dot: number): Box {
  return { ...box(x, y, NAME.width, dot), bottom: y + dot / 2 + NAME.height };
}

export function overlaps(one: Box, others: Box[]): number {
  return others.reduce((sum, other) => {
    const across = Math.min(one.right, other.right) - Math.max(one.left, other.left);
    const down = Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top);
    return sum + (across > 0 && down > 0 ? across * down : 0);
  }, 0);
}

/** Off the edge is worse than touching. */
const outside = ({ left, right, top, bottom }: Box) =>
  1000 *
  (Math.max(0, -left) +
    Math.max(0, right - SKY.width) +
    Math.max(0, -top) +
    Math.max(0, bottom - SKY.height));
