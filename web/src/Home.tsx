import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import type { Household, Item, Person } from '../../shared/src/api.ts';
import { todayIn } from '../../shared/src/dates.ts';
import { cleanName, sameName } from '../../shared/src/names.ts';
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
const NOTICE_MS = 8000;
const MINUTE_MS = 60_000;

type LowItem = Item & { low: NonNullable<Item['low']>; advice: Advice };
interface Notice {
  text: string;
  undo?: () => void;
  /** The report this is about, which may turn out to have been made by someone else already. */
  reported?: { lowId: string; name: string };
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

  function act(change: Parameters<Store['do']>[0], next?: Notice, opened?: string) {
    moving(() => {
      acted.current = true;
      store.do(change);
      setNotice(next);
      if (opened) setOpen(opened);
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
    if (known?.low) {
      setReporting(false);
      setOpen(known.id);
    } else if (known) reportItem(known);
    else report(crypto.randomUUID(), cleanName(name), true);
  }

  const low = (items ?? [])
    .flatMap((item): LowItem[] =>
      item.low ? [{ ...item, low: item.low, advice: advise(item.low, item.leadDays, today) }] : [],
    )
    .sort((a, b) => urgency(a.advice).localeCompare(urgency(b.advice)));
  const soon = low.filter((item) => item.advice.soon);
  const later = low.filter((item) => !item.advice.soon);

  const { reported } = notice ?? {};
  const settled = !waiting.some((c) => c.kind !== 'lead' && c.lowId === reported?.lowId);
  const alreadyLow =
    settled && !low.some((item) => item.low.id === reported?.lowId) ? reported : undefined;

  const tooLate = (name: string) =>
    low.some((item) => sameName(item.name, name))
      ? `${name} was already running low`
      : `${name} has already been dealt with`;

  const connection = (
    <p className="connection" role="status">
      {problem && connectionWords(problem, waiting.length)}
    </p>
  );

  const card = (item: LowItem) => (
    <Card
      key={item.id}
      item={item}
      open={open === item.id}
      onToggle={() => setOpen(open === item.id ? undefined : item.id)}
      unsent={problem !== undefined && waiting.some((change) => change.itemId === item.id)}
      onLasts={(days) => act({ kind: 'lasts', itemId: item.id, lowId: item.low.id, days })}
      onLead={(days) => act({ kind: 'lead', itemId: item.id, days })}
      onGotIt={() =>
        act(
          { kind: 'gotIt', itemId: item.id, lowId: item.low.id },
          {
            text: `Got ${item.name}`,
            undo: () =>
              act({ kind: 'undoGotIt', itemId: item.id, lowId: item.low.id, low: item.low }),
          },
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
      {items && low.length === 0 && (
        <div className="calm">
          <Orbit />
          <h1 ref={heading} tabIndex={-1}>
            All quiet
          </h1>
          <p>Nothing needs you right now.</p>
          {connection}
        </div>
      )}
      {low.length > 0 && (
        <div className="cards">
          <h1 ref={heading} tabIndex={-1}>
            {needsYou(soon.length)}
          </h1>
          {connection}
          {soon.map(card)}
          {later.length > 0 && <h2>Coming up</h2>}
          {later.map(card)}
        </div>
      )}
      <div className="at-hand">
        <div role="status">
          {notice && (
            <div className="notice">
              <p>{alreadyLow ? tooLate(alreadyLow.name) : notice.text}</p>
              {notice.undo && !alreadyLow && (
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
          items={(items ?? []).filter((item) => !item.low)}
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

const urgency = (advice: Advice) => advice.actBy ?? advice.neededBy;

function needsYou(count: number): string {
  if (count === 0) return 'Nothing needs you yet';
  if (count === 1) return 'One thing needs you';
  const words = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  return `${words[count - 2] ?? count} things need you`;
}

interface CardProps {
  item: LowItem;
  open: boolean;
  /** Something about it is still only on this phone. */
  unsent: boolean;
  onToggle: () => void;
  onLasts: (days: number) => void;
  onLead: (days: number) => void;
  onGotIt: () => void;
}

function Card({ item, open, unsent, onToggle, onLasts, onLead, onGotIt }: CardProps) {
  const element = useRef<HTMLElement>(null);

  // A card that has just opened may be under the button at the bottom.
  useEffect(() => {
    if (open) element.current?.scrollIntoView({ block: 'center' });
  }, [open]);

  return (
    <section
      ref={element}
      className="card"
      aria-label={item.name}
      style={{ viewTransitionName: `item-${item.id}` }}
    >
      <h3>
        {item.name}: {item.advice.headline}
      </h3>
      {item.advice.detail && <p>{item.advice.detail}</p>}
      {unsent && <p className="unsent">Not sent yet</p>}
      {open && (
        <Choices
          label="How long will it last from when you noticed?"
          options={LASTS}
          chosen={item.low.lastsDays}
          onChoose={onLasts}
        />
      )}
      {(open || item.leadDays === null) && (
        <Choices
          label="How long does it usually take to arrive?"
          options={LEAD}
          chosen={item.leadDays}
          onChoose={onLead}
        />
      )}
      <div className="row">
        <button
          className="primary"
          type="button"
          aria-label={`Got it: ${item.name}`}
          onClick={onGotIt}
        >
          Got it
        </button>
        <button
          className="quiet"
          type="button"
          aria-expanded={open}
          aria-label={`${open ? 'Close' : 'Change'}: ${item.name}`}
          onClick={onToggle}
        >
          {open ? 'Close' : 'Change'}
        </button>
      </div>
    </section>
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
