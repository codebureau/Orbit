import { useState } from 'react';
import type { Item } from '../../shared/src/api.ts';
import type { ItemChange } from '../../shared/src/changes.ts';
import { asksMuch, muchCompared } from '../../shared/src/much.ts';
import { likelyFor } from '../../shared/src/pairs.ts';
import { justArrived, TIMINGS, type Timing } from '../../shared/src/past.ts';
import type { Routine } from '../../shared/src/routines.ts';
import {
  declined,
  leadChanges,
  type Suggestion,
  suggest,
  suggestionWords,
} from '../../shared/src/suggest.ts';
import { Choices } from './Choices.tsx';
import { mayChangeIt, useMayChange } from './mayChange.ts';
import { MuchAsk } from './OrderFacts.tsx';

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
  onSkip: (orderId: string, question: string) => void;
  onSay: (said: Doing[], text: string, back: Doing[]) => void;
}

interface Question {
  key: string;
  itemId: string;
  label: string;
  options: { value: string; label: string }[];
  /** What an answer changes, and what puts it back. */
  answer: (value: string) => [Doing[], Doing[]];
  /** The Item it is about, where it asks how much came. */
  much?: { item: Item; orderId: string };
  /** What Yes does instead, where more has to be asked. */
  yes?: () => void;
}

/** Everything worth asking about timing, best first. How something is set up is only for `mayChange`. */
function questions({
  mayChange,
  items,
  routines,
  kept,
  today,
  onPair,
  first,
  skipped,
}: Omit<Props, 'onSay' | 'onSkip'> & { mayChange: boolean }): Question[] {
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
  const amount: Question[] =
    came && one && !one.got && !one.much && asksMuch(came) && !skipped.includes(`${one.id} much`)
      ? [
          {
            key: `${one.id} much`,
            itemId: came.id,
            label: '',
            options: [],
            much: { item: came, orderId: one.id },
            answer: (value) => {
              const fact = {
                kind: 'fact',
                itemId: came.id,
                orderId: one.id,
                what: 'much',
              } as const;
              // If someone else had already said, theirs stands.
              return [[{ ...fact, value, was: null }], [{ ...fact, value: null, was: value }]];
            },
          },
        ]
      : [];
  return [...arrived, ...amount, ...offers, ...pairs];
}

/** The one thing most worth asking, if any. More would crowd out what needs doing. */
export function OneAsk({ first, onSay, onSkip, ...about }: Props) {
  const { items } = about;
  const [shown, setShown] = useState<string>();
  const all = questions({ ...about, first, mayChange: useMayChange() });
  // It stays until it is answered, so it never changes under someone's thumb.
  const now =
    all.find(({ itemId }) => itemId === first) ?? all.find(({ key }) => key === shown) ?? all[0];
  if (now?.key !== shown) setShown(now?.key);
  if (!now) return null;
  const { key, label, options, answer, yes, much } = now;
  const name = items.find(({ id }) => id === now.itemId)?.name;
  if (much) {
    return (
      <div className="card asking" key={key}>
        <MuchAsk
          name={name}
          usual={much.item}
          onChoose={(value) => {
            const [said, back] = answer(value);
            onSay(said, `${name}: ${muchCompared(value) || 'the usual amount'}`, back);
          }}
        />
        <button
          className="quiet"
          type="button"
          aria-label={`Skip: ${name}`}
          onClick={() => onSkip(much.orderId, 'much')}
        >
          Skip
        </button>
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
