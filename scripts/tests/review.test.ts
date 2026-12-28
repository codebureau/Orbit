import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { howToTest, prepareSlot } from '../review.ts';
import { must } from '../shell.ts';

let dir: string;
let repo: string;
const git = (cwd: string, ...args: string[]) =>
  must(['git', '-c', 'user.name=Alex', '-c', 'user.email=alex@example.com', ...args], { cwd });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orbit-'));
  repo = join(dir, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'Start');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('the review copy is made once, separate from the main folder', () => {
  const slot = join(dir, 'slot');
  prepareSlot(repo, slot);
  prepareSlot(repo, slot);
  expect(git(slot, 'rev-parse', 'HEAD')).toBe(git(repo, 'rev-parse', 'HEAD'));
});

test('a folder somebody may be working in is refused', () => {
  const working = join(dir, 'working');
  git(repo, 'worktree', 'add', '-q', '-b', 'mine', working);
  expect(() => prepareSlot(repo, working)).toThrow(/branch checked out/);
  expect(() => prepareSlot(repo, repo)).toThrow(/not a review copy/);
  expect(() => prepareSlot(working, repo)).toThrow(/not a review copy/);
  git(working, 'checkout', '-q', '--detach');
  expect(() => prepareSlot(working, working)).toThrow(/not a review copy/);
  const other = join(dir, 'other');
  mkdirSync(other);
  writeFileSync(join(other, 'notes.txt'), 'Mine');
  expect(() => prepareSlot(repo, other)).toThrow(/not a review copy/);
});

test('it shows only the How to test section', () => {
  const body =
    'Intro\r\n\r\n## How to test\r\n\r\n1. Run\r\n```\r\n# not a heading\r\n```\r\n\r\n## Checks\r\nNo';
  expect(howToTest(body)).toBe('1. Run\n```\n# not a heading\n```');
  expect(() => howToTest('## How to test\n<!-- fill in -->\n## Checks')).toThrow(/How to test/);
  expect(() => howToTest('Nothing')).toThrow(/How to test/);
});
