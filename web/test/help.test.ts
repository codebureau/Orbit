import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { helpFor } from '../src/help.ts';

const everything = helpFor({ mayChange: true, others: true });
const useOnly = helpFor({ mayChange: false, others: true });
const alone = helpFor({ mayChange: true, others: false });
const titles = (pages: typeof everything) => pages.map(({ title }) => title);

const app = ['web/src', 'shared/src']
  .flatMap((folder) =>
    readdirSync(folder)
      .filter((file) => /\.tsx?$/.test(file) && file !== 'help.ts')
      .map((file) => readFileSync(`${folder}/${file}`, 'utf8')),
  )
  .join('\n');
/** On the screen: a whole string, or all of the text in a tag, but not only a word in a comment. */
function isOnScreen(name: string) {
  const words = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(['"\`]${words}['"\`]|>\\s*${words}\\s*<|^\\s+${words}$)`, 'm').test(app);
}

test('every name the help gives is on the screen as written', () => {
  const said = [...everything, ...useOnly].flatMap(({ says }) => says);
  for (const one of said) expect(one.split('*').length % 2, one).toBe(1);
  const names = [...new Set(said.flatMap((one) => one.split('*').filter((_, at) => at % 2)))];
  expect(names.length).toBeGreaterThan(20);
  expect(names.filter((name) => !isOnScreen(name))).toEqual([]);
  expect(isOnScreen('Something I bought')).toBe(false);
});

test('someone who can only use things is not told how to do what they can’t', () => {
  expect(titles(useOnly)).toEqual([
    'Say what’s running low',
    'Use an email',
    'Read the colours and order',
    'Fit more on the screen',
    'Change or correct things',
    'Find things and use Topics',
    'Look back at how things are going',
    'Get reminders',
    'Use it without a connection',
  ]);
  expect(JSON.stringify(useOnly)).not.toMatch(/pencil|\*Add\*|\*Remove\*|type its name/);
  expect(JSON.stringify(everything)).not.toContain('but not add to it');
});

test('other people are left out until there are some, but for how to invite them', () => {
  expect(titles(everything)).toContain('Share out who does what');
  expect(titles(alone)).not.toContain('Share out who does what');
  expect(titles(alone)).not.toContain('Keep something to yourself');
  expect(titles(alone)).toContain('Invite someone');
  expect(JSON.stringify(alone)).not.toContain('other people');
});
