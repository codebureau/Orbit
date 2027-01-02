import { useState } from 'react';
import type { Item } from '../../shared/src/api.ts';
import type { ItemChange } from '../../shared/src/changes.ts';
import { likelyFor } from '../../shared/src/pairs.ts';
import { justArrived, type Past, TIMINGS, type Timing } from '../../shared/src/past.ts';
import type { Routine } from '../../shared/src/routines.ts';
import {
  declined,
  leadChanges,
  type Suggestion,
  suggest,
  suggestionWords,
} from '../../shared/src/suggest.ts';
import { attention } from '../../shared/src/supply.ts';
import { gotWords, isDifferent, type Which, whichAsks } from '../../shared/src/usual.ts';
import { Choices } from './Choices.tsx';
import { mayChangeIt, useMayChange } from './mayChange.ts';
import { fromNowOn, type Said, UsualAsk } from './UsualAsk.tsx';

type Without<T> = T extends unknown ? Omit<T, 'id' | 'at'> : never;
type Doing = Without<ItemChange>;

interface Props {
  /** Those it may be about. */
  items: Item[];
  routines: Routine[];
  /** Every Item, whether or not it may be about it. */
  kept: Item[];
  /** Someone said this Item is for that Routine, which leaves only how much. */
  onPair: (item: Item, routine: Routine) => void;
  /** The Item that has just arrived, which comes before the rest. */
  first?: string;
  today: string;
  /** Questions put aside, so they aren't asked again. */
  skipped: string[];
  onSkip: (about: string, question: string) => void;
  /** The name of another thing that has that barcode. */
  whose: (item: Item, code: string) => string | undefined;
  /** What was said of what came, which may change the usual. */
  onUsual: (item: Item, one: Past, said: Said) => void;
  onSay: (said: Doing[], text: string, back: Doing[]) => void;
}

interface Question {
  key: string;
  itemId: string;
  label?: string;
  options?: { value: string; label: string }[];
  /** What an answer changes, and what puts it back. */
  answer?: (value: string) => [Doing[], Doing[]];
  /** What came, where it asks whether that was the usual. */
  which?: { item: Item; one: Past; which: Which };
  /** The same, where it was bought to try. */
  tried?: { item: Item; one: Past };
  /** What Yes does instead, where more has to be asked. */
  yes?: () => void;
}

/** Everything worth asking about timing, best first. How something is set up is only for `mayChange`. */
/** That someone wasn't sure yet that day. */
export const unsureOn = (today: string) => `unsure ${today}`;

function questions({
  mayChange,
  items,
  routines,
  kept,
  today,
  onPair,
  first,
  skipped,
}: Omit<Props, 'onSay' | 'onSkip' | 'onUsual' | 'whose'> & { mayChange: boolean }): Question[] {
  const arrived = justArrived(items, today).map(({ item, one }): Question => {
    const timing = { kind: 'fact', itemId: item.id, orderId: one.id, what: 'timing' } as const;
    return {
      key: one.id,
      itemId: item.id,
      label: `Did ${item.name} come in time?`,
      options: TIMINGS,
      answer: (said) => {
        const value = said as Timing;
        return [[{ ...timing, value }], [{ ...timing, value: null, was: value }]];
      },
    };
  });
  const theirs = items.filter((item) => mayChangeIt(mayChange, item));
  const offers = theirs.flatMap((item): Question[] => {
    const offer = suggest(item);
    if (!offer) return [];
    const { ask, yes, no } = suggestionWords(offer);
    return [
      {
        key: `${item.id} ${offer.kind} ${offer.days}`,
        itemId: item.id,
        label: ask,
        options: [
          { value: 'yes', label: yes },
          { value: 'no', label: no },
        ],
        answer: (said) => answers(item, offer, said === 'yes', today),
      },
    ];
  });
  const pairs = theirs.flatMap((item): Question[] => {
    const routine = likelyFor(item, routines, kept);
    if (!routine) return [];
    const regular = { kind: 'answer', itemId: item.id, question: 'regular' } as const;
    return [
      {
        key: `${item.id} pair`,
        itemId: item.id,
        label: `${item.name} is here twice: once to buy, and once on set days. Does doing it use up what you buy?`,
        options: [
          { value: 'yes', label: 'Yes' },
          { value: 'no', label: 'No' },
        ],
        answer: () => [[{ ...regular, value: 'no' }], [{ ...regular, value: null }]],
        yes: () => onPair(item, routine),
      },
    ];
  });
  // Only of the one that has just arrived here, so that it never waits to be answered.
  const came = items.find(({ id }) => id === first);
  const one = came?.order ? undefined : came?.past?.[0];
  const may = Boolean(came && mayChangeIt(mayChange, came));
  const [which] = came && one && !one.got ? whichAsks(came, one, { mayChange: may, skipped }) : [];
  const usual: Question[] =
    came && one && which
      ? [{ key: `${one.id} ${which}`, itemId: came.id, which: { item: came, one, which } }]
      : [];
  // Bought to try, and now it is time to buy again.
  const tried = theirs.flatMap((item): Question[] => {
    const [last] = item.past ?? [];
    const again = last?.again === 'unsure' && isDifferent(item, last) && !item.order;
    const asked = last?.arrivedOn === today || skipped.includes(`${last?.id} ${unsureOn(today)}`);
    if (!again || asked || skipped.includes(`${last.id} later`)) return [];
    return attention(item, today)
      ? [{ key: `${last.id} later`, itemId: item.id, tried: { item, one: last } }]
      : [];
  });
  return [...arrived, ...usual, ...tried, ...offers, ...pairs];
}

