import type { Item } from '../../shared/src/api.ts';
import type { ItemChange } from '../../shared/src/changes.ts';
import { justArrived, TIMINGS, type Timing } from '../../shared/src/past.ts';
import {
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
  /** The one last touched, which comes before the rest. */
  first?: string;
  today: string;
  onSay: (said: Doing[], text: string, back: Doing[]) => void;
}

/** The one thing most worth asking about timing, if any. More would crowd out what needs doing. */
export function OneAsk({ items, first, today, onSay }: Props) {
  const { item, one } = justArrived(items, today, first) ?? {};
  if (item && one) {
    const timing = (value: Timing | null): Doing[] => [
      { kind: 'fact', itemId: item.id, orderId: one.id, what: 'timing', value },
    ];
    return (
      <div className="card asking" key={one.id}>
        <Choices
          label={`Did ${item.name} come in time?`}
          options={TIMINGS}
          onChoose={(value) => {
            const label = TIMINGS.find((each) => each.value === value)?.label;
            onSay(timing(value), `${item.name}: ${label}`, timing(null));
          }}
        />
      </div>
    );
  }
  const offers = items.flatMap((each) => suggest(each) ?? []);
  const offer = offers.find(({ id }) => id === first) ?? offers[0];
  const about = items.find(({ id }) => id === offer?.id);
  if (!offer || !about) return null;
  const { ask, yes, no } = suggestionWords(offer);
  return (
    <div className="card asking" key={`${offer.id}-${offer.kind}`}>
      <Choices
        label={ask}
        options={[
          { value: 'yes', label: yes },
          { value: 'no', label: no },
        ]}
        onChoose={(answer) => {
          const [said, back] = answers(about, offer, answer === 'yes', today);
          onSay(said, `${offer.name}: ${answer === 'yes' ? yes : no}`, back);
        }}
      />
    </div>
  );
}

/** What an answer changes, and what puts it back. Either way it isn't offered again as it was. */
function answers(item: Item, offer: Suggestion, yes: boolean, today: string): [Doing[], Doing[]] {
  const { id: itemId, soon = null, soonAsked = null, leadKept = null } = item;
  const answer = (question: 'soon' | 'leadKept', value: number | null): Doing => ({
    kind: 'answer',
    itemId,
    question,
    value,
  });
  const asked = (value: string | null): Doing => ({
    kind: 'answer',
    itemId,
    question: 'soonAsked',
    value,
  });
  if (offer.kind === 'lead') {
    return yes
      ? [
          leadChanges(item, offer.days, today).map((each) => ({ ...each, itemId })),
          [{ kind: 'lead', itemId, days: offer.instead }, asked(soonAsked)],
        ]
      : [[answer('leadKept', offer.days)], [answer('leadKept', leadKept)]];
  }
  return yes
    ? [
        [answer('soon', offer.days), asked(today)],
        [answer('soon', soon), asked(soonAsked)],
      ]
    : [[asked(today)], [asked(soonAsked)]];
}
