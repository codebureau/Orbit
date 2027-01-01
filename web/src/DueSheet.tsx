import { useState } from 'react';
import type { Item, Says } from '../../shared/src/api.ts';
import { addDays, type DateOnly, dayName } from '../../shared/src/dates.ts';
import { toldApart } from '../../shared/src/pairs.ts';
import { priceName } from '../../shared/src/past.ts';
import type { ReminderEmail } from '../../shared/src/reminderEmail.ts';
import { duration, LONGEST_LASTS_DAYS } from '../../shared/src/runningLow.ts';
import { isOneOff } from '../../shared/src/supply.ts';
import { type Asked, Asks } from './Asks.tsx';
import { Choices } from './Choices.tsx';
import { DayAsk } from './DayAsk.tsx';
import { useMayChange } from './mayChange.ts';
import { FromAsk, type Known, PriceAsk } from './OrderFacts.tsx';
import { EVERY, FROM, FROM_LABEL, fromName } from './questions.ts';
import { Sheet } from './Sheet.tsx';
import { SeesNew } from './WhoDoes.tsx';

/** What a Person says is due, after checking it. */
export interface Due {
  /** Something already here, or the name of something new. */
  of: Item | { name: string; justMe: boolean };
  on: DateOnly;
  says: Says;
  /** About how many days between one and the next. Only asked of something new. */
  every?: number;
  /** What the next is counted from. Only with how often. */
  nextFrom?: 'done' | 'due';
}

/** Something that comes round and needs doing. One that is Booked already has its day. */
export const canBeDue = (item: Item) => item.kind === 'service' && !item.order && !isOneOff(item);

interface Props {
  /** Missing if it doesn't seem to say that anything is due. */
  read?: ReminderEmail;
  items: Item[];
  known: Known;
  others: string | false;
  today: DateOnly;
  onDue: (due: Due) => string | undefined;
  /** It is about an order instead. */
  onOrder: () => void;
  onClose: () => void;
}

const NEW = '';

/** Asks whether what an email says is due is right. Nothing is recorded until then. */
export function DueSheet({ read, items, known, others, today, onDue, onOrder, onClose }: Props) {
  const mayAdd = useMayChange();
  const services = items.filter(canBeDue);
  const found = services.filter(({ id }) => read?.found.includes(id));
  /** Those it doesn't seem to be about, once asked for. */
  const [all, setAll] = useState(found.length === 0);
  const [only] = found;
  const [chosen, setChosen] = useState<string | undefined>(
    found.length === 1 ? only?.id : services.length === 0 && mayAdd ? NEW : undefined,
  );
  const [name, setName] = useState('');
  const [justMe, setJustMe] = useState(false);
  const [every, setEvery] = useState<number>();
  // What is renewed or paid mostly keeps its day.
  const [nextFrom, setNextFrom] = useState<'done' | 'due'>('due');
  const [on, setOn] = useState(read?.dueOn);
  const [says, setSays] = useState<Says>({ supplier: read?.supplier, price: read?.price });
  const [problem, setProblem] = useState<string>();

  const item = services.find(({ id }) => id === chosen);
  const isNew = chosen === NEW;
  const shown = all ? [...found, ...services.filter((one) => !found.includes(one))] : found;
  const before = item?.past?.find(({ price }) => typeof price === 'number')?.price;
  const { supplier, price } = says;

  const asks: Asked[] = [
    {
      id: 'due',
      fact: 'Due',
      known: on && dayName(on, today),
      ask: (folded) => (
        <DayAsk
          label="Which day is it due?"
          from={today}
          to={addDays(today, LONGEST_LASTS_DAYS)}
          chosen={on}
          onChoose={(day) => {
            folded();
            setOn(day);
          }}
        />
      ),
    },
    {
      id: 'cost',
      fact: 'Cost',
      known: typeof price === 'number' ? priceName(price) : undefined,
      ask: (folded) => (
        <PriceAsk
          label="What does it cost?"
          chosen={price}
          onChoose={(value) => {
            folded();
            setSays({ ...says, price: value });
          }}
          onSame={folded}
        />
      ),
    },
    {
      id: 'from',
      fact: 'With',
      known: supplier ?? undefined,
      ask: (folded) => (
        <FromAsk
          service
          chosen={supplier}
          known={known}
          onChoose={(value) => {
            folded();
            setSays({ ...says, supplier: value?.supplier ?? null });
          }}
        />
      ),
    },
    ...(isNew
      ? [
          {
            id: 'every',
            fact: 'It comes round every',
            known: every && duration(every).replace(/^a /, ''),
            ask: (folded: () => void) => (
              <Choices
                label="How often does it come round?"
                options={EVERY}
                chosen={every}
                onChoose={(days) => {
                  folded();
                  setEvery(days);
                }}
              />
            ),
          } as Asked,
          ...(every
            ? [
                {
                  id: 'nextFrom',
                  fact: 'The next is counted from',
                  known: fromName(nextFrom),
                  ask: (folded: () => void) => (
                    <Choices
                      label={FROM_LABEL}
                      options={FROM}
                      chosen={nextFrom}
                      onChoose={(value) => {
                        folded();
                        setNextFrom(value);
                      }}
                    />
                  ),
                } as Asked,
              ]
            : []),
        ]
      : []),
  ];

  return (
    <Sheet title="Is this right?" onClose={onClose}>
      <form
        className="add"
        id="due"
        onSubmit={(event) => {
          event.preventDefault();
          const of = item ?? (isNew ? { name, justMe } : undefined);
          if (of && on)
            setProblem(onDue({ of, on, says, ...(isNew && every && { every, nextFrom }) }));
        }}
      >
        {services.length > 0 && (
          <fieldset className="choices">
            <legend>What is due?</legend>
            <div className="row">
              {shown.map((one) => (
                <button
                  key={one.id}
                  className="chip"
                  type="button"
                  aria-pressed={chosen === one.id}
                  onClick={() => setChosen(one.id)}
                >
                  {toldApart(one)}
                </button>
              ))}
              {all && mayAdd && (
                <button
                  className="chip"
                  type="button"
                  aria-pressed={isNew}
                  onClick={() => setChosen(NEW)}
                >
                  Something new
                </button>
              )}
              {!all && (
                <button className="quiet" type="button" onClick={() => setAll(true)}>
                  Something else
                </button>
              )}
            </div>
          </fieldset>
        )}
        {isNew && (
          <label className="field">
            What to call it
            <input
              name="name"
              required
              maxLength={60}
              autoComplete="off"
              value={name}
              onChange={(event) => {
                setName(event.currentTarget.value);
                setProblem(undefined);
              }}
            />
          </label>
        )}
        {isNew && others && <SeesNew others={others} justMe={justMe} onJustMe={setJustMe} />}
      </form>
      <Asks all={asks} first={on ? undefined : 'due'} />
      {typeof before === 'number' && <p>Last time it cost {priceName(before)}.</p>}
      {problem && <p role="alert">{problem}</p>}
      <button
        className="primary"
        type="submit"
        form="due"
        disabled={!on || (!item && !(isNew && name.trim()))}
      >
        Remind me
      </button>
      <button className="quiet" type="button" onClick={onOrder}>
        It’s an order or a booking
      </button>
    </Sheet>
  );
}
