import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { flushSync } from 'react-dom';
import type { Household, Item, Person } from '../../shared/src/api.ts';
import { todayIn } from '../../shared/src/dates.ts';
import { cleanName, sameName } from '../../shared/src/names.ts';
import { arrivalChoices, onItsWay, type Waiting } from '../../shared/src/onItsWay.ts';
import { type Advice, advise } from '../../shared/src/runningLow.ts';
import { UNREACHABLE } from './api.ts';
import { Choices } from './Choices.tsx';
import { Orbit } from './Orbit.tsx';
import { Sheet } from './Sheet.tsx';
import { Store, type View } from './store.ts';

const LASTS = [
  { value: 3, label: 'A few days' },
  { value: 7, label: 'A week' },
  { value: 14, label: 'Two weeks' },
];
const LEAD = [
  { value: 0, label: 'I buy it locally' },
  { value: 3, label: 'A few days' },
  { value: 7, label: 'A week' },
  { value: 14, label: 'Two weeks' },
];
const LEAD_LABEL = 'How long does it usually take to arrive?';
const NOTICE_MS = 8000;
const DOUBLE_TAP_MS = 400;
const MINUTE_MS = 60_000;

type LowItem = Item & { low: NonNullable<Item['low']>; advice: Advice };
type ComingItem = Item & { order: NonNullable<Item['order']>; waiting: Waiting };
interface Notice {
  text: string;
  undo?: () => void;
  /** The report this is about, which may turn out to have been made by someone else already. */
  reported?: { lowId: string; name: string };
  /** The same, for an order. */
  ordered?: { orderId: string; itemId: string; name: string };
}

/** Lets a card be seen moving to its new place, where the browser can and the person hasn't opted out. */
function moving(update: () => void) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still || !document.startViewTransition) update();
  else document.startViewTransition(() => flushSync(update));
}

interface HomeProps {
  person: Person;
  household: Household;
  onSignedOut: () => void;
}

