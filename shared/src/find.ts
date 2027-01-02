import type { Item } from './api.ts';
import { bareEmoji, plainName } from './emoji.ts';
import { fromWords } from './past.ts';
import type { Routine } from './routines.ts';
import { sentence } from './runningLow.ts';
import { otherProducts } from './usual.ts';

/** Room for about two lines on a small phone. */
const MOST_SHOWN = 80;
/** How much of what comes before the word is kept, so it makes sense. */
const BEFORE = 24;

/** One character for each, so a place in one is the same place in the other. */
const plain = (text: string) =>
  [...text.normalize('NFC')]
    .map((one) => {
      if (one === '’') return "'";
      const bare = one.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
      return bare.length === one.length ? bare : one;
    })
    .join('');

/** What is kept about it in words, likeliest first. */
function kept(thing: Item | Routine, topic = ''): string[] {
  const note = [...(thing.note ?? '').split('\n'), topic];
  const now = <T extends { until: string | null }>(all: T[] = []) => all.filter((it) => !it.until);
  if ('parts' in thing) {
    const parts = now(thing.parts).map(({ name }) => name);
    const whose = now(thing.portions).map(({ name }) => name);
    return [...note, listed(parts), listed(whose)];
  }
  const orders = [...(thing.order ? [thing.order] : []), ...(thing.past ?? [])];
  const from = new Set(orders.map(({ supplier }) => sentence(fromWords(supplier, thing.kind))));
  const others = otherProducts(thing).map(({ name }) => name);
  return [...note, thing.product ?? '', thing.pack ?? '', ...others, ...from];
}

const listed = (names: (string | null)[]) =>
  sentence([...new Set(names.filter((name) => name !== null))].join(', '));

/**
 * Whether every one of `words` is in what is kept about it, however it is typed. If its name alone
 * doesn't say why, `because` is the line that does.
 */
export function found(
  thing: Item | Routine,
  words: string,
  topic?: string,
): { because?: string } | undefined {
  // An emoji finds what has it, but what hasn't is still found by the rest.
  const typed = plain(bareEmoji(words)).split(/\s+/).filter(Boolean);
  const spoken = plain(plainName(words)).split(/\s+/).filter(Boolean);
  const name = plain(bareEmoji(`${thing.emoji ?? ''} ${thing.name}`));
  const wanted = typed.every((word) => name.includes(word)) ? typed : spoken;
  const missing = wanted.filter((word) => !name.includes(word));
  if (missing.length === 0) return {};
  const lines = kept(thing, topic).map((line) => line.trim());
  const all = lines.map(plain);
  if (!missing.every((word) => all.some((line) => line.includes(word)))) return undefined;
  // The one that says most of it.
  const says = (line: string) => missing.filter((word) => line.includes(word)).length;
  const best = all.reduce(
    (top, line, index) => (says(line) > says(all[top] ?? '') ? index : top),
    0,
  );
  const first = Math.min(
    ...missing.map((word) => all[best]?.indexOf(word) ?? -1).filter((at) => at >= 0),
  );
  // Counted as people do, because an emoji takes two places.
  const at = [...(all[best] ?? '').slice(0, first)].length;
  return { because: around(lines[best] ?? '', at) };
}

/** The part of a long line that has it, cut between words. */
function around(line: string, at: number): string {
  const all = [...line.normalize('NFC')];
  if (all.length <= MOST_SHOWN) return line;
  const from = at <= BEFORE ? 0 : all.indexOf(' ', at - BEFORE) + 1;
  // One long word, such as an address, has nowhere to cut.
  const start = from > at || (from === 0 && at > BEFORE) ? at : from;
  const rest = all.slice(start, start + MOST_SHOWN).join('');
  const more = start + MOST_SHOWN < all.length;
  return `${start > 0 ? '… ' : ''}${more ? `${rest.replace(/\s+\S*$/, '')} …` : rest}`;
}
