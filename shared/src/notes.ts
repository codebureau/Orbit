/** Room for a few sentences. Anything longer would hide what matters. */
export const NOTE_LENGTH = 500;
/** What fits on a card without making it long. */
const SHORT_LENGTH = 90;
const SHORT_LINES = 2;

/** A note as it should be kept, or '' if there is nothing to see in it. Lines stay as typed. */
export function cleanNote(note: string): string {
  const clean = note
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+|(?!\n)\p{Cc}/gu, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(clean) ? clean : '';
}

/** Words, or a web address to tap. */
export type NotePart = { text: string; href?: string };

/** Only web addresses, so a note can never do anything but open a page. */
function link(found: string): NotePart {
  try {
    const url = new URL(/^www\./i.test(found) ? `https://${found}` : found);
    // A sign-in name before the address can make it look like somewhere else.
    if (!url.username && !url.password) {
      return { text: url.hostname.replace(/^www\./, ''), href: url.href };
    }
  } catch {
    // Not an address after all.
  }
  return { text: found };
}

export function noteParts(note: string): NotePart[] {
  const parts: NotePart[] = [];
  let from = 0;
  for (const match of note.matchAll(/(?<![\p{L}\p{N}])(?:https?:\/\/|www\.)[^\s<>"“”]+/giu)) {
    // What ends the sentence isn't part of it, nor is a bracket opened before it.
    let found = match[0].replace(/[.,;:!?'’…]+$/u, '');
    if (found.endsWith(')') && !found.includes('(')) found = found.replace(/[).,;:!?]+$/, '');
    if (match.index > from) parts.push({ text: note.slice(from, match.index) });
    parts.push(link(found));
    from = match.index + found.length;
  }
  if (from < note.length) parts.push({ text: note.slice(from) });
  return parts;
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
      const cut =
        words.length <= left ? words : [...part.text.slice(0, left)].slice(0, -1).join('');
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
