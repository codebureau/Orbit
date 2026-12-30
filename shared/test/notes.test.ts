import { expect, test } from 'vitest';
import {
  checkNote,
  cleanNote,
  mentioned,
  mentionsUnseen,
  noteLine,
  noteParts,
  shortNote,
} from '../src/notes.ts';

test('a note keeps its lines, and nothing that can’t be seen', () => {
  expect(cleanNote('  The  unscented\tone \r\n\r\n\n\nTwo\u0000bags ')).toBe(
    'The unscented one\n\nTwo bags',
  );
  expect(cleanNote(' \n\u200b ')).toBe('');
});

test('one too long is refused at once, however long, and cleaning again changes nothing', () => {
  expect(checkNote(null)).toBe(null);
  expect(checkNote(' \n ')).toBe(null);
  expect(checkNote('x'.repeat(500))).toHaveLength(500);
  // One character typed, two kept.
  for (const wrong of ['x'.repeat(501), '\u09df'.repeat(300), 5]) {
    expect(checkNote(wrong)).toBeUndefined();
  }
  const began = performance.now();
  expect(checkNote(`a${'\x7f'.repeat(900_000)}a`)).toBeUndefined();
  cleanNote(`a${'\x7f'.repeat(100_000)}a`);
  expect(performance.now() - began).toBeLessThan(500);
  expect(cleanNote(cleanNote('a \0 b'))).toBe(cleanNote('a \0 b'));
});

const SITE = 'https://example.com';
test.each([
  ['From https://www.example.com/tea?a=1.', ['https://www.example.com/tea?a=1']],
  ['(see www.example.com/tea)', ['https://www.example.com/tea']],
  [`${SITE}/tea_(green) is it`, [`${SITE}/tea_(green)`]],
  [`(see ${SITE}/tea_(green)).`, [`${SITE}/tea_(green)`]],
  [`[${SITE}/tea] *${SITE}/a*`, [`${SITE}/tea`, `${SITE}/a`]],
  [`「${SITE}/tea」、${SITE}。次`, [`${SITE}/tea`, `${SITE}/`]],
  [`${SITE}/a,https://example.net/b`, [`${SITE}/a`, 'https://example.net/b']],
  ['HTTPS://EXAMPLE.COM', [`${SITE}/`]],
  ['Try example.com/tea, not and/or 9.5/10', [`${SITE}/tea`]],
])('the addresses in “%s” can be tapped', (note, hrefs) => {
  const parts = noteParts(note);
  expect(parts.flatMap(({ href }) => href ?? [])).toEqual(hrefs);
});

test('an address says which page it is, without taking much room', () => {
  const text = (note: string) => noteParts(note)[0]?.text;
  expect(text('https://www.example.com/')).toBe('example.com');
  expect(text('www.example.com/tea')).toBe('example.com/tea');
  expect(text('https://www.com/x')).toBe('www.com/x');
  expect(text(`${SITE}/${'a'.repeat(99)}`)).toBe(`example.com/${'a'.repeat(20)}…`);
});

test.each([
  'javascript:alert(1)',
  'data:text/html,hi',
  'mailto:alex@example.com',
  'https://',
  'http://[bad',
  'https://example.com@example.net/',
  'awww.sweet',
  'alex@example.com/x',
  'javascript://example.com/%0aalert(1)',
  'www.',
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
  const family = '👨‍👩‍👧';
  expect(noteLine(`${'x'.repeat(88)}${family}${family}`)).toBe(`${'x'.repeat(88)}…`);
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

test('a name counts as mentioned only as words of its own', () => {
  const [kim, jo, joAnn, bo, anne] = ['Kim', 'Jo', 'Jo Ann', 'Bo (work)', 'Anne-Marie / É'].map(
    (name) => ({ name }),
  );
  const people = [kim, jo, joAnn, bo, anne] as { name: string }[];
  for (const [note, found] of [
    ['Ask kim first', [kim]],
    ['Kim’s key, or KIM.', [kim]],
    ['Kimchi, and the skim one', []],
    ['See example.com/kim or www.kim.example', []],
    ['Jo  Ann has it', [joAnn]],
    ['Jo and Jo\nAnn', [jo, joAnn]],
    ['For Bo (work)', [bo]],
    ['For Bo', []],
    ['With anne-marie / é.', [anne]],
    ['', []],
  ] as const) {
    expect(mentioned(note, people), note).toEqual(found);
  }
});

test('only who can’t see it is asked about, once, of someone who can share it', () => {
  const [alex, sam] = [
    { id: 'alex', name: 'Alex' },
    { id: 'sam', name: 'Sam' },
  ];
  const kim = { id: 'kim', name: 'Kim', seesSome: true as const };
  const pat = { id: 'pat', name: 'Pat', seesSome: true as const };
  const all = { people: [alex, sam, kim, pat] };
  const ask = (note: string | null, was: string | null = null, thing = {}, me = 'alex') =>
    mentionsUnseen({ was, note }, thing, all, me).map(({ id }) => id);
  expect(ask('Kim, Sam and Pat know where')).toEqual(['kim', 'pat']);
  expect(ask('Kim knows', null, { seenBy: ['kim'] })).toEqual([]);
  expect(ask('Kim knows where', 'Kim knows')).toEqual([]);
  expect(ask('Kim or Pat knows', 'Kim knows')).toEqual(['pat']);
  expect(ask('Kim knows', null, { justMe: true })).toEqual([]);
  expect(ask('Kim knows', null, {}, 'pat')).toEqual([]);
  expect(ask(null, 'Kim knows')).toEqual([]);
});
