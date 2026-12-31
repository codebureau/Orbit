import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { PAGES, type Page } from '../../web/src/help.ts';
import { site, whoFor } from '../site/page.ts';
import { PICTURES } from '../site/pictures.ts';

const css = readFileSync('scripts/site/site.css', 'utf8');
const pictures = Object.fromEntries(PICTURES.map(({ id, says }) => [id, says]));
const made = site({ pages: PAGES, pictures, css, version: 'v1.2.3' });
/** As it reads, without the tags. */
const words = made
  .replace(/<style>[\s\S]*<\/style>/, '')
  .replace(/<[^>]*>/g, '')
  .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
const page = (extra: Partial<Page>): Page => ({
  id: 'one',
  title: 'One',
  says: ['Words'],
  ...extra,
});
const only = (extra: Partial<Page>) =>
  site({ pages: [page(extra)], pictures: {}, css: '', version: 'v1' });

test('everything the help says is on the site, once, with a way to it', () => {
  expect(PAGES.length).toBeGreaterThan(10);
  expect(new Set(PAGES.map(({ id }) => id)).size).toBe(PAGES.length);
  for (const { id, title, says } of PAGES) {
    expect(made.split(`<section id="${id}"`)).toHaveLength(2);
    expect(made).toContain(`<li><a href="#${id}">`);
    expect(words).toContain(title);
    for (const one of says) {
      expect(words).toContain((typeof one === 'string' ? one : one.say).replaceAll('*', ''));
    }
  }
  expect(words).toContain('Orbit v1.2.3.');
});

test('it says who something is for, unless it is everyone', () => {
  expect(whoFor(undefined)).toBe('');
  expect(whoFor(() => true)).toBe('');
  expect(whoFor(({ mayChange }) => mayChange)).toBe('If you can add and change things');
  expect(whoFor(({ mayChange }) => !mayChange)).toBe('If you can only use things');
  expect(whoFor(({ others }) => others)).toBe('If someone else is in your home too');
  expect(whoFor(({ mayChange, others }) => mayChange && others)).toBe(
    'If you can add and change things, and someone else is in your home too',
  );
  // Every condition in the help can be put into words.
  for (const { for: is, says } of PAGES) {
    for (const one of [is, ...says.map((say) => (typeof say === 'string' ? undefined : say.for))]) {
      if (one) expect(whoFor(one)).not.toBe('');
    }
  }
});

test('names on the screen stand out, and nothing in the words is taken for a tag', () => {
  const html = only({ title: 'A & B', says: ['Tap *Add <now>* "here"'] });
  expect(html).toContain('A &#38; B');
  expect(html).toContain('<p>Tap <strong>Add &#60;now&#62;</strong> &#34;here&#34;</p>');
});

test('each picture belongs to a page, in light and dark, and says what it shows', () => {
  for (const { id, says } of PICTURES) {
    expect(says.length).toBeGreaterThan(20);
    expect(made).toContain(`srcset="pictures/${id}-dark.png"`);
    expect(made).toContain(`src="pictures/${id}-light.png" alt="${says}"`);
  }
  expect(() =>
    site({ pages: [page({})], pictures: { gone: 'A picture' }, css: '', version: 'v1' }),
  ).toThrow('gone');
});

test('nothing is loaded from anywhere else', () => {
  expect([...made.matchAll(/(?:src|srcset|href)="(https?:[^"]*)"/g)].map(([, to]) => to)).toEqual([
    'https://github.com/codebureau/Orbit',
  ]);
  expect(made).not.toMatch(/<script|url\(|@import/);
});
