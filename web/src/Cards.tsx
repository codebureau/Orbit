import { type ComponentProps, Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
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
import {
  type Advice,
  duration,
  LONGEST_LASTS_DAYS,
  sentence,
} from '../../shared/src/runningLow.ts';
import { shopFor, supplierFact } from '../../shared/src/shops.ts';
import { oneOffBy, standing, usually } from '../../shared/src/supply.ts';
import { type Type, typeOf } from '../../shared/src/types.ts';
import { type Asked, Asks } from './Asks.tsx';
import { Choices } from './Choices.tsx';
import { CountAsk } from './counting.tsx';
import { DayAsk } from './DayAsk.tsx';
import { Glyph } from './Glyph.tsx';
import { heldUpAsks, type OnHeldUp } from './HeldUp.tsx';
import { useMayChange } from './mayChange.ts';
import { Note } from './Note.tsx';
import { OnceAsk } from './OnceAsk.tsx';
import { ByAsk } from './OneOff.tsx';
import { FromAsk, factAsks, type Known, PriceAsk } from './OrderFacts.tsx';
import { DUE_LABEL, LASTS, LEFT_LABEL, leadQuestion, leftChoices } from './questions.ts';
import { Cue } from './Types.tsx';
import { Way, WayOut } from './Way.tsx';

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

/**
 * One Item. `questions` sit above the buttons, and `lines` below them once it is opened: all that can be said
 * from here. The likely next action comes first in `actions`.
 */
function Card({
  id,
  questions,
  lines = [],
  first,
  carryOn,
  hint,
  actions,
  last,
  setUp = false,
  ...props
}: CardProps & {
  id: string;
  questions?: ReactNode;
  lines?: Asked[];
  /** The line that begins open. */
  first?: string;
  /** It has just moved here with that open. */
  carryOn?: boolean;
  /** What else can be said, but not yet. */
  hint?: ReactNode;
  actions: ReactNode;
  /** Apart from the rest, at the end. */
  last?: ReactNode;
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
      {open && (
        <Asks
          first={first}
          carryOn={carryOn}
          all={[
            ...lines,
            ...(mayChange
              ? [
                  {
                    id: 'note',
                    fact: 'Note',
                    known: noted ? 'Change' : undefined,
                    spoken: `${noted ? 'Change the note' : 'Add a note'}: ${name}`,
                    onGo: () => onEdit('note'),
                  },
                ]
              : []),
          ]}
        />
      )}
      {open && hint && <p>{hint}</p>}
      <div className="row">
        {actions}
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
      {last}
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
  known: Known;
  /** Something about the last order. */
  onFact: (orderId: string, fact: SaidFact) => void;
  onHeldUp: OnHeldUp;
  onWhyHeldUp: (why: string | null) => void;
  /** Someone here has just said it can't be ordered yet, so why is asked. */
  justHeldUp: boolean;
  /** Who said so, if it was someone else. */
  heldUpBy?: string;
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
  known,
  onFact,
  onHeldUp,
  onWhyHeldUp,
  justHeldUp,
  heldUpBy,
  ...common
}: NeedingProps) {
  const mayChange = useMayChange();
  const { open } = common;
  const local = item.leadDays === 0;
  const service = item.kind === 'service';
  const counts = !service && Boolean(item.uses?.length);
  const [ordered, gotIt] = service ? ['Booked', 'Done'] : ['Ordered', 'Got it'];
  const shop = shopFor(item);
  const lead = leadQuestion(item.kind);
  const unsaid = mayChange && item.leadDays === null;
  const { low, heldUp } = item;
  const isHeldUp = heldUp !== undefined && heldUp.until > today;
  const asksWhy = justHeldUp && isHeldUp && !heldUp.why;
  const [before] = item.past ?? [];
  const from = before && factAsks(before, item.kind, known, (fact) => onFact(before.id, fact));
  /** How long there is, one way or another. How long it takes follows, if nobody has said. */
  const go = (done: (next?: string) => void) => done(unsaid ? 'lead' : undefined);
  const lasts: Asked[] = [
    ...(low
      ? [
          {
            id: 'lasts',
            fact: low.neededOn ? 'Needed by' : service ? 'It can wait' : 'It will last',
            known: low.neededOn
              ? dayName(low.neededOn, today)
              : low.lastsDays === null
                ? undefined
                : sentence(duration(low.lastsDays)),
            ask: (done: (next?: string) => void) => (
              <LastsAsk
                low={low}
                service={service}
                today={today}
                onLasts={(days, on) => {
                  go(done);
                  onLasts(days, on);
                }}
              />
            ),
          },
        ]
      : []),
    ...(!low && service
      ? [
          {
            id: 'due',
            fact: 'Due about',
            known: dayName(item.advice.neededBy, today),
            ask: (done: (next?: string) => void) => (
              <DayAsk
                label={DUE_LABEL}
                from={today}
                chosen={item.advice.neededBy}
                onChoose={(day) => {
                  go(done);
                  onLeft(daysFrom(today, day));
                }}
              />
            ),
          },
        ]
      : []),
    ...(counts
      ? [
          {
            id: 'count',
            fact: 'How many are left',
            ask: (done: (next?: string) => void) => (
              <CountAsk
                item={item}
                onCount={(change) => {
                  go(done);
                  onCount(change);
                }}
              />
            ),
          },
        ]
      : []),
    ...(!low && !service && !counts
      ? [
          {
            id: 'left',
            fact: 'How much is left',
            ask: (done: (next?: string) => void) => (
              <Choices
                label={LEFT_LABEL}
                options={item.orderLasts ? leftChoices(item.orderLasts) : LASTS}
                onChoose={(days) => {
                  go(done);
                  onLeft(days);
                }}
              />
            ),
          },
        ]
      : []),
  ];
  const lines: Asked[] = [
    ...lasts,
    ...(mayChange
      ? [
          {
            id: 'lead',
            fact: service ? 'Usually booked ahead' : 'Usually takes',
            known:
              item.leadDays === null
                ? undefined
                : local
                  ? service
                    ? 'You do it yourself'
                    : 'You buy it locally'
                  : sentence(duration(item.leadDays)),
            ask: (done: (next?: string) => void) => (
              <Choices
                {...lead}
                chosen={item.leadDays}
                onChoose={(days) => {
                  done();
                  onLead(days);
                }}
              />
            ),
          },
        ]
      : []),
    ...heldUpAsks(item, today, onHeldUp, heldUpBy ? undefined : onWhyHeldUp),
    ...(from ?? []).map((one) => ({
      ...one,
      ...(one.id !== 'link' && { fact: `Last ${one.fact.toLowerCase()}` }),
    })),
  ];
  return (
    <Card
      id={item.id}
      type={typeOf(item)}
      name={item.name}
      headline={item.advice.headline}
      detail={[
        item.advice.detail,
        isHeldUp && heldUpBy && `Said by ${heldUpBy}.`,
        usually(item),
        !common.open && lastFrom(item),
      ]
        .filter(Boolean)
        .join(' ')}
      note={item.note}
      noted={Boolean(item.note)}
      {...common}
      questions={
        <>
          {mayChange &&
            open &&
            low?.neededOn &&
            !item.regular &&
            !service &&
            !item.uses?.length && (
              <Way hint="Orbit can work out each day" onGo={onRegular}>
                Is it for something regular?
              </Way>
            )}
          {unsaid && !open && <Choices {...lead} chosen={item.leadDays} onChoose={onLead} />}
          {shop && (
            <WayOut to={shop.link} hint={shop.name === shop.site ? undefined : shop.site}>
              {service ? 'Book with' : local ? 'Buy from' : 'Order from'} {shop.name}
            </WayOut>
          )}
        </>
      }
      lines={lines}
      carryOn={asksWhy}
      first={asksWhy ? 'why' : unsaid && low && low.lastsDays !== null ? 'lead' : lasts[0]?.id}
      hint={
        !before &&
        `${service ? 'Who it is with' : 'Where it is from'} and what it cost are asked once you say ${ordered}.`
      }
      actions={
        <>
          {!local && (
            <button
              // With no hurry, nothing is solid.
              className={isHeldUp ? 'chip' : 'primary'}
              type="button"
              aria-label={`${ordered}: ${item.name}`}
              onClick={onOrdered}
            >
              {ordered}
            </button>
          )}
          <button
            className={local && !isHeldUp ? 'primary' : 'chip'}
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
      first="by"
      lines={
        mayChange
          ? [
              {
                id: 'by',
                fact: 'Do it by',
                known: by
                  ? sentence(dayName(by, today))
                  : item.by
                    ? 'When you have time'
                    : undefined,
                ask: (done) => (
                  <ByAsk
                    today={today}
                    chosen={by ?? item.by ?? null}
                    onChoose={(value) => {
                      done();
                      onBy(value);
                    }}
                  />
                ),
              },
              ...(by
                ? [
                    {
                      id: 'lead',
                      fact: 'Book it ahead',
                      known:
                        item.leadDays === null
                          ? undefined
                          : item.leadDays === 0
                            ? 'You do it yourself'
                            : sentence(duration(item.leadDays)),
                      ask: (done: () => void) => (
                        <Choices
                          {...leadQuestion(item.kind)}
                          chosen={item.leadDays}
                          onChoose={(days) => {
                            done();
                            onLead(days);
                          }}
                        />
                      ),
                    },
                  ]
                : []),
            ]
          : []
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
  known: Known;
  onFact: (fact: SaidFact) => void;
  /** Whether it was ordered today and is the one to ask about, and only just, so it is shown. */
  fresh: boolean;
  justNow: boolean;
  /** Questions put aside, so they aren't asked again. */
  skipped: string[];
  onSkip: (question: string) => void;
  onEmail: () => void;
}

/**
 * What to ask about an order without its card being opened, one at a time. How long it takes and the
 * day of a booking matter whenever they are missing. The rest is asked once, while it is fresh.
 */
export function toAsk(
  { order, kind, leadDays }: ComingItem,
  { fresh, mayChange, skipped }: { fresh: boolean; mayChange: boolean; skipped: string[] },
): string[] {
  const service = kind === 'service';
  return [
    service && !order.expectedOn && 'day',
    fresh && !order.supplier && 'from',
    fresh && typeof order.price !== 'number' && 'cost',
    mayChange && !service && leadDays === null && !order.expectedOn && 'lead',
  ].filter((one): one is string => Boolean(one) && !skipped.includes(`${order.id} ${one}`));
}

/** So it is plain that there is more, and what. */
const NEXT: Record<string, string> = {
  from: 'where it is from',
  cost: 'what it cost',
  lead: 'how long it usually takes',
};

export function ComingCard({
  item,
  today,
  onLead,
  onExpected,
  onArrived,
  onNotOrdered,
  known,
  onFact,
  fresh,
  justNow,
  skipped,
  onSkip,
  onEmail,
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
  const day: Asked = {
    id: 'day',
    fact: service ? 'Booked for' : 'Due',
    known: expectedOn ? dayName(expectedOn, today) : undefined,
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
    fact: 'Usually takes',
    known: item.leadDays === null ? undefined : duration(item.leadDays),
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
  const asks = [
    day,
    ...factAsks(item.order, item.kind, known, onFact, onEmail),
    ...(service || !mayChange ? [] : [takes]),
  ];
  const [question, next] = open || asking ? [] : toAsk(item, { fresh, mayChange, skipped });
  const nothing = () => {};
  const when = (
    <Choices
      label={service ? 'When was it done?' : 'When did it arrive?'}
      options={arrivalChoices(item.order, today)}
      onChoose={onArrived}
    />
  );
  const questions: Record<string, () => ReactNode> = {
    day: () => day.ask?.(nothing),
    from: () => (
      <FromAsk
        service={service}
        known={known}
        onEmail={onEmail}
        onChoose={(value) => {
          const said = supplierFact(item.order, value);
          if (said) onFact(said);
        }}
      />
    ),
    cost: () => (
      <PriceAsk
        onChoose={(value) => onFact({ what: 'price', value })}
        onSame={() => onSkip('cost')}
      />
    ),
    lead: () => takes.ask?.(nothing),
  };

  // The button just used has gone, so carry on from the next question. Only in the card it was in, or the
  // one it made: several can change at once.
  const place = useRef<HTMLDivElement>(null);
  const was = useRef(justNow ? undefined : question);
  const here = place.current ? place.current.contains(document.activeElement) : justNow;
  useEffect(() => {
    if (here && was.current !== question && document.activeElement === document.body) {
      place.current?.focus({ preventScroll: true });
    }
    was.current = question;
  }, [question, here]);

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
      onToggle={() => {
        setAsking(false);
        common.onToggle();
      }}
      photo={service && common.photo}
      asking={asking || (justNow && question !== undefined)}
      questions={
        <>
          {open && late && when}
          <div ref={place} tabIndex={-1} className="next">
            {question && (
              <Fragment key={question}>
                {questions[question]?.()}
                <button
                  className="quiet"
                  type="button"
                  aria-label={`Skip: ${item.name}`}
                  onClick={() => onSkip(question)}
                >
                  Skip
                </button>
                {next && <p>Next: {NEXT[next]}</p>}
              </Fragment>
            )}
          </div>
        </>
      }
      lines={asks}
      last={
        <>
          {/* Below, so the button that asks it stays where it is. */}
          {asking && !(open && late) && when}
          {/* It may be someone else's. Their own is in what has happened. */}
          {open && mayChange && (
            <div className="row apart">
              <button className="quiet" type="button" onClick={onNotOrdered}>
                {service ? 'Not booked after all' : 'Not ordered after all'}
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
            aria-label={`${arrived}: ${item.name}`}
            aria-expanded={late || open ? asking : undefined}
            // Opened, there is time to say which day. Otherwise it is today, in one tap.
            onClick={() => (late || open ? setAsking(!asking) : onArrived(0))}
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
