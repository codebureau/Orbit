import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Household, Item } from '../../shared/src/api.ts';
import { todayIn } from '../../shared/src/dates.ts';
import { type Advice, advise } from '../../shared/src/runningLow.ts';
import { explain, itemsApi } from './api.ts';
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

type LowItem = Item & { low: NonNullable<Item['low']>; advice: Advice };
interface Notice {
  text: string;
  undo?: () => Promise<Item[]>;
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

  const refresh = useCallback(async () => {
    setToday(todayIn(household.timeZone, new Date()));
    try {
      setItems(await api.list());
    } catch (error) {
      setNotice({ text: explain(error) });
    }
  }, [api, household.timeZone]);

  // The app can stay open for days, so catch up whenever it is looked at again.
  useEffect(() => {
    refresh();
    const seen = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, [refresh]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  async function change(work: () => Promise<Item[]>, next?: Notice, opened?: string) {
    try {
      const now = await work();
      moving(() => {
        setItems(now);
        setNotice(next);
        if (opened) setOpen(opened);
      });
    } catch (error) {
      setNotice({ text: explain(error) });
    }
  }

  function report(item: Pick<Item, 'id' | 'name'>, isNew = false) {
    const lowId = crypto.randomUUID();
    setReporting(false);
    return change(
      async () => {
        if (isNew) await api.add(item.id, item.name);
        return api.report(item.id, lowId);
      },
      {
        text: `${item.name} is running low`,
        undo: async () => {
          const now = await api.undoReport(lowId);
          return isNew ? api.remove(item.id) : now;
        },
      },
      item.id,
    );
  }

  /** Someone typing the name of an Item they already have means that Item. */
  function reportNamed(name: string) {
    const known = items?.find((item) => item.name.toLowerCase() === name.toLowerCase());
    if (known?.low) {
      setReporting(false);
      setOpen(known.id);
    } else if (known) report(known);
    else report({ id: crypto.randomUUID(), name }, true);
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
        change(() => api.gotIt(item.low.id), {
          text: `Got ${item.name}`,
          undo: () => api.undoGotIt(item.low.id),
        })
      }
    />
  );

  return (
    <>
      {items && low.length === 0 && (
        <div className="calm">
          <Orbit />
          <h1>All quiet</h1>
          <p>Nothing needs you right now.</p>
        </div>
      )}
      {low.length > 0 && (
        <div className="cards">
          <h1>{heading(soon.length)}</h1>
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
              {notice.undo && (
                <button type="button" onClick={() => notice.undo && change(notice.undo)}>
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
          onPick={(item) => report(item)}
          onName={reportNamed}
          onClose={() => setReporting(false)}
        />
      )}
    </>
  );
}

const urgency = (advice: Advice) => advice.actBy ?? advice.neededBy;

function heading(count: number): string {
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
        <button className="primary" type="button" onClick={onGotIt}>
          Got it
        </button>
        <button className="quiet" type="button" aria-expanded={open} onClick={onToggle}>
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
