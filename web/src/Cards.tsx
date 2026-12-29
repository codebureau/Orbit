import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from 'react';
import type { Item } from '../../shared/src/api.ts';
import { addDays, type Clock, dayName, daysFrom } from '../../shared/src/dates.ts';
import { arrivalChoices, type Waiting } from '../../shared/src/onItsWay.ts';
import { lastFrom, type SaidFact } from '../../shared/src/past.ts';
import {
  type Doing,
  type Occurrence,
  type Once,
  type Routine,
  routineStanding,
} from '../../shared/src/routines.ts';
import { type Advice, duration, LONGEST_LASTS_DAYS } from '../../shared/src/runningLow.ts';
import { oneOffBy, standing, usually } from '../../shared/src/supply.ts';
import { type Type, typeOf } from '../../shared/src/types.ts';
import { type Asked, Asks } from './Asks.tsx';
import { Choices } from './Choices.tsx';
import { CountAsk } from './counting.tsx';
import { DayAsk } from './DayAsk.tsx';
import { Glyph } from './Glyph.tsx';
import { useMayChange } from './mayChange.ts';
import { Note } from './Note.tsx';
import { OnceAsk } from './OnceAsk.tsx';
import { ByAsk } from './OneOff.tsx';
import { factAsks } from './OrderFacts.tsx';
import { DUE_LABEL, LASTS, LEFT_LABEL, leadQuestion, leftChoices } from './questions.ts';
import { Cue } from './Types.tsx';
import { Way } from './Way.tsx';

/** `low` is null if nobody has noticed, and this is only an estimate. */
export type NeedingItem = Item & { advice: Advice };
export type ComingItem = Item & { order: NonNullable<Item['order']>; waiting: Waiting };

interface CardProps {
  type: Type;
  name: string;
  headline: string;
  detail: string;
  /** What to show of its note. */
  note?: string | null;
  /** Shown where its note would be. */
  photo?: ReactNode;
  /** Whether it has a note, shown or not. */
  noted: boolean;
  open: boolean;
  /** Asking something without being opened. */
  asking?: boolean;
  /** Something about it is still only on this phone. */
  unsent: boolean;
  onToggle: () => void;
  /** Everything about it, or only the one question. */
  onEdit: (only?: 'note') => void;
}

/** What it is, with the way to change anything about it. */
function Top({
  type,
  name,
  photo,
  children,
  onEdit,
}: Pick<CardProps, 'type' | 'name' | 'photo' | 'onEdit'> & { children: ReactNode }) {
  const mayChange = useMayChange();
  return (
    <header>
      {photo}
      <div className="named">
        <div className="what">
          <h3>{children}</h3>
          <Cue type={type} />
        </div>
        {mayChange && (
          <button
            className="icon"
            type="button"
            aria-label={`Edit: ${name}`}
            onClick={() => onEdit()}
          >
            <Glyph of="edit" />
          </button>
        )}
      </div>
    </header>
  );
}

/** One Item. `questions` sit above the buttons; the likely next action comes first in `actions`. */
function Card({
  id,
  questions,
  actions,
  setUp = false,
  ...props
}: CardProps & {
  id: string;
  questions: ReactNode;
  actions: ReactNode;
  /** All it asks when opened is how it is set up, so there is nothing there for some people. */
  setUp?: boolean;
}) {
  const mayChange = useMayChange();
  const {
    type,
    name,
    headline,
    detail,
    note,
    photo,
    noted,
    open,
    asking = false,
    unsent,
    onToggle,
    onEdit,
  } = props;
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
      <Top type={type} name={name} photo={photo} onEdit={onEdit}>
        {headline ? `${name}: ${headline}` : name}
      </Top>
      {detail && <p>{detail}</p>}
      <Note name={name} note={note} />
      {unsent && <p className="unsent">Not sent yet</p>}
      {questions}
      <div className="row">
        {actions}
        {open && mayChange && (
          <button
            className="chip"
            type="button"
            aria-label={`${noted ? 'Change the note' : 'Add a note'}: ${name}`}
            onClick={() => onEdit('note')}
          >
            {noted ? 'Change the note' : 'Add a note'}
          </button>
        )}
        {(mayChange || !setUp) && (
          <button
            className="quiet"
            type="button"
            aria-expanded={open}
            aria-label={`${open ? 'Close' : 'Change'}: ${name}`}
            onClick={onToggle}
          >
            {open ? 'Close' : 'Change'}
            <Glyph of="open" />
          </button>
        )}
      </div>
    </section>
  );
}

