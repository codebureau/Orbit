import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import type { Household, Item, Person } from '../../shared/src/api.ts';
import { todayIn } from '../../shared/src/dates.ts';
import { cleanName, sameName } from '../../shared/src/names.ts';
import { onItsWay } from '../../shared/src/onItsWay.ts';
import { orbit } from '../../shared/src/orbit.ts';
import type { Advice } from '../../shared/src/runningLow.ts';
import { attention } from '../../shared/src/supply.ts';
import { UNREACHABLE } from './api.ts';
import {
  ComingCard,
  type ComingItem,
  NeedingCard,
  type NeedingItem,
  RestingCard,
} from './Cards.tsx';
import { Choices } from './Choices.tsx';
import { ItemSheet } from './ItemSheet.tsx';
import { ItemsSheet } from './ItemsSheet.tsx';
import { Loading, Orbit } from './Orbit.tsx';
import { OrbitView } from './OrbitView.tsx';
import { ReportSheet } from './ReportSheet.tsx';
import { load, save } from './saved.ts';
import { Store, type View } from './store.ts';

const VIEWS = [
  { value: 'cards', label: 'Cards' },
  { value: 'orbit', label: 'Orbit' },
] as const;
const NOTICE_MS = 8000;
const DOUBLE_TAP_MS = 400;
const MINUTE_MS = 60_000;