export function Home({ person, household, onSignedOut }: HomeProps) {
  const [store] = useState(() => new Store(person, household));
  const { items, waiting, problem } = useSyncExternalStore(store.subscribe, store.view);
  const [open, setOpen] = useState<string>();
  const [reporting, setReporting] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [today, setToday] = useState(() => todayIn(household.timeZone, new Date()));
  const heading = useRef<HTMLHeadingElement>(null);
  const acted = useRef(false);
  const sentAway = useRef({ id: '', at: Number.NEGATIVE_INFINITY });

  useEffect(() => {
    store.onRefused = (text) => setNotice({ text });
    store.onSignedOut = onSignedOut;
    return store.start();
  }, [store, onSignedOut]);

  // Midnight can pass while someone is looking, or while the phone sleeps.
  useEffect(() => {
    const tick = () => setToday(todayIn(household.timeZone, new Date()));
    const clock = setInterval(tick, MINUTE_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(clock);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [household.timeZone]);

  // When the button just used has gone, carry on from the top instead of losing the reader's place.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only after the Items have changed
  useEffect(() => {
    if (acted.current && document.activeElement === document.body) heading.current?.focus();
    acted.current = false;
  }, [items]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  /** For the button that sends a card away: a double tap must not also press the next card's. */
  function once(itemId: string, work: () => void) {
    const { id, at } = sentAway.current;
    if (id !== itemId && performance.now() - at < DOUBLE_TAP_MS) return;
    sentAway.current = { id: itemId, at: performance.now() };
    work();
  }

  function act(change: Parameters<Store['do']>[0], next?: Notice, opened = open) {
    moving(() => {
      acted.current = true;
      store.do(change);
      setNotice(next);
      setOpen(opened);
    });
  }

  function report(itemId: string, name: string, isNew: boolean) {
    const lowId = crypto.randomUUID();
    setReporting(false);
    act(
      isNew ? { kind: 'add', itemId, name, lowId } : { kind: 'report', itemId, lowId },
      {
        text: `${name} is running low`,
        reported: { lowId, name },
        undo: () => act({ kind: 'undoReport', itemId, lowId, addedItem: isNew }),
      },
      itemId,
    );
  }

  const reportItem = (item: Item) => report(item.id, item.name, false);

  /** Someone typing the name of an Item they already have means that Item. */
  function reportNamed(name: string) {
    const known = items?.find((item) => sameName(item.name, name));
    if (known?.low || known?.order) {
      setReporting(false);
      setOpen(known.id);
    } else if (known) reportItem(known);
    else report(crypto.randomUUID(), cleanName(name), true);
  }

  const low = (items ?? [])
    .flatMap((item): LowItem[] =>
      item.low && !item.order
        ? [{ ...item, low: item.low, advice: advise(item.low, item.leadDays, today) }]
        : [],
    )
    .sort((a, b) => urgency(a.advice).localeCompare(urgency(b.advice)));
  const soon = low.filter((item) => item.advice.soon);
  const later = low.filter((item) => !item.advice.soon);

  const coming = (items ?? [])
    .flatMap((item): ComingItem[] =>
      item.order
        ? [
            {
              ...item,
              order: item.order,
              waiting: onItsWay(item.order, item.low, item.leadDays, today),
            },
          ]
        : [],
    )
    .sort((a, b) => expected(a).localeCompare(expected(b)));

  const { reported } = notice ?? {};
  const settled = !waiting.some((c) => 'lowId' in c && c.lowId === reported?.lowId);
  const alreadyLow =
    settled && !items?.some((item) => item.low?.id === reported?.lowId) ? reported : undefined;

  const tooLate = (name: string) =>
    items?.some((item) => item.low && sameName(item.name, name))
      ? `${name} was already running low`
      : `${name} has already been dealt with`;

  /** What to say instead of the notice, if someone else had already done it. */
  function already(): string | undefined {
    if (alreadyLow) return tooLate(alreadyLow.name);
    const mine = notice?.ordered;
    if (!mine || waiting.some((c) => 'orderId' in c && c.orderId === mine.orderId)) return;
    const now = items?.find((item) => item.id === mine.itemId)?.order;
    return now && now.id !== mine.orderId ? `${mine.name} was already on its way` : undefined;
  }
  const instead = already();

  const connection = (
    <p className="connection" role="status">
      {problem && connectionWords(problem, waiting.length)}
    </p>
  );

  const common = (item: Item) => ({
    open: open === item.id,
    onToggle: () => setOpen(open === item.id ? undefined : item.id),
    unsent: problem !== undefined && waiting.some((change) => change.itemId === item.id),
    onLead: (days: number) => act({ kind: 'lead', itemId: item.id, days }),
  });

  function ordered({ id: itemId, name }: Item) {
    const orderId = crypto.randomUUID();
    act(
      { kind: 'ordered', itemId, orderId },
      {
        text: `Ordered: ${name}`,
        ordered: { orderId, itemId, name },
        undo: () => act({ kind: 'undoOrdered', itemId, orderId, everyone: false }),
      },
      '',
    );
  }

  function arrived({ id: itemId, name, order, low }: ComingItem, daysAgo: number | null) {
    act(
      { kind: 'arrived', itemId, orderId: order.id, daysAgo },
      {
        text: `Arrived: ${name}`,
        undo: () => act({ kind: 'undoArrived', itemId, orderId: order.id, order, low }),
      },
      '',
    );
  }

  const comingCard = (item: ComingItem) => (
    <ComingCard
      key={item.id}
      item={item}
      today={today}
      {...common(item)}
      onArrived={(daysAgo) => once(item.id, () => arrived(item, daysAgo))}
      onNotOrdered={() =>
        act(
          { kind: 'undoOrdered', itemId: item.id, orderId: item.order.id, everyone: true },
          {
            text: `Not ordered: ${item.name}`,
            undo: () => {
              const { id: itemId, order } = item;
              act({ kind: 'keepOrder', itemId, orderId: order.id, order });
            },
          },
          '',
        )
      }
    />
  );

  const card = (item: LowItem) => (
    <LowCard
      key={item.id}
      item={item}
      {...common(item)}
      onOrdered={() => once(item.id, () => ordered(item))}
      onLasts={(days) => act({ kind: 'lasts', itemId: item.id, lowId: item.low.id, days })}
      onGotIt={() =>
        once(item.id, () =>
          act(
            { kind: 'gotIt', itemId: item.id, lowId: item.low.id },
            {
              text: `Got ${item.name}`,
              undo: () =>
                act({ kind: 'undoGotIt', itemId: item.id, lowId: item.low.id, low: item.low }),
            },
          ),
        )
      }
    />
  );

  return (
    <>
      {!items && problem && (
        <div className="calm">
          <p role="alert">{UNREACHABLE}</p>
          <button className="primary" type="button" onClick={() => store.sync()}>
            Try again
          </button>
        </div>
      )}
      {items && low.length + coming.length === 0 && (
        <div className="calm">
          <Orbit />
          <h1 ref={heading} tabIndex={-1}>
            All quiet
          </h1>
          <p>Nothing needs you right now.</p>
          {connection}
        </div>
      )}
      {low.length + coming.length > 0 && (
        <div className="cards">
          <h1 ref={heading} tabIndex={-1}>
            {needsYou(soon.length)}
          </h1>
          {connection}
          {soon.map(card)}
          {coming.length > 0 && <h2>On its way</h2>}
          {coming.map(comingCard)}
          {later.length > 0 && <h2>Coming up</h2>}
          {later.map(card)}
        </div>
      )}
      <div className="at-hand">
        <div role="status">
          {notice && (
            <div className="notice">
              <p>{instead ?? notice.text}</p>
              {notice.undo && !instead && (
                <button type="button" onClick={notice.undo}>
                  Undo
                </button>
              )}
            </div>
          )}
        </div>
        {items && (
          <button className="report" type="button" onClick={() => setReporting(true)}>
            Running low
          </button>
        )}
      </div>
      {reporting && (
        <ReportSheet
          items={(items ?? []).filter((item) => !item.low && !item.order)}
          onPick={reportItem}
          onName={reportNamed}
          onClose={() => setReporting(false)}
        />
      )}
    </>
  );
}

function connectionWords(problem: NonNullable<View['problem']>, waiting: number): string {
  const what = problem === 'trouble' ? 'Orbit is having trouble.' : 'Can’t reach Orbit.';
  if (waiting === 0) return `${what} This is what this phone last knew.`;
  const changes = waiting === 1 ? 'One change' : `${waiting} changes`;
  return `${what} ${changes} will be sent when it’s back.`;
}

const expected = ({ order, waiting }: ComingItem) => waiting.expectedOn ?? order.orderedOn;
const urgency = (advice: Advice) => advice.actBy ?? advice.neededBy;

function needsYou(count: number): string {
  if (count === 0) return 'Nothing needs you yet';
  if (count === 1) return 'One thing needs you';
  const words = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  return `${words[count - 2] ?? count} things need you`;
}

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
}

/** One Item. `questions` sit above the buttons; the likely next action comes first in `actions`. */
function Card({
  id,
  questions,
  actions,
  ...props
}: CardProps & { id: string; questions: ReactNode; actions: ReactNode }) {
  const { name, headline, detail, open, asking = false, unsent, onToggle } = props;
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

type Common = Pick<CardProps, 'open' | 'unsent' | 'onToggle'> & { onLead: (days: number) => void };

interface LowProps extends Common {
  item: LowItem;
  onLasts: (days: number) => void;
  onOrdered: () => void;
  onGotIt: () => void;
}

function LowCard({ item, onLasts, onLead, onOrdered, onGotIt, ...common }: LowProps) {
  const { open } = common;
  const local = item.leadDays === 0;
  return (
    <Card
      id={item.id}
      name={item.name}
      {...item.advice}
      {...common}
      questions={
        <>
          {open && (
            <Choices
              label="How long will it last from when you noticed?"
              options={LASTS}
              chosen={item.low.lastsDays}
              onChoose={onLasts}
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

function ComingCard({ item, today, onLead, onArrived, onNotOrdered, ...common }: ComingProps) {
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

interface ReportProps {
  items: Item[];
  onPick: (item: Item) => void;
  onName: (name: string) => void;
  onClose: () => void;
}

function ReportSheet({ items, onPick, onName, onClose }: ReportProps) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    if (name) onName(name);
  }

  return (
    <Sheet title="What’s running low?" onClose={onClose}>
      {items.length > 0 && (
        <div className="row">
          {items.map((item) => (
            <button key={item.id} className="chip" type="button" onClick={() => onPick(item)}>
              {item.name}
            </button>
          ))}
        </div>
      )}
      <form className="add" onSubmit={submit}>
        <label className="field">
          {items.length > 0 ? 'Something else' : 'What is it?'}
          <input name="name" required maxLength={60} autoComplete="off" />
        </label>
        <button className="primary" type="submit">
          Add
        </button>
      </form>
    </Sheet>
  );
}