type Common = Pick<CardProps, 'photo' | 'open' | 'unsent' | 'onToggle' | 'onEdit'> & {
  onLead: (days: number) => void;
};

interface NeedingProps extends Common {
  item: NeedingItem;
  today: string;
  onLasts: (days: number, on?: string) => void;
  /** It is needed again and again, so a Routine can say when. */
  onRegular: () => void;
  /** What there is will last this long, so the estimate was wrong. */
  onLeft: (days: number) => void;
  /** The same, for something a Routine uses. */
  onCount: ComponentProps<typeof CountAsk>['onCount'];
  onOrdered: () => void;
  onGotIt: () => void;
}

export function NeedingCard({
  item,
  today,
  onLasts,
  onRegular,
  onLeft,
  onCount,
  onLead,
  onOrdered,
  onGotIt,
  ...common
}: NeedingProps) {
  const mayChange = useMayChange();
  const { open } = common;
  const local = item.leadDays === 0;
  const service = item.kind === 'service';
  const counts = !service && Boolean(item.uses?.length);
  const [ordered, gotIt] = service ? ['Booked', 'Done'] : ['Ordered', 'Got it'];
  return (
    <Card
      id={item.id}
      type={typeOf(item)}
      name={item.name}
      headline={item.advice.headline}
      detail={[item.advice.detail, usually(item), lastFrom(item)].filter(Boolean).join(' ')}
      note={item.note}
      noted={Boolean(item.note)}
      {...common}
      questions={
        <>
          {open && item.low && (
            <LastsAsk low={item.low} service={service} today={today} onLasts={onLasts} />
          )}
          {mayChange &&
            open &&
            item.low?.neededOn &&
            !item.regular &&
            !service &&
            !item.uses?.length && (
              <Way hint="Orbit can work out each day" onGo={onRegular}>
                Is it for something regular?
              </Way>
            )}
          {open && !item.low && service && (
            <DayAsk
              label={DUE_LABEL}
              from={today}
              chosen={item.advice.neededBy}
              onChoose={(day) => onLeft(daysFrom(today, day))}
            />
          )}
          {open && counts && <CountAsk item={item} onCount={onCount} />}
          {open && !item.low && !service && !counts && (
            <Choices
              label={LEFT_LABEL}
              options={item.orderLasts ? leftChoices(item.orderLasts) : LASTS}
              onChoose={onLeft}
            />
          )}
          {mayChange && (open || item.leadDays === null) && (
            <Choices {...leadQuestion(item.kind)} chosen={item.leadDays} onChoose={onLead} />
          )}
        </>
      }
      actions={
        <>
          {!local && (
            <button
              className="primary"
              type="button"
              aria-label={`${ordered}: ${item.name}`}
              onClick={onOrdered}
            >
              {ordered}
            </button>
          )}
          <button
            className={local ? 'primary' : 'chip'}
            type="button"
            aria-label={`${gotIt}: ${item.name}`}
            onClick={onGotIt}
          >
            {gotIt}
          </button>
        </>
      }
    />
  );
}

const A_DAY = 0;

