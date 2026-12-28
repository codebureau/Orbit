import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { around, orbit as orbitOf, overlaps, RINGS, SKY } from '../src/orbit.ts';
import type { Routine } from '../src/routines.ts';

const today = '2026-03-02';
const item = (name: string, changes: Partial<Item> = {}): Item => ({
  id: name,
  name,
  leadDays: 3,
  usualDays: 7,
  kind: null,
  orderLasts: 35,
  pack: null,
  packs: null,
  supply: null,
  low: null,
  order: null,
  ...changes,
});
const orbit = (items: Item[], keep?: string, routines: Routine[] = [], minutes = 9 * 60) =>
  orbitOf({ items, routines }, { today, minutes }, keep);
const low = (lastsDays: number) => ({ low: { id: 'low', noticedOn: today, lastsDays } });
const ordered = (expectedOn: string | null) => ({
  order: { id: 'order', orderedOn: today, expectedOn },
});
const rings = (...items: Item[]) =>
  Object.fromEntries(orbit(items).planets.map(({ name, ring }) => [name, ring]));

test('things are closer as they become urgent', () => {
  expect(
    rings(
      item('overdue', low(0)),
      item('last day', low(3)),
      item('tomorrow', low(4)),
      item('sixth day', low(9)),
      item('a week', low(10)),
      item('estimated soon', { supply: { on: today, left: 5, orders: 0 } }),
      item('estimated later', { supply: { on: today, left: 60, orders: 0 } }),
      item('unknown'),
    ),
  ).toEqual({
    overdue: 0,
    'last day': 0,
    tomorrow: 1,
    'sixth day': 1,
    'a week': 2,
    'estimated soon': 1,
    'estimated later': 2,
    unknown: 2,
  });
});

test('something on its way is as close as the day it should come', () => {
  expect(
    rings(
      item('here today', ordered(today)),
      item('from its Lead time', ordered(null)),
      item('later', ordered('2026-03-20')),
      item('no idea', { ...ordered(null), leadDays: null }),
    ),
  ).toEqual({ 'here today': 0, 'from its Lead time': 1, later: 2, 'no idea': 2 });
});

test('the most urgent come first, and what does not fit is counted', () => {
  const many = Array.from({ length: 6 }, (_, i) => item(`${i}`, low(i)));
  const { planets, more } = orbit([...many].reverse());
  // 0 to 3 days are for today, which has room for three.
  expect(planets.map((planet) => planet.name)).toEqual(['0', '1', '2', '4', '5']);
  expect(more).toBe(1);
  const quiet = Array.from({ length: 10 }, (_, i) => item(`${i}`));
  expect(orbit(quiet)).toMatchObject({ more: 5 });
  const names = (keep?: string) => orbit(quiet, keep).planets.map((planet) => planet.name);
  expect(names()).toEqual(['0', '1', '2', '3', '4']);
  // Except the one someone is looking at, which never vanishes.
  expect(names('8')).toEqual(['0', '1', '2', '3', '8']);
  expect(names('1')).toEqual(names());
  const coming = item('coming', { ...ordered(null), leadDays: null });
  expect(orbit([...quiet, coming]).planets[0]?.name).toBe('coming');
  expect(orbit([])).toEqual({ planets: [], more: 0 });
});

test('names stay on the screen, and an ordinary household’s never cover each other', () => {
  for (let near = 0; near <= 2; near += 1) {
    for (let week = 0; week <= 3; week += 1) {
      for (let far = 0; far <= 7; far += 1) {
        const items = [
          ...Array.from({ length: near }, (_, i) => item(`near ${i}`, low(3))),
          ...Array.from({ length: week }, (_, i) => item(`week ${i}`, low(5))),
          ...Array.from({ length: far }, (_, i) => item(`far ${i}`)),
        ];
        const boxes = orbit(items).planets.map((planet) => around(planet, RINGS[planet.ring].dot));
        for (const [index, one] of boxes.entries()) {
          const where = `${near} ${week} ${far}`;
          expect(one.left, where).toBeGreaterThanOrEqual(0);
          expect(one.right, where).toBeLessThanOrEqual(SKY.width);
          expect(one.bottom, where).toBeLessThanOrEqual(SKY.height);
          if (near + week + far <= 8) {
            expect(overlaps(one, boxes.slice(0, index)), where).toBeLessThan(250);
          }
        }
      }
    }
  }
});

test('a Routine comes closer as its day does, and is home from when it is first brought up', () => {
  const routine = (startsOn: string, changes: Partial<Routine> = {}): Routine => ({
    id: startsOn,
    name: startsOn,
    parts: [{ id: 'p', name: null, every: 4, unit: 'week', startsOn, until: null }],
    remind: null,
    cutOff: '10:00',
    done: [],
    ...changes,
  });
  const ring = (one: Routine, minutes?: number) =>
    orbit([], undefined, [one], minutes).planets.map((planet) => planet.ring);
  expect(ring(routine(today))).toEqual([0]);
  expect(ring(routine(today), 10 * 60)).toEqual([2]); // Its Cut-off has passed, so the next.
  expect(ring(routine(today, { done: [today] }))).toEqual([2]);
  expect(ring(routine('2026-03-03'))).toEqual([1]);
  expect(ring(routine('2026-03-03', { remind: { daysBefore: 1, at: '19:00' } }))).toEqual([0]);
  expect(ring(routine('2026-03-08'))).toEqual([1]);
  expect(ring(routine('2026-03-09'))).toEqual([2]);
  expect(ring(routine(today, { parts: [] }))).toEqual([2]);
  // Among the Items, in order.
  const mixed = orbit([item('Tea', low(5))], undefined, [
    routine('2026-03-03'),
    routine('2026-03-05'),
  ]);
  expect(mixed.planets.map(({ name }) => name)).toEqual(['2026-03-03', 'Tea', '2026-03-05']);
  expect(mixed.more).toBe(0);
});