/** The one thing most worth asking, if any. More would crowd out what needs doing. */
export function OneAsk({ first, onSay, onUsual, whose, onSkip, ...about }: Props) {
  const { items } = about;
  const [shown, setShown] = useState<string>();
  const all = questions({ ...about, first, mayChange: useMayChange() });
  // It stays until it is answered, so it never changes under someone's thumb.
  const now =
    all.find(({ itemId }) => itemId === first) ?? all.find(({ key }) => key === shown) ?? all[0];
  if (now?.key !== shown) setShown(now?.key);
  if (!now) return null;
  const { key, label = '', options = [], answer, yes, which, tried } = now;
  const name = items.find(({ id }) => id === now.itemId)?.name;
  if (which) {
    const { item, one, which: question } = which;
    return (
      <div className="card asking" key={key}>
        <UsualAsk
          item={item}
          one={one}
          question={question}
          whose={(code) => whose(item, code)}
          onSay={(said) => onUsual(item, one, said)}
        />
        <button
          className="quiet"
          type="button"
          aria-label={`Skip: ${name}`}
          onClick={() =>
            onSkip(
              question === 'name' ? item.id : one.id,
              question === 'name' ? 'product' : question,
            )
          }
        >
          Skip
        </button>
      </div>
    );
  }
  if (tried) {
    const { item, one } = tried;
    const last = gotWords(item, one);
    return (
      <div className="card asking" key={key}>
        <Choices
          label={
            last === 'this much'
              ? `Last time you got a different amount of ${name}. Buy that from now on?`
              : `Last time you got ${last} for ${name}. Buy it from now on?`
          }
          options={[
            { value: 'yes', label: 'Yes' },
            { value: 'once', label: 'Back to the usual' },
            { value: 'later', label: 'Not sure yet' },
          ]}
          onChoose={(value) => {
            if (value === 'later') return onSkip(one.id, 'later');
            if (value === 'yes') return onUsual(item, one, fromNowOn(item, one));
            onUsual(item, one, {
              facts: [{ what: 'again', value: 'once' }],
              text: `${name}: back to the usual`,
            });
          }}
        />
      </div>
    );
  }
  return (
    <div className="card asking" key={key}>
      <Choices
        label={label}
        options={options}
        onChoose={(value) => {
          if (yes && value === 'yes') return yes();
          if (!answer) return;
          const [said, back] = answer(value);
          onSay(said, `${name}: ${options.find((one) => one.value === value)?.label}`, back);
        }}
      />
    </div>
  );
}

/** Either way, it isn't offered again as it was. */
function answers(item: Item, offer: Suggestion, yes: boolean, today: string): [Doing[], Doing[]] {
  const { id: itemId, soon = null, soonAsked = null, leadKept = null } = item;
  const answer = <Q extends 'soon' | 'soonAsked' | 'leadKept'>(question: Q, value: Item[Q]) =>
    ({ kind: 'answer', itemId, question, value: value ?? null }) as Doing;
  const about = (changes: ReturnType<typeof leadChanges | typeof declined>) =>
    changes.map((each): Doing => ({ ...each, itemId }));
  const asked = answer('soonAsked', soonAsked);
  if (!yes) return [about(declined(offer, today)), [answer('leadKept', leadKept), asked]];
  if (offer.kind === 'lead') {
    return [
      about(leadChanges(item, offer.days, today)),
      [{ kind: 'lead', itemId, days: offer.instead }, asked],
    ];
  }
  return [
    [answer('soon', offer.days), answer('soonAsked', today)],
    [answer('soon', soon), asked],
  ];
}
