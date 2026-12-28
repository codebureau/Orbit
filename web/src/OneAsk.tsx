import { useState } from 'react';
import type { Item } from '../../shared/src/api.ts';
import type { ItemChange } from '../../shared/src/changes.ts';
import { justArrived, TIMINGS, type Timing } from '../../shared/src/past.ts';
import {
  declined,
  leadChanges,
  type Suggestion,
  suggest,
  suggestionWords,
} from '../../shared/src/suggest.ts';
import { Choices } from './Choices.tsx';

type Without<T> = T extends unknown ? Omit<T, 'id' | 'at'> : never;
type Doing = Without<ItemChange>;

interface Props {
  /** Those it may be about. */
  items: Item[];
  /** The Item that has just arrived, which comes before the rest. */
  first?: string;
  today: string;
  onSay: (said: Doing[], text: string, back: Doing[]) => void;
}

interface Question {
  key: string;
  itemId: string;
  label: string;
  options: { value: string; label: string }[];
  /** What an answer changes, and what puts it back. */
  answer: (value: string) => [Doing[], Doing[]];
}

/** Everything worth asking about timing, best first. */
function questions(items: Item[], today: string): Question[] {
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
  const offers = items.flatMap((item): Question[] => {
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
  return [...arrived, ...offers];
}

/** The one thing most worth asking about timing, if any. More would crowd out what needs doing. */
export function OneAsk({ items, first, today, onSay }: Props) {
  const [shown, setShown] = useState<string>();
  const all = questions(items, today);
  // It stays until it is answered, so it never changes under someone's thumb.
  const now =
    all.find(({ itemId }) => itemId === first) ?? all.find(({ key }) => key === shown) ?? all[0];
  if (now?.key !== shown) setShown(now?.key);
  if (!now) return null;
  const { key, label, options, answer } = now;
  return (
    <div className="card asking" key={key}>
      <Choices
        label={label}
        options={options}
        onChoose={(value) => {
          const [said, back] = answer(value);
          const name = items.find(({ id }) => id === now.itemId)?.name;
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
