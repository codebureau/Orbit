import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Item } from '../../shared/src/api.ts';
import { arrivalChoices, type Waiting } from '../../shared/src/onItsWay.ts';
import type { Advice } from '../../shared/src/runningLow.ts';
import { usually } from '../../shared/src/supply.ts';
import { Choices } from './Choices.tsx';
import { LEAD, LEAD_LABEL, LEFT_LABEL, leftChoices } from './questions.ts';

const LASTS = [
  { value: 3, label: 'A few days' },
  { value: 7, label: 'A week' },
  { value: 14, label: 'Two weeks' },
];

/** `low` is null if nobody has noticed, and this is only an estimate. */
export type NeedingItem = Item & { advice: Advice };
export type ComingItem = Item & { order: NonNullable<Item['order']>; waiting: Waiting };

interface CardProps {
  name: string;
  headline: string;
  detail: string;
  open: boolean;
  /** Asking something without being opened. */
  asking?: boolean;
  /** Something about it is still only on this phone. */
  unsent: boolean;
  onToggle: () => void;
  onSetUp: () => void;
}

/** One Item. `questions` sit above the buttons; the likely next action comes first in `actions`. */
function Card({
  id,
  questions,
  actions,
  ...props
}: CardProps & { id: string; questions: ReactNode; actions: ReactNode }) {
  const { name, headline, detail, open, asking = false, unsent, onToggle, onSetUp } = props;
  const element = useRef<HTMLElement>(null);

  // A card that has just grown may be under the button at the bottom.
  const grown = open || asking;
  useEffect(() => {
    if (grown) element.current?.scrollIntoView({ block: 'center' });
  }, [grown]);

  return (
    <section
      ref={element}
      className="card"
      aria-label={name}
      style={{ viewTransitionName: `item-${id}` }}
    >
      <h3>
        {name}: {headline}
      </h3>
      {detail && <p>{detail}</p>}
      {unsent && <p className="unsent">Not sent yet</p>}
      {questions}
      <div className="row">
        {actions}
        {open && (
          <button className="chip" type="button" aria-label={`Set up: ${name}`} onClick={onSetUp}>
            Set up
          </button>
        )}
        <button
          className="quiet"
          type="button"
          aria-expanded={open}
          aria-label={`${open ? 'Close' : 'Change'}: ${name}`}
          onClick={onToggle}
        >
          {open ? 'Close' : 'Change'}
        </button>
      </div>
    </section>
  );
}

type Common = Pick<CardProps, 'open' | 'unsent' | 'onToggle' | 'onSetUp'> & {
  onLead: (days: number) => void;
};

interface NeedingProps extends Common {
  item: NeedingItem;
  onLasts: (days: number) => void;
  /** What there is will last this long, so the estimate was wrong. */
  onLeft: (days: number) => void;
  onOrdered: () => void;
  onGotIt: () => void;
}

export function NeedingCard({
  item,
  onLasts,
  onLeft,
  onLead,
  onOrdered,
  onGotIt,
  ...common
}: NeedingProps) {
  const { open } = common;
  const local = item.leadDays === 0;
  return (
    <Card
      id={item.id}
      name={item.name}
      headline={item.advice.headline}
      detail={[item.advice.detail, usually(item)].filter(Boolean).join(' ')}
      {...common}
      questions={
        <>
          {open && item.low && (
            <Choices
              label="How long will it last from when you noticed?"
              options={LASTS}
              chosen={item.low.lastsDays}
              onChoose={onLasts}
            />
          )}
          {open && !item.low && (
            <Choices
              label={LEFT_LABEL}
              options={item.orderLasts ? leftChoices(item.orderLasts) : LASTS}
              onChoose={onLeft}
            />
          )}
          {(open || item.leadDays === null) && (
            <Choices label={LEAD_LABEL} options={LEAD} chosen={item.leadDays} onChoose={onLead} />
          )}
        </>
      }
      actions={
        <>
          {!local && (
            <button
              className="primary"
              type="button"
              aria-label={`Ordered: ${item.name}`}
              onClick={onOrdered}
            >
              Ordered
            </button>
          )}
          <button
            className={local ? 'primary' : 'chip'}
            type="button"
            aria-label={`Got it: ${item.name}`}
            onClick={onGotIt}
          >
            Got it
          </button>
        </>
      }
    />
  );
}

interface ComingProps extends Common {
  item: ComingItem;
  today: string;
  onArrived: (daysAgo: number | null) => void;
  onNotOrdered: () => void;
}

export function ComingCard({
  item,
  today,
  onLead,
  onArrived,
  onNotOrdered,
  ...common
}: ComingProps) {
  const [asking, setAsking] = useState(false);
  const { open } = common;
  // Late to be recorded, so today would be a guess.
  const { late } = item.waiting;
  return (
    <Card
      id={item.id}
      name={item.name}
      {...item.waiting}
      {...common}
      asking={asking && late}
      questions={
        <>
          {(open || (asking && late)) && (
            <Choices
              label="When did it arrive?"
              options={arrivalChoices(item.order.orderedOn, today)}
              onChoose={onArrived}
            />
          )}
          {(open || item.leadDays === null) && (
            <Choices
              label={LEAD_LABEL}
              options={LEAD.filter(({ value }) => value > 0)}
              chosen={item.leadDays}
              onChoose={onLead}
            />
          )}
          {open && (
            <div className="row">
              <button className="quiet" type="button" onClick={onNotOrdered}>
                Not ordered after all
              </button>
            </div>
          )}
        </>
      }
      actions={
        !(open && late) && (
          <button
            className="primary"
            type="button"
            aria-label={`Arrived: ${item.name}`}
            aria-expanded={late ? asking : undefined}
            onClick={() => (late ? setAsking(!asking) : onArrived(0))}
          >
            Arrived
          </button>
        )
      }
    />
  );
}
