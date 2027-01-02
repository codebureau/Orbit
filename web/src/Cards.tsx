import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from 'react';
import type { Item } from '../../shared/src/api.ts';
import { addDays, type Clock, dayName, daysFrom } from '../../shared/src/dates.ts';
import { asksMuch } from '../../shared/src/much.ts';
import { arrivalChoices, type Waiting } from '../../shared/src/onItsWay.ts';
import { lastFrom, type Past, type SaidFact, thisTime } from '../../shared/src/past.ts';
import type { Pressing } from '../../shared/src/pressing.ts';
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
import {
  asksLead,
  isSure,
  keepsDay,
  oneOffBy,
  standing,
  usually,
} from '../../shared/src/supply.ts';
import { type Type, typeName, typeOf } from '../../shared/src/types.ts';
import { type Asked, Asks } from './Asks.tsx';
import { Choices } from './Choices.tsx';
import { CountAsk } from './counting.tsx';
import { DayAsk } from './DayAsk.tsx';
import { Emoji } from './Emoji.tsx';
import { Glyph } from './Glyph.tsx';
import { heldUpAsks, type OnHeldUp } from './HeldUp.tsx';
import { InTurn } from './InTurn.tsx';
import { useMayChange } from './mayChange.ts';
import { Note } from './Note.tsx';
import { OnceAsk } from './OnceAsk.tsx';
import { ByAsk } from './OneOff.tsx';
import { FromAsk, factAsks, type Known, muchAsk, PriceAsk, productAsk } from './OrderFacts.tsx';
import { DUE_LABEL, LASTS, LEFT_LABEL, leadQuestion, leftChoices } from './questions.ts';
import { useFold } from './Standing.tsx';
import { Cue } from './Types.tsx';
import { Way, WayOut } from './Way.tsx';

/** `low` is null if nobody has noticed, and this is only an estimate. */
export type NeedingItem = Item & { advice: Advice };
export type ComingItem = Item & { order: NonNullable<Item['order']>; waiting: Waiting };

interface CardProps {
  type: Type;
  /** What it is, and how often, from `typeName`. */
  typed: string;
  name: string;
  /** Shown before its name. */
  emoji?: string | null;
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
  /** Someone here has just dealt with it, so it isn't a line until they say so. */
  justNow?: boolean;
  /** As a line it still has its main button, though it isn't this Person it needs. */
  late?: boolean;
  /** Something about it is still only on this phone. */
  unsent: boolean;
  onToggle: () => void;
  /** Who has taken it on, and the line that says so. Missing if nobody else is here. */
  whose?: string;
  who?: Asked;
  /** How much it needs someone. Missing if it doesn't yet. */
  pressing?: Pressing;
  /** Someone else has taken it on, so it isn't this Person it needs. */
  theirs?: boolean;
  /** Everything about it, or only the one question. */
  onEdit: (only?: 'note') => void;
}

/** What it is, with the way to change anything about it. */
function Top({
  mayChange,
  type,
  typed,
  name,
  emoji,
  photo,
  whose,
  pressing,
  children,
  onEdit,
  onFold,
}: Pick<
  CardProps,
  'type' | 'typed' | 'name' | 'emoji' | 'photo' | 'whose' | 'pressing' | 'onEdit'
> & {
  mayChange: boolean;
  children: ReactNode;
  /** Makes it a line again. */
  onFold?: () => void;
}) {
  return (
    <header>
      <div className="kind">
        {photo}
        <span className={pressing ? `badge ${pressing}` : 'badge'}>
          <Glyph of={type} />
        </span>
      </div>
      <div className="named">
        <div className="what">
          <h3>
            <Emoji of={emoji} />
            {children}
          </h3>
          <Cue type={type} name={typed} whose={whose} marked />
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
        {onFold && (
          <button
            className="icon fold"
            type="button"
            aria-label={`Show less: ${name}`}
            aria-expanded
            onClick={onFold}
          >
            <Glyph of="open" />
          </button>
        )}
      </div>
    </header>
  );
}

/** The same as `Top`, and nothing more until it is tapped. */
function Line({
  type,
  name,
  emoji,
  headline,
  whose,
  pressing,
  unsent,
  acts,
  onFold,
}: Pick<CardProps, 'type' | 'name' | 'emoji' | 'headline' | 'whose' | 'pressing' | 'unsent'> & {
  /** Its button says there is more to do, and leaves no room for an arrow. */
  acts: boolean;
  onFold: () => void;
}) {
  const stands = [headline, whose, unsent && 'Not sent yet'].filter(Boolean).join(' · ');
  return (
    <h3>
      <button
        className="fold"
        type="button"
        aria-label={stands ? `${name}: ${stands}` : name}
        aria-expanded={false}
        onClick={onFold}
      >
        <span className={pressing ? `badge ${pressing}` : 'badge'}>
          <Glyph of={type} />
        </span>
        <span className="says">
          <Emoji of={emoji} />
          {name}
          {stands && <span className="unseen">: </span>}
          {stands && (
            <span className="where">
              {headline}
              {headline && whose && ' · '}
              {whose && <span className="whose">{whose}</span>}
              {unsent && ' · Not sent yet'}
            </span>
          )}
        </span>
        {!acts && <Glyph of="open" />}
      </button>
    </h3>
  );
}