/** Roughly how long it will last, or the very day it is needed. */
function LastsAsk({
  low,
  service,
  today,
  onLasts,
}: Pick<NeedingProps, 'today' | 'onLasts'> & {
  low: NonNullable<Item['low']>;
  service: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const { noticedOn, lastsDays, neededOn: day } = low;
  if (asking) {
    return (
      <DayAsk
        label="Which day is it needed by?"
        from={today}
        to={addDays(today, LONGEST_LASTS_DAYS)}
        focus
        chosen={day}
        onChoose={(on) => {
          setAsking(false);
          onLasts(Math.max(0, daysFrom(noticedOn, on)), on);
        }}
      />
    );
  }
  return (
    <Choices
      label={
        service
          ? 'How long can it wait from when you noticed?'
          : 'How long will it last from when you noticed?'
      }
      options={[
        ...LASTS,
        {
          value: A_DAY,
          label: day ? `Needed by ${dayName(day, today)}` : 'Needed by a certain day',
        },
      ]}
      chosen={day ? A_DAY : lastsDays}
      onChoose={(days) => (days === A_DAY ? setAsking(true) : onLasts(days))}
    />
  );
}

interface OneOffProps extends Common {
  item: Item;
  /** Missing while nothing needs doing yet. */
  advice?: Advice;
  /** Where it is already says there is no hurry. */
  plain?: boolean;
  today: string;
  onBy: (by: string) => void;
  onBooked: () => void;
  onDone: () => void;
}

/** Something to do once, which nobody has booked. */
export function OneOffCard({
  item,
  advice,
  plain = false,
  today,
  onBy,
  onLead,
  onBooked,
  onDone,
  ...common
}: OneOffProps) {
  const mayChange = useMayChange();
  const { open } = common;
  const by = oneOffBy(item);
  const books = Boolean(item.leadDays);
  // Nobody has said they do it themselves, so booking it is still possible.
  const mayBook = books || ((open || !mayChange) && item.leadDays === null);
  const booked = mayBook && (
    <button
      className={books && advice ? 'primary' : 'chip'}
      type="button"
      aria-label={`Booked: ${item.name}`}
      onClick={onBooked}
    >
      Booked
    </button>
  );
  return (
    <Card
      id={item.id}
      type={typeOf(item)}
      name={item.name}
      headline={advice?.headline ?? (plain ? '' : standing(item, today))}
      detail={advice?.detail ?? ''}
      note={item.note}
      noted={Boolean(item.note)}
      setUp
      {...common}
      questions={
        mayChange &&
        open && (
          <>
            <ByAsk today={today} chosen={by ?? item.by ?? null} onChoose={onBy} />
            {by && (
              <Choices {...leadQuestion(item.kind)} chosen={item.leadDays} onChoose={onLead} />
            )}
          </>
        )
      }
      actions={
        <>
          {books && booked}
          <button
            className={advice && !books ? 'primary' : 'chip'}
            type="button"
            aria-label={`Done: ${item.name}`}
            onClick={onDone}
          >
            Done
          </button>
          {!books && booked}
        </>
      }
    />
  );
}

interface ComingProps extends Common {
  item: ComingItem;
  today: string;
  onExpected: (day: string) => void;
  onArrived: (daysAgo: number | null) => void;
  onNotOrdered: () => void;
  /** Where things have come from before, likeliest first. */
  suppliers: string[];
  onFact: (fact: SaidFact) => void;
}

export function ComingCard({
  item,
  today,
  onLead,
  onExpected,
  onArrived,
  onNotOrdered,
  suppliers,
  onFact,
  ...common
}: ComingProps) {
  const mayChange = useMayChange();
  const [asking, setAsking] = useState(false);
  const { open } = common;
  // Late to be recorded, so today would be a guess.
  const { late } = item.waiting;
  const service = item.kind === 'service';
  const arrived = service ? 'Done' : 'Arrived';
  const { expectedOn } = item.order;
  const lead = leadQuestion(item.kind);
  const { supplier } = item.order;
  const day: Asked = {
    id: 'day',
    label: expectedOn
      ? `${service ? 'Booked for' : 'Due'} ${dayName(expectedOn, today)}`
      : 'Which day',
    ask: (folded) => (
      <DayAsk
        label={service ? 'When is it booked for?' : 'Have they said which day?'}
        from={item.order.orderedOn}
        chosen={expectedOn}
        onChoose={(on) => {
          folded();
          onExpected(on);
        }}
      />
    ),
  };
  const takes: Asked = {
    id: 'lead',
    label: item.leadDays === null ? 'How long it takes' : `Takes ${duration(item.leadDays)}`,
    ask: (folded) => (
      <Choices
        label={lead.label}
        options={lead.options.filter(({ value }) => value > 0)}
        chosen={item.leadDays}
        onChoose={(days) => {
          folded();
          onLead(days);
        }}
      />
    ),
  };
  const [from, cost] = factAsks(item.order, item.kind, suppliers, onFact);
  const asks = [day, ...(service || !mayChange ? [] : [takes]), from, cost];
  /** Worth asking without being opened: at most one thing. */
  function likeliest(): Asked | undefined {
    if (asking) return undefined;
    if (service && !expectedOn) return day;
    if (mayChange && !service && item.leadDays === null && !expectedOn) return takes;
    // While it is fresh.
    return item.order.orderedOn === today && !supplier ? from : undefined;
  }
  const question = likeliest();
  return (
    <Card
      id={item.id}
      type={typeOf(item)}
      name={item.name}
      {...item.waiting}
      // Something bought is only waited for. A service still has to happen.
      note={service ? item.note : null}
      noted={Boolean(item.note)}
      {...common}
      photo={service && common.photo}
      asking={asking && late}
      questions={
        <>
          {(open || (asking && late)) && (
            <Choices
              label={service ? 'When was it done?' : 'When did it arrive?'}
              options={arrivalChoices(item.order, today)}
              onChoose={onArrived}
            />
          )}
          {!open && question?.ask(() => {})}
          {open && (
            <Asks all={asks}>
              {/* It may be someone else's. Their own is in what has happened. */}
              {mayChange && (
                <button className="quiet" type="button" onClick={onNotOrdered}>
                  {service ? 'Not booked after all' : 'Not ordered after all'}
                </button>
              )}
            </Asks>
          )}
        </>
      }
      actions={
        !(open && late) && (
          <button
            className="primary"
            type="button"
            aria-label={`${arrived}: ${item.name}`}
            aria-expanded={late ? asking : undefined}
            onClick={() => (late ? setAsking(!asking) : onArrived(0))}
          >
            {arrived}
          </button>
        )
      }
    />
  );
}

interface RoutineProps extends Pick<CardProps, 'open' | 'unsent' | 'onToggle' | 'onEdit'> {
  routine: Routine;
  doing: Doing;
  occurrence: Occurrence;
  today: string;
  onDone: () => void;
  onOnce: (once: Once) => void;
}

/** A Routine that is for doing now. */
export function RoutineCard({
  routine,
  doing,
  occurrence,
  today,
  onDone,
  onOnce,
  ...common
}: RoutineProps) {
  const mayChange = useMayChange();
  return (
    <Card
      id={routine.id}
      type="repeats"
      name={routine.name}
      note={routine.note}
      noted={Boolean(routine.note)}
      setUp
      {...doing}
      {...common}
      questions={
        mayChange &&
        common.open && (
          <OnceAsk routine={routine} occurrence={occurrence} today={today} onOnce={onOnce} />
        )
      }
      actions={
        <button
          className="primary"
          type="button"
          aria-label={`Done: ${routine.name}`}
          onClick={onDone}
        >
          Done
        </button>
      }
    />
  );
}

/** One that isn't for doing yet. Only the Orbit view shows one. */
export function RestingRoutineCard({
  routine,
  clock,
  onEdit,
}: {
  routine: Routine;
  clock: Clock;
  onEdit: () => void;
}) {
  return (
    <section className="card" aria-label={routine.name}>
      <Top type="repeats" name={routine.name} onEdit={onEdit}>
        {routine.name}: {routineStanding(routine, clock)}
      </Top>
      <Note name={routine.name} note={routine.note} />
    </section>
  );
}

interface RestingProps extends Pick<CardProps, 'photo'> {
  item: Item;
  today: string;
  onReport: () => void;
  onEdit: () => void;
}

/** Something that needs nothing now. Only the Orbit view shows one. */
export function RestingCard({ item, today, photo, onReport, onEdit }: RestingProps) {
  return (
    <section className="card" aria-label={item.name}>
      <Top type={typeOf(item)} name={item.name} photo={photo} onEdit={onEdit}>
        {item.name}: {standing(item, today)}
      </Top>
      <Note name={item.name} note={item.note} />
      <div className="row">
        <button
          className="chip"
          type="button"
          aria-label={`${item.kind === 'service' ? 'Needed soon' : 'Running low'}: ${item.name}`}
          onClick={onReport}
        >
          {item.kind === 'service' ? 'Needed soon' : 'Running low'}
        </button>
      </div>
    </section>
  );
}
