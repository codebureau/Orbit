import { expect, test } from 'vitest';
import { typeOf } from '../src/types.ts';

test('everything has one type, and an Item nobody has described is something to buy', () => {
  expect(typeOf({ kind: null })).toBe('buy');
  expect(typeOf({ kind: 'buy' })).toBe('buy');
  expect(typeOf({ kind: 'service' })).toBe('service');
  expect(typeOf({ kind: 'service', oneOff: 1 })).toBe('once');
  expect(typeOf({ parts: [] })).toBe('repeats');
});
