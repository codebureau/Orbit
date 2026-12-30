import type { Everything, Item, Person } from './api.ts';
import { cleanName } from './names.ts';
import type { Routine } from './routines.ts';

/** Room for a few sentences. Anything longer would hide what matters. */
export const NOTE_LENGTH = 500;
/** What fits on a card without making it long. */
const SHORT_LENGTH = 90;
const SHORT_LINES = 2;

/** What an address is shown as at most, so it can be told from another on the same site. */
const LINK_LENGTH = 32;

/** A note as it should be kept, or '' if there is nothing to see in it. Lines stay as typed. */
export function cleanNote(note: string): string {
  const clean = note
    .normalize('NFC')
    .split(/\r\n?|\n/)
    .map((line) => line.replace(/[\s\p{Cc}]+/gu, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(clean) ? clean : '';
}

/** As it should be kept, null if it is empty, or undefined if it is too long or isn't one. */
export function checkNote(value: unknown): string | null | undefined {
  if (value === null) return null;
  // Far too long isn't worth reading through.
  if (typeof value !== 'string' || value.length > 4 * NOTE_LENGTH) return undefined;
  const note = cleanNote(value);
  return note.length <= NOTE_LENGTH ? note || null : undefined;
}

/** Words, or a web address to tap. */
export type NotePart = { text: string; href?: string };

/** Only web addresses, so a note can never do anything but open a page. */
function link(found: string): NotePart {
  try {
    const url = new URL(/^https?:/i.test(found) ? found : `https://${found}`);
    // A sign-in name before the address can make it look like somewhere else.
    if (!url.username && !url.password) {
      const site = url.hostname.replace(/^www\.(?=.*\.)/, '');
      const text = `${site}${url.pathname}`.replace(/\/$/, '');
      // The site always shows whole, as that is what says where it goes.
      const most = Math.max(LINK_LENGTH, site.length);
      return { text: text.length > most ? `${text.slice(0, most)}…` : text, href: url.href };
    }
  } catch {
    // Not an address after all.
  }
  return { text: found };
}

/** Starts like one, or is a site and a page. It stops at a bracket or quote that could be around it. */
const ADDRESS =
  /(?<![\p{L}\p{N}@./:-])(?:https?:\/\/|www\.|(?:[a-z\d-]+\.)+[a-z]{2,}\/)(?:(?![,;](?:https?:|www\.))[^\s<>"“”«»[\]{}「」『』（）、。，])+/giu;

/** What ends the sentence isn't part of it, nor is a bracket that was opened before it. */
function ending(found: string): string {
  const cut = found.replace(/[.,;:!?'’…*]+$/u, '');
  const extra = cut.endsWith(')') && cut.split(')').length > cut.split('(').length;
  if (extra) return ending(cut.slice(0, -1));
  return cut;
}

export function noteParts(note: string): NotePart[] {
  const parts: NotePart[] = [];
  let from = 0;
  for (const match of note.matchAll(ADDRESS)) {
    const found = ending(match[0]);
    if (match.index > from) parts.push({ text: note.slice(from, match.index) });
    parts.push(link(found));
    from = match.index + found.length;
  }
  if (from < note.length) parts.push({ text: note.slice(from) });
  return parts;
}

/** The start of one long word, never cutting a letter or an emoji in two. */
function start(word: string, most: number): string {
  let kept = '';
  for (const { segment } of new Intl.Segmenter().segment(word)) {
    if (kept.length + segment.length > most) break;
    kept += segment;
  }
  return kept;
}

/** As much as fits on a card. `more` if that isn't all of it. An address is never cut. */
export function shortNote(note: string): { parts: NotePart[]; more: boolean } {
  const lines = note.split('\n');
  const kept: NotePart[] = [];
  let left = SHORT_LENGTH;
  for (const part of noteParts(lines.slice(0, SHORT_LINES).join('\n'))) {
    if (part.text.length <= left) {
      kept.push(part);
      left -= part.text.length;
      continue;
    }
    if (!part.href) {
      const words = part.text.slice(0, left + 1).replace(/\s+\S*$/u, '');
      // One long word has nowhere better to stop.
      const cut = words.length <= left ? words : start(part.text, left);
      kept.push({ text: cut });
    }
    kept.push({ text: '…' });
    return { parts: kept, more: true };
  }
  if (lines.length <= SHORT_LINES) return { parts: kept, more: false };
  return { parts: [...kept, { text: '…' }], more: true };
}

/** One line of it, for a list. */
export const noteLine = (note: string) =>
  shortNote(note.replace(/\n+/g, ' '))
    .parts.map(({ text }) => text)
    .join('');

/** Those whose name is in it as words of their own, whatever its capitals. An address doesn't count. */
export function mentioned<T extends Pick<Person, 'name'>>(note: string, people: T[]): T[] {
  let words = noteParts(note.normalize('NFC'))
    .map(({ text, href }) => (href ? ' ' : text))
    .join('');
  const found = new Set<T>();
  // Longest first, so that Jo isn't found in Jo Ann.
  for (const one of [...people].sort((a, b) => b.name.length - a.name.length)) {
    const name = cleanName(one.name)
      .split(' ')
      .map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'))
      .join('\\s+');
    const without = words.replace(
      new RegExp(`(?<![\\p{L}\\p{N}])${name}(?![\\p{L}\\p{N}])`, 'giu'),
      ' · ',
    );
    if (without !== words) found.add(one);
    words = without;
  }
  return people.filter((one) => found.has(one));
}

/**
 * Who a new Note mentions that can't see what it is on, for whoever wrote it to be asked about once. Only
 * someone who sees everything can share, and what is Just me was hidden on purpose.
 */
export function mentionsUnseen(
  { was, note }: { was: string | null; note: string | null },
  { seenBy = [], justMe }: Pick<Item | Routine, 'seenBy' | 'justMe'>,
  { people = [] }: Pick<Everything, 'people'>,
  me: string,
): Person[] {
  if (!note || justMe || people.some(({ id, seesSome }) => id === me && seesSome)) return [];
  const before = mentioned(was ?? '', people);
  return mentioned(note, people).filter(
    (one) => one.seesSome && !seenBy.includes(one.id) && !before.includes(one),
  );
}
