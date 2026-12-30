import { type FormEvent, useState } from 'react';
import type { Item } from '../../shared/src/api.ts';
import { addDays } from '../../shared/src/dates.ts';
import {
  ASK_AGAIN_DAYS,
  heldUpWords,
  LONGEST_HELD_UP_DAYS,
  nextWeek,
  reasons,
  untilWords,
  WHY_LENGTH,
} from '../../shared/src/heldUp.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import type { Asked } from './Asks.tsx';
import { Choices } from './Choices.tsx';
import { DayAsk } from './DayAsk.tsx';

type Held = Pick<Item, 'kind' | 'leadDays' | 'heldUp'>;
/** Until when, or null if it can be ordered after all. */
export type OnHeldUp = (until: string | null, unsure?: true) => void;

/** That it can't be ordered yet and, once someone has said so, why. */
export function heldUpAsks(
  item: Held,
  today: string,
  onHeldUp: OnHeldUp,
  /** Missing if someone else said it, as why is theirs to say. */
  onWhy?: (why: string | null) => void,
): Asked[] {
  const held = item.heldUp && item.heldUp.until > today ? item.heldUp : undefined;
  return [
    {
      id: 'heldUp',
      fact: heldUpWords(item).fact,
      known: held && sentence(untilWords(held, today)),
      ask: (done) => (
        <WhenAsk
          item={item}
          held={held}
          today={today}
          onHeldUp={(until, unsure) => {
            done(until ? 'why' : undefined);
            onHeldUp(until, unsure);
          }}
        />
      ),
    },
    ...(held && onWhy
      ? [
          {
            id: 'why',
            fact: 'Why',
            known: held.why,
            ask: (done: () => void) => (
              <WhyAsk
                item={item}
                why={held.why}
                onWhy={(why) => {
                  done();
                  onWhy(why);
                }}
                onSkip={done}
              />
            ),
          },
        ]
      : []),
  ];
}

function WhenAsk({
  item,
  held,
  today,
  onHeldUp,
}: {
  item: Held;
  held: Held['heldUp'];
  today: string;
  onHeldUp: OnHeldUp;
}) {
  const [asking, setAsking] = useState(false);
  const { ask, now } = heldUpWords(item);
  if (asking) {
    return (
      <DayAsk
        label={ask}
        from={addDays(today, 1)}
        to={addDays(today, LONGEST_HELD_UP_DAYS)}
        focus
        chosen={held?.unsure ? undefined : held?.until}
        onChoose={(day) => onHeldUp(day)}
      />
    );
  }
  return (
    <Choices
      label={ask}
      options={[
        ...(held ? [{ value: 'now', label: now }] : []),
        { value: 'days', label: 'In a few days' },
        { value: 'week', label: 'Next week' },
        { value: 'day', label: 'A certain day' },
        { value: 'unsure', label: 'Not sure' },
      ]}
      onChoose={(value) => {
        if (value === 'day') setAsking(true);
        else if (value === 'now') onHeldUp(null);
        else if (value === 'days') onHeldUp(addDays(today, 3));
        else if (value === 'week') onHeldUp(nextWeek(today));
        else onHeldUp(addDays(today, ASK_AGAIN_DAYS), true);
      }}
    />
  );
}

function WhyAsk({
  item,
  why,
  onWhy,
  onSkip,
}: {
  item: Held;
  why?: string;
  onWhy: (why: string | null) => void;
  onSkip: () => void;
}) {
  const usual = reasons(item);
  const [typing, setTyping] = useState(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onWhy(String(new FormData(event.currentTarget).get('why') ?? '').trim() || null);
  }
  if (typing) {
    return (
      <form className="add" onSubmit={submit}>
        <label className="field">
          Why?
          <input
            name="why"
            maxLength={WHY_LENGTH}
            autoComplete="off"
            // biome-ignore lint/a11y/noAutofocus: it replaces the button that asked for it
            autoFocus
            defaultValue={why && !usual.includes(why) ? why : ''}
          />
        </label>
        <button className="chip" type="submit">
          Save
        </button>
      </form>
    );
  }
  return (
    <>
      <Choices
        label="Why?"
        options={[
          ...usual.map((one) => ({ value: one, label: one })),
          { value: '', label: 'Something else' },
        ]}
        chosen={why}
        onChoose={(value) => (value ? onWhy(value) : setTyping(true))}
      />
      <button className="quiet" type="button" onClick={onSkip}>
        {why ? 'Leave it as it is' : 'Skip'}
      </button>
    </>
  );
}