/**
 * One Item. `questions` sit above the buttons, and `lines` below them once it is opened: all that can be said
 * from here. `main` is the likely next action, and `actions` the others.
 */
function Card({
  id,
  mayChange,
  questions,
  lines = [],
  first,
  carryOn,
  hint,
  main,
  actions,
  last,
  setUp = false,
  ...props
}: CardProps & {
  id: string;
  mayChange: boolean;
  questions?: ReactNode;
  lines?: Asked[];
  /** The line that begins open. */
  first?: string;
  /** It has just moved here with that open. */
  carryOn?: boolean;
  /** What else can be said, but not yet. */
  hint?: ReactNode;
  main: ReactNode;
  actions?: ReactNode;
  /** Apart from the rest, at the end. */
  last?: ReactNode;
  /** All it asks when opened is how it is set up, so there is nothing there for some people. */
  setUp?: boolean;
}) {
  const mayShare = useMayChange();
  const {
    type,
    typed,
    name,
    emoji,
    headline,
    detail,
    note,
    photo,
    noted,
    open,
    asking = false,
    justNow = false,
    late = false,
    unsent,
    whose,
    who,
    pressing,
    theirs = false,
    onToggle,
    onEdit,
  } = props;
  const element = useRef<HTMLElement>(null);

  // A card that has just grown may be under the button at the bottom.
  const grown = open || asking;
  useEffect(() => {
    if (grown) element.current?.scrollIntoView({ block: 'center' });
  }, [grown]);

  const { folded, onFold } = useFold(id, open || (justNow && asking), justNow);
  /** Someone has just tapped it, so carry on from the button that takes its place. */
  const turned = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only once it has turned into the other
  useEffect(() => {
    if (!turned.current) return;
    turned.current = false;
    element.current?.querySelector<HTMLElement>('.fold')?.focus({ preventScroll: true });
    element.current?.scrollIntoView({ block: 'nearest' });
  }, [folded]);
  const fold =
    onFold &&
    (() => {
      turned.current = true;
      onFold();
    });

  if (folded && fold) {
    const acts = (pressing !== undefined && !theirs) || late;
    return (
      <section
        ref={element}
        className={pressing && !theirs ? 'card line' : 'card waits line'}
        aria-label={name}
        style={{ viewTransitionName: `item-${id}` }}
      >
        <Line {...{ type, name, emoji, headline, whose, pressing, unsent, acts }} onFold={fold} />
        {acts && main}
        {last}
      </section>
    );
  }
  return (
    <section
      ref={element}
      className={pressing && !theirs ? 'card' : 'card waits'}
      aria-label={name}
      style={{ viewTransitionName: `item-${id}` }}
    >
      <Top
        mayChange={mayChange}
        type={type}
        typed={typed}
        name={name}
        emoji={emoji}
        photo={photo}
        whose={whose}
        pressing={pressing}
        onEdit={onEdit}
        onFold={fold}
      >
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
            ...(mayShare && who ? [who] : []),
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
        {main}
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

type Common = Pick<
  CardProps,
  'photo' | 'open' | 'unsent' | 'whose' | 'who' | 'pressing' | 'theirs' | 'onToggle' | 'onEdit'
> & {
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
  onRanOut: OnRanOut;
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
  onRanOut,
  onHeldUp,
  onWhyHeldUp,
  justHeldUp,
  heldUpBy,
  ...common
}: NeedingProps) {
  const mayChange = useMayChange(item);
  const { open } = common;
  const mayAdd = useMayChange();
  const service = item.kind === 'service';
  // Nobody has said it needs booking, so it isn't taken to.
  const local = item.leadDays === 0 || (service && item.leadDays === null);
  const counts = !service && Boolean(item.uses?.length);
  const [ordered, gotIt] = service ? ['Booked', 'Done'] : ['Ordered', 'Got it'];
  const shop = shopFor(item);
  const lead = leadQuestion(item.kind);
  const unsaid = mayChange && asksLead(item);
  const { low, heldUp } = item;
  const isHeldUp = heldUp !== undefined && heldUp.until > today;
  const asksWhy = justHeldUp && isHeldUp && !heldUp.why;
  const { past = [] } = item;
  const [before] = past;
  /** Of the last that says, as the card does while closed. */
  const linesOf = (one: Past | undefined) =>
    one ? factAsks(one, item.kind, known, (fact) => onFact(one.id, fact)) : [];
  const from = [
    ...linesOf(past.find(({ supplier }) => supplier) ?? before).slice(0, 2),
    ...linesOf(past.find(({ price }) => typeof price === 'number') ?? before).slice(2),
  ];
  /** How long there is, one way or another. How long it takes follows, if nobody has said. */
  const go = (done: (next?: string) => void) => done(unsaid ? 'lead' : undefined);
  const keeps = keepsDay(item);
  const lasts: Asked[] = [
    ...(low && !keeps
      ? [
          {
            id: 'lasts',
            fact: low.neededOn ? 'Needed by' : service ? 'It can wait' : 'It will last',
            known: low.neededOn
              ? dayName(low.neededOn, today)
              : low.lastsDays === null || item.ranOut
                ? undefined
                : sentence(duration(low.lastsDays)),
            ask: (done: (next?: string) => void) => (
              <LastsAsk
                low={low}
                service={service}
                unsaid={item.ranOut !== undefined}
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
    ...(service && (!low || keeps)
      ? [
          {
            id: 'due',
            fact: isSure(item) || low?.neededOn ? 'Due' : 'Due about',
            known: dayName(item.advice.neededBy, today),
            ask: (done: (next?: string) => void) => (
              <DayAsk
                label={DUE_LABEL}
                from={today}
                // What was noticed can be due no further off than that.
                to={low ? addDays(low.noticedOn, LONGEST_LASTS_DAYS) : undefined}
                chosen={item.advice.neededBy}
                onChoose={(day) => {
                  go(done);
                  if (low) onLasts(Math.max(0, daysFrom(low.noticedOn, day)), day);
                  else onLeft(daysFrom(today, day));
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
            fact: service ? 'Booked ahead' : 'Usually takes',
            known:
              item.leadDays === null
                ? undefined
                : local
                  ? service
                    ? 'Not needed'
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
    ...ranOutAsk(item, today, onRanOut),
    ...heldUpAsks(item, today, onHeldUp, heldUpBy ? undefined : onWhyHeldUp),
    ...from.map((one) => ({
      ...one,
      ...(one.id !== 'link' && { fact: `Last ${one.fact.toLowerCase()}` }),
    })),
  ];
  const order = (
    <button
      // With no hurry, nothing is solid.
      className={isHeldUp || local ? 'chip' : 'primary'}
      type="button"
      aria-label={`${ordered}: ${item.name}`}
      onClick={onOrdered}
    >
      {ordered}
    </button>
  );
  const got = (
    <button
      className={local && !isHeldUp ? 'primary' : 'chip'}
      type="button"
      aria-label={`${gotIt}: ${item.name}`}
      onClick={onGotIt}
    >
      {gotIt}
    </button>
  );
  return (
    <Card
      mayChange={mayChange}
      id={item.id}
      type={typeOf(item)}
      typed={typeName(item)}
      name={item.name}
      emoji={item.emoji}
      headline={item.advice.headline}
      detail={[
        item.advice.detail,
        isHeldUp && heldUpBy && `Said by ${heldUpBy}.`,
        usually(item),
        thisTime(item) || (!common.open && lastFrom(item)),
      ]
        .filter(Boolean)
        .join(' ')}
      note={item.note}
      noted={Boolean(item.note)}
      {...common}
      questions={
        <>
          {mayAdd && open && low?.neededOn && !item.regular && !service && !item.uses?.length && (
            <Way hint="Orbit can work out each day" onGo={onRegular}>
              Is it for something regular?
            </Way>
          )}
          {unsaid && !open && <Choices {...lead} chosen={item.leadDays} onChoose={onLead} />}
          {shop && (
            <WayOut to={shop.link} hint={shop.name === shop.site ? undefined : shop.site}>
              {service ? (local ? 'Go to' : 'Book with') : local ? 'Buy from' : 'Order from'}{' '}
              {shop.name}
            </WayOut>
          )}
        </>
      }
      lines={lines}
      justNow={justHeldUp}
      carryOn={asksWhy}
      first={
        asksWhy
          ? 'why'
          : unsaid && low && low.lastsDays !== null
            ? 'lead'
            : item.ranOut
              ? undefined
              : lasts[0]?.id
      }
      hint={
        !before &&
        `${service ? 'Who it is with' : 'Where it is from'} and what it cost are asked once you say ${local ? gotIt : ordered}.`
      }
      main={local ? got : order}
      // It may still turn out to need booking.
      actions={local ? asksLead(item) && order : got}
    />
  );
}

/** The id of what was said, to take it back. Null to say it now. */
type OnRanOut = (taken: string | null) => void;

/** That there is none left: one tap, and it can be taken back there. Nobody runs out of a service. */
function ranOutAsk(
  { kind, ranOut }: Pick<Item, 'kind' | 'ranOut'>,
  today: string,
  onRanOut: OnRanOut,
): Asked[] {
  if (kind === 'service') return [];
  if (!ranOut) {
    return [{ id: 'ranOut', fact: 'It has run out', offer: 'Say so', onGo: () => onRanOut(null) }];
  }
  return [
    {
      id: 'ranOut',
      fact: 'It ran out',
      known: sentence(dayName(ranOut.on, today)),
      ask: (done) => (
        <div className="row">
          <button
            className="chip"
            type="button"
            onClick={() => {
              done();
              onRanOut(ranOut.id);
            }}
          >
            It hasn’t run out
          </button>
        </div>
      ),
    },
  ];
}

const A_DAY = 0;

/** Roughly how long it will last, or the very day it is needed. */
function LastsAsk({
  low,
  service,
  unsaid,
  today,
  onLasts,
}: Pick<NeedingProps, 'today' | 'onLasts'> & {
  low: NonNullable<Item['low']>;
  service: boolean;
  /** It has run out, so how long it was to last is no longer so. */
  unsaid: boolean;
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
      chosen={day ? A_DAY : unsaid ? undefined : lastsDays}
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
  const mayChange = useMayChange(item);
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
  const done = (
    <button
      className={advice && !books ? 'primary' : 'chip'}
      type="button"
      aria-label={`Done: ${item.name}`}
      onClick={onDone}
    >
      Done
    </button>
  );
  return (
    <Card
      mayChange={mayChange}
      id={item.id}
      type={typeOf(item)}
      typed={typeName(item)}
      name={item.name}
      emoji={item.emoji}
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
                            ? 'Not needed'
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
      main={books ? booked : done}
      actions={books ? done : booked}
    />
  );
}

interface ComingProps extends Common {
  item: ComingItem;
  today: string;
  onRanOut: OnRanOut;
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

export function ComingCard({
  item,
  today,
  onLead,
  onRanOut,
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
  const mayChange = useMayChange(item);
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
    ...(asksMuch(item) || item.product
      ? [productAsk(item.order, known, onFact), muchAsk(item.order, known, onFact)]
      : []),
    ...factAsks(item.order, item.kind, known, onFact, onEmail),
    ...(service || !mayChange ? [] : [takes]),
    ...ranOutAsk(item, today, onRanOut),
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

  return (
    <Card
      mayChange={mayChange}
      id={item.id}
      type={typeOf(item)}
      typed={typeName(item)}
      name={item.name}
      emoji={item.emoji}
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
      justNow={justNow}
      questions={
        <>
          {open && late && when}
          <InTurn
            question={question}
            next={next}
            name={item.name}
            justNow={justNow}
            onSkip={() => question && onSkip(question)}
          >
            {question && questions[question]?.()}
          </InTurn>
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
      late={late}
      main={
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

interface RoutineProps
  extends Pick<
    CardProps,
    'open' | 'unsent' | 'whose' | 'who' | 'pressing' | 'theirs' | 'onToggle' | 'onEdit'
  > {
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
  const mayChange = useMayChange(routine);
  return (
    <Card
      mayChange={mayChange}
      id={routine.id}
      type="repeats"
      typed={typeName(routine)}
      name={routine.name}
      emoji={routine.emoji}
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
      main={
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
  whose,
  onEdit,
}: {
  routine: Routine;
  whose?: string;
  clock: Clock;
  onEdit: () => void;
}) {
  return (
    <section className="card waits" aria-label={routine.name}>
      <Top
        mayChange={useMayChange(routine)}
        type="repeats"
        typed={typeName(routine)}
        name={routine.name}
        emoji={routine.emoji}
        whose={whose}
        onEdit={onEdit}
      >
        {routine.name}: {routineStanding(routine, clock)}
      </Top>
      <Note name={routine.name} note={routine.note} />
    </section>
  );
}

interface RestingProps extends Pick<CardProps, 'photo' | 'whose'> {
  item: Item;
  today: string;
  onReport: () => void;
  onEdit: () => void;
}

/** Something that needs nothing now. Only the Orbit view shows one. */
export function RestingCard({ item, today, photo, whose, onReport, onEdit }: RestingProps) {
  return (
    <section className="card waits" aria-label={item.name}>
      <Top
        mayChange={useMayChange(item)}
        type={typeOf(item)}
        typed={typeName(item)}
        name={item.name}
        emoji={item.emoji}
        photo={photo}
        whose={whose}
        onEdit={onEdit}
      >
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
