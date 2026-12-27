import { expect, test } from 'vitest';
import { cleanName, sameName } from '../src/names.ts';

test('names are tidied, and one with nothing to see is no name', () => {
  expect(cleanName('  Tea \t bags\n')).toBe('Tea bags');
  expect(cleanName('👩‍👧 snacks')).toBe('👩‍👧 snacks');
  for (const blank of ['', '  ', '\u200b', '\u0007']) expect(cleanName(blank)).toBe('');
});

test('the same name typed differently is the same thing', () => {
  expect(sameName('Café beans', 'CAFE\u0301  beans ')).toBe(true);
  expect(sameName('Tea', 'Teas')).toBe(false);
});
