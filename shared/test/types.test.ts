import { expect, test } from 'vitest';
import type { Part } from '../src/routines.ts';
import { typeName, typeOf } from '../src/types.ts';

const item = { kind: null, orderLasts: null };
const service = { kind: 'service', orderLasts: null } as const;
const parts = (...each: [number, Part['unit']][]) => ({
  parts: each.map(([every, unit]) => ({ every, unit })),
});

test('everything has one type, and an Item nobody has described is something to buy', () => {
  expect(typeOf(item)).toBe('buy');
  expect(typeOf({ ...item, kind: 'buy' })).toBe('buy');
  expect(typeOf({ ...service, oneOff: 1 })).toBe('once');
  expect(typeOf(service)).toBe('repeats');
  expect(typeOf({ parts: [] })).toBe('repeats');
});

test('what repeats says how often, if that is known and always the same', () => {
  expect(typeName({ kind: 'buy', orderLasts: 35 })).toBe('To buy');
  expect(typeName({ ...service, orderLasts: 84, oneOff: 1 })).toBe('Once');
  expect(typeName(service)).toBe('Repeats');
  expect(typeName({ ...service, orderLasts: 84 })).toBe('Repeats every 12 weeks');
  expect(typeName({ ...service, orderLasts: 365 })).toBe('Repeats every year');
  expect(typeName(parts([1, 'week']))).toBe('Repeats every week');
  expect(typeName(parts([1, 'month'], [1, 'month']))).toBe('Repeats every month');
  expect(typeName(parts([1, 'week'], [2, 'week']))).toBe('Repeats');
  expect(typeName(parts())).toBe('Repeats');
});
