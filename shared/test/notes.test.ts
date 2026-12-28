import { expect, test } from 'vitest';
import { cleanNote, noteLine, noteParts, shortNote } from '../src/notes.ts';

test('a note keeps its lines, and nothing that can’t be seen', () => {
  expect(cleanNote('  The  unscented\tone \r\n\r\n\n\nTwo\u0000bags ')).toBe(
    'The unscented one\n\nTwo bags',
  );
  expect(cleanNote(' \n\u200b ')).toBe('');
});

test.each([
  ['From https://www.example.com/tea?a=1.', 'https://www.example.com/tea?a=1', 'example.com'],
  ['(see www.example.com/tea)', 'https://www.example.com/tea', 'example.com'],
  ['https://example.com/tea_(green) is it', 'https://example.com/tea_(green)', 'example.com'],
  ['HTTPS://EXAMPLE.COM', 'https://example.com/', 'example.com'],
])('the address in “%s” can be tapped', (note, href, text) => {
  expect(noteParts(note).filter((part) => part.href)).toEqual([{ text, href }]);
});

test.each([
  'javascript:alert(1)',
  'data:text/html,hi',
  'mailto:alex@example.com',
  'https://',
  'http://[bad',
  'https://example.com@example.net/',
  'awww.sweet',
])('“%s” stays as words', (note) => {
  expect(
    noteParts(note)
      .map(({ text }) => text)
      .join(''),
  ).toBe(note);
  expect(noteParts(note).some(({ href }) => href)).toBe(false);
});

test('a long note is cut between words, after two lines, and never inside an address', () => {
  expect(shortNote('Fits the hall light only')).toEqual({
    parts: [{ text: 'Fits the hall light only' }],
    more: false,
  });
  const long = noteLine('word '.repeat(60).trim());
  expect(long).toMatch(/word…$/);
  expect(long.length).toBeLessThanOrEqual(91);
  expect(noteLine('x'.repeat(200)).length).toBeLessThanOrEqual(91);
  // Never half a character.
  expect(noteLine(`${'x'.repeat(89)}😀 and more`)).not.toMatch(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/,
  );

  expect(shortNote('One\nTwo\nThree')).toEqual({
    parts: [{ text: 'One\nTwo' }, { text: '…' }],
    more: true,
  });
  const before = 'x '.repeat(42);
  expect(shortNote(`${before}https://example.com/tea`).parts).toEqual([
    { text: before },
    { text: '…' },
  ]);
  // A long address is short to read, so it needs no cutting.
  expect(shortNote(`https://example.com/${'a'.repeat(200)}`).more).toBe(false);
});