type Doing = Parameters<Store['do']>[0];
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
  const [listing, setListing] = useState(false);
  const [view, setView] = useState<'cards' | 'orbit'>(() =>
    load('view') === 'orbit' ? 'orbit' : 'cards',
  );
  /** In the Orbit view, the Item whose card is showing. */
  const [picked, setPicked] = useState<string>();
  /** The Item whose sheet is open. */
  const [about, setAbout] = useState<Pick<Item, 'id' | 'name'>>();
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

  function act(change: Doing | Doing[], next?: Notice, opened = open) {
    const update = () => {
      acted.current = true;
      for (const one of [change].flat()) store.do(one);
      setNotice(next);
      setOpen(opened);
      setPicked([change].flat()[0]?.itemId);
    };
    // There, things glide to their new ring instead.
    if (view === 'orbit') update();
    else moving(update);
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

  const needing = (items ?? [])
    .flatMap((item): NeedingItem[] => {
      const advice = attention(item, today);
      return advice ? [{ ...item, advice }] : [];
    })
    .sort((a, b) => urgency(a.advice).localeCompare(urgency(b.advice)));
  const soon = needing.filter((item) => item.advice.soon);
  const later = needing.filter((item) => !item.advice.soon);

  const coming = (items ?? [])
    .flatMap((item): ComingItem[] =>
      item.order
        ? [
            {
              ...item,
              order: item.order,
              waiting: onItsWay({ ...item, order: item.order }, today),
            },
          ]
        : [],
    )
    .sort((a, b) => expected(a).localeCompare(expected(b)));
  const booked = coming.filter((item) => item.kind === 'service');
  const bought = coming.filter((item) => item.kind !== 'service');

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
    const { order: now, kind } = items?.find((item) => item.id === mine.itemId) ?? {};
    return now && now.id !== mine.orderId
      ? `${mine.name} was already ${kind === 'service' ? 'booked' : 'on its way'}`
      : undefined;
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
    onSetUp: () => setAbout(item),
  });

  function ordered({ id: itemId, name, kind }: Item) {
    const orderId = crypto.randomUUID();
    act(
      { kind: 'ordered', itemId, orderId },
      {
        text: `${kind === 'service' ? 'Booked' : 'Ordered'}: ${name}`,
        ordered: { orderId, itemId, name },
        undo: () => act({ kind: 'undoOrdered', itemId, orderId, everyone: false }),
      },
      '',
    );
  }

  function arrived(
    { id: itemId, name, kind, order, low, supply }: ComingItem,
    daysAgo: number | null,
  ) {
    act(
      { kind: 'arrived', itemId, orderId: order.id, daysAgo },
      {
        text: `${kind === 'service' ? 'Done' : 'Arrived'}: ${name}`,
        undo: () => act({ kind: 'undoArrived', itemId, orderId: order.id, order, low, supply }),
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
      onExpected={(on) =>
        act({ kind: 'expected', itemId: item.id, orderId: item.order.id, on }, undefined, '')
      }
      onNotOrdered={() =>
        act(
          { kind: 'undoOrdered', itemId: item.id, orderId: item.order.id, everyone: true },
          {
            text: `${item.kind === 'service' ? 'Not booked' : 'Not ordered'}: ${item.name}`,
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

  function gotIt(item: NeedingItem) {
    const { id: itemId, name, kind, low, supply } = item;
    const text = kind === 'service' ? `Done: ${name}` : `Got ${name}`;
    if (low) {
      const lowId = low.id;
      act(
        { kind: 'gotIt', itemId, lowId },
        { text, undo: () => act({ kind: 'undoGotIt', itemId, lowId, low, supply }) },
      );
      return;
    }
    const orderId = crypto.randomUUID();
    act(
      { kind: 'got', itemId, orderId, since: supply?.on ?? today },
      { text, undo: () => act({ kind: 'undoGot', itemId, orderId, supply }) },
    );
  }

  const card = (item: NeedingItem) => (
    <NeedingCard
      key={item.id}
      item={item}
      today={today}
      {...common(item)}
      onOrdered={() => once(item.id, () => ordered(item))}
      onLasts={(days) =>
        item.low && act({ kind: 'lasts', itemId: item.id, lowId: item.low.id, days })
      }
      onLeft={(days) => act({ kind: 'left', itemId: item.id, checkId: crypto.randomUUID(), days })}
      onGotIt={() => once(item.id, () => gotIt(item))}
    />
  );

  /** Something to keep track of that isn't Running low. Naming a known Item means that one. */
  function track(name: string) {
    const known = items?.find((item) => sameName(item.name, name));
    const itemId = known?.id ?? crypto.randomUUID();
    if (!known) store.do({ kind: 'track', itemId, name: cleanName(name) });
    setListing(false);
    setAbout({ id: itemId, name: known?.name ?? cleanName(name) });
  }

  function look(next: 'cards' | 'orbit') {
    save('view', next);
    setView(next);
  }

  const circling = view === 'orbit' && items && items.length > 0;
  const sky = circling ? orbit(items, today) : { planets: [], more: 0 };
  const chosen = items?.find((item) => item.id === picked) ?? sky.planets[0]?.item;

  function cardFor(item: Item) {
    const needs = needing.find(({ id }) => id === item.id);
    if (needs) return card(needs);
    const comes = coming.find(({ id }) => id === item.id);
    if (comes) return comingCard(comes);
    return (
      <RestingCard
        key={item.id}
        item={item}
        today={today}
        onReport={() => reportItem(item)}
        onSetUp={() => setAbout(item)}
      />
    );
  }

  // By name if someone else had just added it: the server keeps theirs.
  const shown =
    about &&
    (items?.find((item) => item.id === about.id) ??
      items?.find((item) => sameName(item.name, about.name)));
  // Gone, so it mustn't open by itself if it ever comes back.
  if (about && items && !shown) setAbout(undefined);
  const allItems = (
    <button className="quiet all-items" type="button" onClick={() => setListing(true)}>
      All Items
    </button>
  );

  return (
    <>
      {!items && !problem && <Loading />}
      {!items && problem && (
        <div className="calm">
          <p role="alert">{UNREACHABLE}</p>
          <button className="primary" type="button" onClick={() => store.sync()}>
            Try again
          </button>
        </div>
      )}
      {items && items.length > 0 && (
        <div className="view">
          <Choices label="See home as" options={VIEWS} chosen={view} onChoose={look} />
          {!circling && needing.length + coming.length > 0 && <Orbit small />}
        </div>
      )}
      {circling && (
        <div className="cards">
          <h1 ref={heading} tabIndex={-1}>
            {needing.length + coming.length > 0 ? needsYou(soon.length) : 'All quiet'}
          </h1>
          {connection}
          <OrbitView
            planets={sky.planets}
            today={today}
            picked={chosen?.id}
            onPick={(item) => {
              setPicked(item.id);
              setOpen(undefined);
            }}
          />
          {chosen && cardFor(chosen)}
          {sky.more > 0 && <p>And {sky.more} more in All Items.</p>}
          {allItems}
        </div>
      )}
      {items && !circling && needing.length + coming.length === 0 && (
        <div className="calm">
          <Orbit />
          <h1 ref={heading} tabIndex={-1}>
            All quiet
          </h1>
          <p>Nothing needs you right now.</p>
          {connection}
          {allItems}
        </div>
      )}
      {!circling && needing.length + coming.length > 0 && (
        <div className="cards">
          <h1 ref={heading} tabIndex={-1}>
            {needsYou(soon.length)}
          </h1>
          {connection}
          {soon.map(card)}
          {bought.length > 0 && <h2>On its way</h2>}
          {bought.map(comingCard)}
          {booked.length > 0 && <h2>Booked</h2>}
          {booked.map(comingCard)}
          {later.length > 0 && <h2>Coming up</h2>}
          {later.map(card)}
          {allItems}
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
      {listing && (
        <ItemsSheet
          items={items ?? []}
          today={today}
          onPick={(item) => {
            setListing(false);
            setAbout(item);
          }}
          onName={track}
          onClose={() => setListing(false)}
        />
      )}
      {shown && (
        <ItemSheet
          key={shown.id}
          item={shown}
          today={today}
          onDo={(change) => store.do({ ...change, itemId: shown.id })}
          onRemove={() => {
            setAbout(undefined);
            act(
              { kind: 'remove', itemId: shown.id },
              {
                text: `Removed: ${shown.name}`,
                undo: () => act({ kind: 'undoRemove', itemId: shown.id, item: shown }),
              },
            );
          }}
          onClose={() => setAbout(undefined)}
        />
      )}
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
