import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Household, Item } from '../../shared/src/api.ts';
import { todayIn } from '../../shared/src/dates.ts';
import { sameName } from '../../shared/src/names.ts';
import { type Advice, advise } from '../../shared/src/runningLow.ts';
import { explain, itemsApi, Refused } from './api.ts';
import { Choices } from './Choices.tsx';
import { Orbit } from './Orbit.tsx';
import { Sheet } from './Sheet.tsx';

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
  action?: { label: string; run: () => void };
  /** Stays until acted on or replaced, because something still needs doing. */
  stays?: boolean;
}

/** Lets a card be seen moving to its new place, where the browser can and the person hasn't opted out. */
function moving(update: () => void) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still || !document.startViewTransition) update();
  else document.startViewTransition(() => flushSync(update));
}

export function Home({ household }: { household: Household }) {
  const api = useMemo(() => itemsApi(household.id), [household.id]);
  const [items, setItems] = useState<Item[]>();
  const [open, setOpen] = useState<string>();
  const [reporting, setReporting] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [today, setToday] = useState(() => todayIn(household.timeZone, new Date()));

  const [unreachable, setUnreachable] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const acted = useRef(false);

  // One request at a time, so a slow answer can never replace a newer one.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const inOrder = useCallback(<T,>(work: () => Promise<T>): Promise<T> => {
    const result = queue.current.then(work);
    queue.current = result.catch(() => undefined);
    return result;
  }, []);

  const refresh = useCallback(async () => {
    setToday(todayIn(household.timeZone, new Date()));
    try {
      const latest = await inOrder(api.list);
      setItems(latest);
      setUnreachable('');
    } catch (error) {
      setUnreachable(explain(error));
    }
  }, [api, household.timeZone, inOrder]);

  // The app can stay open for days, so catch up whenever it is looked at again.
  useEffect(() => {
    refresh();
    const seen = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', seen);
    // Midnight can pass while someone is looking.
    const clock = setInterval(() => setToday(todayIn(household.timeZone, new Date())), MINUTE_MS);
    return () => {
      document.removeEventListener('visibilitychange', seen);
      clearInterval(clock);
    };
  }, [refresh, household.timeZone]);

  // When the button just used has gone, carry on from the top instead of losing the reader's place.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only after the Items have changed
  useEffect(() => {
    if (acted.current && document.activeElement === document.body) heading.current?.focus();
    acted.current = false;
  }, [items]);

  useEffect(() => {
    if (!notice || notice.stays) return;
    const timer = setTimeout(() => setNotice(undefined), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  /** `next` says what happened, given the Items as they now are. */
  async function change(
    work: () => Promise<Item[]>,
    next?: (latest: Item[]) => Notice,
    opened?: string,
  ) {
    try {
      const latest = await inOrder(work);
      moving(() => {
        acted.current = true;
        setItems(latest);
        setNotice(next?.(latest));
        if (opened) setOpen(opened);
      });
    } catch (error) {
      if (error instanceof Refused) {
        setNotice({ text: explain(error) });
        refresh();
        return;
      }
      // It may or may not have arrived. Every change is safe to send twice.
      const again = { label: 'Try again', run: () => change(work, next, opened) };
      setNotice({ text: explain(error), action: again, stays: true });
    }
  }

  const undo = (work: () => Promise<Item[]>) => ({ label: 'Undo', run: () => change(work) });

  function report(name: string, send: (lowId: string) => Promise<Item[]>, itemId: string) {
    const lowId = crypto.randomUUID();
    setReporting(false);
    return change(
      () => send(lowId),
      (latest) =>
        latest.some((item) => item.low?.id === lowId)
          ? { text: `${name} is running low`, action: undo(() => api.undoReport(lowId)) }
          : { text: `${name} was already running low` },
      itemId,
    );
  }

  const reportItem = (item: Item) =>
    report(item.name, (lowId) => api.report(item.id, lowId), item.id);

  /** Someone typing the name of an Item they already have means that Item. */
  function reportNamed(name: string) {
    const known = items?.find((item) => sameName(item.name, name));
    if (known?.low) {
      setReporting(false);
      setOpen(known.id);
    } else if (known) reportItem(known);
    else {
      const id = crypto.randomUUID();
      report(name, (lowId) => api.add(id, name, lowId), id);
    }
  }

  const low = (items ?? [])
    .flatMap((item): LowItem[] =>
      item.low ? [{ ...item, low: item.low, advice: advise(item.low, item.leadDays, today) }] : [],
    )
    .sort((a, b) => urgency(a.advice).localeCompare(urgency(b.advice)));
  const soon = low.filter((item) => item.advice.soon);
  const later = low.filter((item) => !item.advice.soon);

  const card = (item: LowItem) => (
    <Card
      key={item.id}
      item={item}
      open={open === item.id}
      onToggle={() => setOpen(open === item.id ? undefined : item.id)}
      onLasts={(days) => change(() => api.setLasts(item.low.id, days))}
      onLead={(days) => change(() => api.setLead(item.id, days))}
      onGotIt={() =>
        change(
          () => api.gotIt(item.low.id),
          () => ({ text: `Got ${item.name}`, action: undo(() => api.undoGotIt(item.low.id)) }),
        )
      }
    />
  );

  return (
    <>
      {!items && unreachable && (
        <div className="calm">
          <p role="alert">{unreachable}</p>
          <button className="primary" type="button" onClick={refresh}>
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
        </div>
      )}
      {low.length > 0 && (
        <div className="cards">
          <h1 ref={heading} tabIndex={-1}>
            {needsYou(soon.length)}
          </h1>
          {soon.map(card)}
          {later.length > 0 && <h2>Coming up</h2>}
          {later.map(card)}
        </div>
      )}
      <div className="at-hand">
        <div role="status">
          {notice && (
            <div className="notice">
              <p>{notice.text}</p>
              {notice.action && (
                <button type="button" onClick={notice.action.run}>
                  {notice.action.label}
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
  onToggle: () => void;
  onLasts: (days: number) => void;
  onLead: (days: number) => void;
  onGotIt: () => void;
}

function Card({ item, open, onToggle, onLasts, onLead, onGotIt }: CardProps) {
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
