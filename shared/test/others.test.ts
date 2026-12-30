import { expect, test } from 'vitest';
import { dealtWith, givenTo, type How } from '../src/others.ts';

const did = (how: How, ...names: string[]) => names.map((name) => ({ name, how }));

test('what someone dealt with is said in one line while it fits', () => {
  expect(dealtWith('Sam', [])).toBeUndefined();
  expect(dealtWith('Sam', did('got', 'Tea'))?.title).toBe('Sam got Tea');
  expect(dealtWith('Sam', did('got', 'Tea', 'Soap', 'Foil'))?.title).toBe(
    'Sam got Tea, Soap and Foil',
  );
  const both = [...did('got', 'Tea'), ...did('did', 'Bins')];
  expect(dealtWith('Sam', both)?.title).toBe('Sam got Tea and did Bins');
  const three = [...did('got', 'Tea'), ...did('did', 'Bins'), ...did('got', 'Soap')];
  expect(dealtWith('Sam', three)).toEqual({
    title: 'Sam got Tea and Soap, and did Bins',
    body: '',
  });
  const each = [...did('got', 'Tea'), ...did('ordered', 'Soap'), ...did('did', 'Bins')];
  expect(dealtWith('Sam', each)?.title).toBe('Sam got Tea, ordered Soap and did Bins');
});

test('more than that is counted, and listed underneath', () => {
  const names = ['Tea', 'Soap', 'Foil', 'Twine', 'Candles', 'Ribbon', 'Sponges'];
  expect(dealtWith('Sam', [...did('got', ...names), ...did('did', 'Bins')])).toEqual({
    title: 'Sam dealt with 8 things',
    body: 'Got Tea, Soap, Foil, Twine, Candles and 2 more\nDid Bins',
  });
});

test('what was given says which are just this once', () => {
  const once = (name: string) => ({ name, once: true });
  const always = (name: string) => ({ name, once: false });
  expect(givenTo('Sam', [])).toBeUndefined();
  expect(givenTo('Sam', [always('Tea')])).toEqual({ title: 'Sam gave you Tea', body: '' });
  expect(givenTo('Sam', [once('Tea'), once('Bins')])).toEqual({
    title: 'Sam gave you Tea and Bins',
    body: 'Just this once.',
  });
  expect(givenTo('Sam', [always('Tea'), once('Bins')])?.body).toBe('Just this once: Bins.');
  expect(givenTo('Sam', ['Tea', 'Soap', 'Foil', 'Twine'].map(always))).toEqual({
    title: 'Sam gave you 4 things',
    body: 'Tea, Soap, Foil and Twine.',
  });
});
