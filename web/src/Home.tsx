import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import type { BackupState, Household, Item, Person } from '../../shared/src/api.ts';
import { isShared, justOnce, sayTurn, someoneElse, usuallyFor } from '../../shared/src/assigned.ts';
import type { Change, SaidOrder } from '../../shared/src/changes.ts';
import { inUse } from '../../shared/src/counting.ts';
import { clockIn, dayName, daysFrom } from '../../shared/src/dates.ts';
import { sameThing } from '../../shared/src/emoji.ts';
import { verb } from '../../shared/src/heldUp.ts';
import { cleanName, sameName } from '../../shared/src/names.ts';
import { onItsWay } from '../../shared/src/onItsWay.ts';
import { orbit, type Planet } from '../../shared/src/orbit.ts';
import { clashes, comesRound, named, usedBy } from '../../shared/src/pairs.ts';
import { type Past, type SaidFact, saysFacts, suppliers } from '../../shared/src/past.ts';
import { howPressing, inOrder } from '../../shared/src/pressing.ts';
import {
  adviseRoutine,
  dueNow,
  newRoutine,
  type Occurrence,
  type Once,
  type Routine,
  turnNow,
} from '../../shared/src/routines.ts';
import { type Advice, FIRST_LASTS_DAYS } from '../../shared/src/runningLow.ts';
import { supplierFact, undoFact } from '../../shared/src/shops.ts';
import { deliveryWords, leadChanges } from '../../shared/src/suggest.ts';
import { asksLead, attention, dueShown, isOneOff, isWhenever } from '../../shared/src/supply.ts';
import { sharing, topicOf, topicsIn } from '../../shared/src/topics.ts';
import { typeOf } from '../../shared/src/types.ts';
import { hasBarcode, otherProducts } from '../../shared/src/usual.ts';
import { AddSheet } from './AddSheet.tsx';
import { UNREACHABLE } from './api.ts';
import { Backup } from './Backup.tsx';
import {
  ComingCard,
  type ComingItem,
  NeedingCard,
  type NeedingItem,
  OneOffCard,
  RestingCard,
  RestingRoutineCard,
  RoutineCard,
  toAsk,
} from './Cards.tsx';
import { Choices } from './Choices.tsx';
import { useCompact } from './Compact.tsx';
import { canBeDue, type Due } from './DueSheet.tsx';
import { GotAsk, gotAsks } from './GotAsk.tsx';
import { HistorySheet } from './HistorySheet.tsx';
import { ItemSheet } from './ItemSheet.tsx';
import { ItemsSheet } from './ItemsSheet.tsx';
import { LOOKING, type Looking, LookingBackSheet } from './LookingBackSheet.tsx';
import { type Left, LeftAsk, LookSheet } from './LookSheet.tsx';
import { MayChange, mayChangeIt } from './mayChange.ts';
import { OneAsk, unsureOn } from './OneAsk.tsx';
import { Loading, Orbit } from './Orbit.tsx';
import { OrbitView } from './OrbitView.tsx';
import type { Known } from './OrderFacts.tsx';
import { type Checked, OrderSheet } from './OrderSheet.tsx';
import { Photo, PhotoSheet } from './Photo.tsx';
import { fetchAhead, keepPhoto, photoAt } from './photos.ts';
import { ReportSheet } from './ReportSheet.tsx';
import { RoutineSheet, type Start } from './RoutineSheet.tsx';
import { ScanSheet } from './Scan.tsx';
import { Standing } from './Standing.tsx';
import { load, save } from './saved.ts';
import { takeShared } from './shared.ts';
import { Store, type View } from './store.ts';
import { ALL, isAll, type Showing, Types } from './Types.tsx';
import { ignoreSecondTap } from './taps.ts';
import type { Said } from './UsualAsk.tsx';
import { Way } from './Way.tsx';
import { type Assigning, everyone, whoLine, whoseOf } from './WhoDoes.tsx';

const VIEWS = [
  { value: 'cards', label: 'Cards' },
  { value: 'orbit', label: 'Orbit' },
] as const;
const NOTICE_MS = 8000;
const MINUTE_MS = 60_000;
/** More than this would bury what is below them. */
const MOST_WHENEVER = 3;
/** Enough for the day they matter. */
const MOST_SKIPPED = 40;

/** Where a card is: with what needs this Person, what someone else is doing, or what is coming up. */
type Among = 'mine' | 'others' | 'later';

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
  backup?: BackupState;
  onSignedOut: () => void;
  onCannotChange: () => void;
}

export function Home({ person, household, backup, onSignedOut, onCannotChange }: HomeProps) {
  const mayChange = household.canChange !== false;
  const [store] = useState(() => new Store(person, household));
  const { items, routines, people, waiting, problem } = useSyncExternalStore(
    store.subscribe,
    store.view,
  );
  const [open, setOpen] = useState<string>();
  const [reporting, setReporting] = useState(false);
  const [adding, setAdding] = useState(false);
  /** An email being checked. Empty until its words are pasted. */
  const [email, setEmail] = useState<{ text?: string; about?: Item }>();
  /** The last order made here, which is the one to ask about. */
  const [orderedLast, setOrderedLast] = useState<string>();
  /** What was last got here, which can be asked about where its card was: before the first of `next`. */
  const [gotLast, setGotLast] = useState<{
    itemId: string;
    orderId: string;
    among: Among;
    next: string[];
  }>();
  /** What was last said here to be held up, which is asked why. */
  const [heldUpLast, setHeldUpLast] = useState<string>();
  /** Questions put aside. Kept, so opening Orbit again doesn't ask them again. */
  const [skipped, setSkipped] = useState(() => {
    const kept = load<string[]>('skipped');
    return Array.isArray(kept) ? kept : [];
  });
  /** What a barcode is being scanned for. */
  const [scanning, setScanning] = useState<'low' | 'add' | 'addJustMe'>();
  const [listing, setListing] = useState(false);
  const { compact, onCompact } = useCompact();
  /** The groups someone has closed. Kept, as that is how they like it. */
  const [closed, setClosed] = useState(() => {
    const kept = load<string[]>('closed');
    return Array.isArray(kept) ? kept : [];
  });
  /** What was opened from Everything, when closing it goes back there. */
  const [place, setPlace] = useState<{ id?: string }>();
  const [view, setView] = useState<'cards' | 'orbit'>(() =>
    load('view') === 'orbit' ? 'orbit' : 'cards',
  );
  /** In the Orbit view, what has its card showing. */
  const [picked, setPicked] = useState<string>();
  /** What to see in the Orbit view, and in Everything. Never kept, so nothing stays hidden. */
  const [circlingOf, setCirclingOf] = useState(ALL);
  const [listingOf, setListingOf] = useState(ALL);
  /** What Everything is being looked through for. */
  const [words, setWords] = useState('');
  /** The last Item someone here said had arrived. */
  const [cameLast, setCameLast] = useState<string>();
  /** The Item whose sheet is open. */
  const [about, setAbout] = useState<Pick<Item, 'id' | 'name' | 'justMe'>>();
  /** Only its note or photo, from its card. */
  const [only, setOnly] = useState<'note' | 'photo'>();
  /** The Item whose photo is showing. */
  const [seeing, setSeeing] = useState<string>();
  const [aboutRoutine, setAboutRoutine] = useState<
    Pick<Routine, 'id' | 'name' | 'justMe'> & { start?: Start }
  >();
  /** What has happened, to one Item or Routine or to everything. */
  const [history, setHistory] = useState<{ of?: { id: string; name: string } }>();
  /** How often things are got and what they cost. What has happened to one of them can be over it. */
  const [lookingBack, setLookingBack] = useState<Looking>();
  const [notice, setNotice] = useState<Notice>();
  /** What the server wouldn't accept, said in the sheet that is open. */
  const [refused, setRefused] = useState<{ text: string; change: Change }>();
  const [clock, setClock] = useState(() => clockIn(household.timeZone, new Date()));
  const { today } = clock;
  const heading = useRef<HTMLHeadingElement>(null);
  const acted = useRef(false);

  useEffect(() => {
    store.onRefused = (text, change) => {
      setNotice({ text });
      setRefused({ text, change });
    };
    store.onSignedOut = onSignedOut;
    store.onCannotChange = onCannotChange;
    return store.start();
  }, [store, onSignedOut, onCannotChange]);

  useEffect(() => {
    takeShared().then((text) => text && setEmail({ text }));
  }, []);

  // It was about the sheet that was open then.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when another opens or this closes
  useEffect(() => setRefused(undefined), [about?.id, aboutRoutine?.id, history]);

  // Those waiting to be sent are only here.
  for (const one of waiting) {
    if (one.kind === 'photo' && one.photoId && one.data) keepPhoto(one.photoId, one.data);
  }

  // The rest are fetched before they are needed.
  useEffect(() => {
    const ids = (items ?? []).flatMap(({ photo }) => photo ?? []);
    if (!problem) fetchAhead(ids.map((id) => photoAt(household.id, id)));
  }, [items, problem, household.id]);

  // Midnight, or a Cut-off, can pass while someone is looking, or while the phone sleeps.
  useEffect(() => {
    const tick = () => setClock(clockIn(household.timeZone, new Date()));
    const timer = setInterval(tick, MINUTE_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [household.timeZone]);

  // When the button just used has gone, a keyboard or screen reader carries on from the top. What is in
  // view stays there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only after the Items have changed
  useEffect(() => {
    if (acted.current && document.activeElement === document.body)
      heading.current?.focus({ preventScroll: true });
    acted.current = false;
  }, [items, routines]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  function act(change: Doing | Doing[], next?: Notice, opened = open) {
    ignoreSecondTap();
    const update = () => {
      acted.current = true;
      // With the order itself, so no other card is taken for it in between.
      const made = [change].flat().findLast(({ kind }) => kind === 'ordered');
      if (made && 'itemId' in made) {
        setOrderedLast(made.itemId);
        setGotLast(undefined);
      }
      for (const one of [change].flat()) store.do(one);
      setNotice(next);
      setOpen(opened);
      const [first] = [change].flat();
      // Home, which is where Undo shows.
      if (!mayChange) {
        setAbout(undefined);
        setAboutRoutine(undefined);
        setPlace(undefined);
      }
      if (first && 'itemId' in first) setPicked(first.itemId);
      if (first && 'routineId' in first) setPicked(first.routineId);
    };
    // There, things glide to their new ring instead.
    if (view === 'orbit') update();
    else moving(update);
  }

  /** Only a rename, or what is about who sees it, because the rest say so by what they show. */
  const refusedAbout = (id: string) => {
    const change = refused?.change;
    if (
      !change?.private &&
      change?.kind !== 'justMe' &&
      change?.kind !== 'share' &&
      !(change && 'fixId' in change)
    ) {
      return undefined;
    }
    return stoppedAbout(id);
  };

  /** They could change things when they tried, and can't now. */
  const stoppedAbout = (id: string) => {
    if (!refused) return undefined;
    const { change } = refused;
    const about =
      'fixId' in change ? change.about : 'itemId' in change ? change.itemId : change.routineId;
    return about === id ? refused.text : undefined;
  };

  /** Answers with what is wrong with the name, if anything. */
  function rename(thing: Item | Routine, others: (Item | Routine)[], given: string) {
    const { id: about, justMe } = thing;
    const name = cleanName(given);
    if (!name) return 'That needs a name.';
    // It may be one of two already, if not everyone sees both.
    const same = sameName(name, thing.name);
    if (!same && others.some((other) => other.id !== about && clashes(other, { name, justMe }))) {
      return 'Something else already has that name.';
    }
    setRefused(undefined);
    store.do({ kind: 'fix', fixId: crypto.randomUUID(), about, fix: { kind: 'rename', name } });
    return undefined;
  }

  /** A One-off that has been done goes, and stays only in what has happened. */
  function finish(itemId: string, daysAgo: number | null) {
    const item = items?.find(({ id }) => id === itemId);
    if (!item) return;
    const { name, order, low, supply, past = [] } = item;
    const text = `Done: ${name}`;
    if (order) {
      const orderId = order.id;
      act(
        { kind: 'arrived', itemId, orderId, daysAgo },
        {
          text,
          undo: () => act({ kind: 'undoArrived', itemId, orderId, order, low, supply, item }),
        },
        '',
      );
      return;
    }
    const orderId = crypto.randomUUID();
    const knew = past.map(({ id }) => id);
    act(
      { kind: 'got', itemId, orderId, since: today, orders: 0, knew },
      { text, undo: () => act({ kind: 'undoGot', itemId, orderId, supply, item }) },
      '',
    );
  }

  /** The one just for them first, if everyone has one too: taking that for theirs would tell everyone. */
  const ofBarcode = (code: string, onlyMe = false) => {
    const its = items?.filter((item) => item.kind !== 'service' && hasBarcode(item, code));
    return its?.find(({ justMe }) => justMe) ?? (onlyMe ? undefined : its?.[0]);
  };
  /** The name of something else that has it. */
  const whoseElse = (item: Item, code: string) => {
    const other = ofBarcode(code);
    return other && other.id !== item.id ? other.name : undefined;
  };
  /** So it is known next time. Only something bought has one, so that needn't be asked. */
  const barcodeOf = (itemId: string, value: string): Doing[] => [
    { kind: 'answer', itemId, question: 'kind', value: 'buy' },
    { kind: 'answer', itemId, question: 'barcode', value },
  ];
  /** The same, for something already here. A Service keeps what it is. */
  function giveBarcode(item: Item, code?: string) {
    if (!mayChangeIt(mayChange, item) || !code || item.kind === 'service') return;
    for (const change of barcodeOf(item.id, code).slice(item.kind ? 1 : 0)) store.do(change);
  }

  function report(itemId: string, name: string, isNew: boolean, code?: string) {
    const lowId = crypto.randomUUID();
    setReporting(false);
    act(
      isNew
        ? [{ kind: 'add', itemId, name, lowId }, ...(code ? barcodeOf(itemId, code) : [])]
        : { kind: 'report', itemId, lowId },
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
  function reportNamed(name: string, code?: string) {
    const known = named(items ?? [], name);
    if (known) reportKnown(known, code);
    else if (mayChange) report(crypto.randomUUID(), cleanName(name), true, code);
  }

  function reportKnown(known: Item, code?: string) {
    giveBarcode(known, code);
    // It can't run low, but when it needs doing by can be changed.
    if (isOneOff(known)) {
      setReporting(false);
      setAbout(known);
    } else if (known.low || known.order) {
      setReporting(false);
      setOpen(known.id);
      setPicked(known.id);
    } else reportItem(known);
  }

  const all = { items: items ?? [], routines, people };
  /** For a Routine, the day it is for or will next be. */
  const onFor = (thing: Item | Routine) => ('parts' in thing ? turnNow(thing, clock) : undefined);
  const theirs = (thing: Item | Routine) => someoneElse(thing, all, person.id, onFor(thing));

  const due = routines.flatMap((routine) => {
    const occurrence = dueNow(routine, clock);
    return occurrence ? [{ routine, occurrence }] : [];
  });

  function done({ id: routineId, name }: Routine, { on }: Occurrence) {
    const doneId = crypto.randomUUID();
    act(
      { kind: 'done', routineId, doneId, on },
      { text: `Done: ${name}`, undo: () => act({ kind: 'undoDone', routineId, doneId, on }) },
      '',
    );
  }

  /** Says what became of it, because its card may have gone. */
  function changeOnce(routine: Routine, once: Once) {
    const { id: routineId, name } = routine;
    const before = routine.once?.find(({ on }) => on === once.on);
    const now = before ?? { on: once.on, to: once.on, parts: null };
    const moved = once.to !== now.to;
    const how = once.to === once.on ? 'as usual' : 'just this time';
    act(
      { kind: 'once', routineId, once },
      {
        text: moved ? `${name}: ${dayName(once.to, today)}, ${how}` : `Changed: ${name}`,
        undo: () => act({ kind: 'once', routineId, once: now }),
      },
      moved ? '' : routineId,
    );
  }

  const needing = (items ?? []).flatMap((item): NeedingItem[] => {
    const advice = attention(item, today);
    return advice ? [{ ...item, advice }] : [];
  });
  const soon = needing.filter((item) => item.advice.soon);
  const later = inOrder(
    needing.filter((item) => !item.advice.soon),
    clock,
  );
  const pressing = inOrder([...due.map(({ routine }) => routine), ...soon], clock);
  /** What someone else has taken on waits apart, and isn't counted. */
  const mine = pressing.filter((thing) => !theirs(thing));
  const others = pressing.filter(theirs);
  const whenever = (items ?? []).filter(isWhenever);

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
    items?.some((item) => item.low && sameThing(item.name, name))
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
    <>
      <p className="connection" role="status">
        {problem && connectionWords(problem, waiting.length)}
      </p>
      {backup && !problem && <Backup {...backup} wrong />}
    </>
  );

  const whose = (thing: Item | Routine) => whoseOf(thing, all, person, onFor(thing));
  const whoFor = (thing: Item | Routine) => ({
    whose: whose(thing),
    pressing: howPressing(thing, clock),
    theirs: Boolean(theirs(thing)),
    who: whoLine({
      thing,
      all,
      person,
      today,
      on: onFor(thing),
      onAssign: (said) => assign(thing, said),
      onJustMe: (value) => act(seesOf(thing, value), saysSees(thing, value)),
    }),
  });

  const seesOf = ({ id, ...thing }: Item | Routine, value: boolean): Doing =>
    'parts' in thing
      ? { kind: 'justMe', routineId: id, value }
      : { kind: 'justMe', itemId: id, value };
  const saysSees = (thing: Item | Routine, value: boolean): Notice => ({
    text: `${thing.name}: ${value ? 'just you see it' : 'not just you now'}`,
    undo: () => act(seesOf(thing, !value)),
  });

  /** What says so, and what takes it back. Every time is said of all that is one need with it. */
  function assigning(thing: Item | Routine, { value, once }: Assigning) {
    const on = onFor(thing);
    const saysOnce = (given: string | null): { said: Doing[]; back: Doing[] } => {
      if ('parts' in thing) {
        const turns = on ? sayTurn(thing, on, given) : { said: [], back: [] };
        const says = (one: { on: string; value: string | null }): Doing => ({
          kind: 'turn',
          routineId: thing.id,
          ...one,
        });
        return { said: turns.said.map(says), back: turns.back.map(says) };
      }
      const says = (one: string | null): Doing[] => [
        { kind: 'answer', itemId: thing.id, question: 'assignedOnce', value: one },
      ];
      return { said: says(given), back: says(justOnce(thing) ?? null) };
    };
    if (once) return saysOnce(value);
    const usual = justOnce(thing, on) === undefined ? { said: [], back: [] } : saysOnce(null);
    const says = (one: Item | Routine, given: string | null): Doing =>
      'parts' in one
        ? { kind: 'assigned', routineId: one.id, value: given }
        : { kind: 'answer', itemId: one.id, question: 'assigned', value: given };
    const those = sharing(thing, all);
    return {
      said: [...usual.said, ...those.map((one) => says(one, value))],
      back: [...usual.back, ...those.map((one) => says(one, one.assigned ?? null))],
    };
  }

  /** From its card, which may go to where the others' are. */
  function assign(thing: Item | Routine, given: Assigning) {
    const { value, once } = given;
    const { said, back } = assigning(thing, given);
    const name = people?.find(({ id }) => id === value)?.name;
    const who = value === person.id ? 'you' : value ? name : 'anyone';
    const does = value === person.id ? 'are doing' : value ? 'is doing' : 'can do';
    const text =
      once && value === null
        ? 'back to usual'
        : once
          ? `${who}, just this once`
          : `${who} ${does} this`;
    const whoNext = once && value === null ? usuallyFor(thing, all)?.id : value;
    act(
      said,
      { text: `${thing.name}: ${text}`, undo: () => act(back) },
      whoNext && whoNext !== person.id ? '' : open,
    );
  }

  const photo = ({ id, name, photo: photoId }: Item) =>
    photoId && (
      <Photo
        key={photoId}
        name={name}
        src={photoAt(household.id, photoId)}
        onSee={() => setSeeing(id)}
      />
    );

  /** What can't be typed again can be put back, from home, which is where Undo shows. */
  function changePhoto({ id: itemId, name, photo: before = null }: Item, data: string | null) {
    const photoId = data === null ? null : crypto.randomUUID();
    if (photoId && data) keepPhoto(photoId, data);
    const change = { kind: 'photo', itemId, photoId, was: before, ...(data && { data }) } as const;
    const kept = store.do(change);
    if (kept && !before) return;
    setPlace(undefined);
    setOnly(undefined);
    setAbout(undefined);
    if (!kept) {
      return setNotice({
        text: `No room to keep that photo of ${name}. Try again once this phone has reached Orbit.`,
      });
    }
    act([], {
      text: `${data ? 'New photo' : 'No photo now'}: ${name}`,
      undo: () => {
        const now = store.view().items?.find(({ id }) => id === itemId)?.photo ?? null;
        if (now !== photoId) return setNotice({ text: `${name} has a newer photo since` });
        act({ kind: 'photo', itemId, photoId: before, was: photoId, undo: true });
      },
    });
  }

  const common = (item: Item) => ({
    photo: photo(item),
    ...whoFor(item),
    open: open === item.id,
    onToggle: () => {
      setHeldUpLast(undefined);
      setOpen(open === item.id ? undefined : item.id);
      setPicked(item.id);
    },
    unsent: problem !== undefined && waiting.some((c) => 'itemId' in c && c.itemId === item.id),
    onLead: (days: number) =>
      act(leadChanges(item, days, today).map((each) => ({ ...each, itemId: item.id }))),
    onEdit: (one?: 'note') => {
      setOnly(one);
      setAbout(item);
    },
  });

  function ordered({ id: itemId, name, kind, low }: Item) {
    const orderId = crypto.randomUUID();
    const { supplier, price } = low?.says ?? {};
    const said: SaidOrder = {
      ...(supplier && { supplier }),
      ...(typeof price === 'number' && { price }),
    };
    act(
      { kind: 'ordered', itemId, orderId, ...(low?.says && { said }) },
      {
        text: `${kind === 'service' ? 'Booked' : 'Ordered'}: ${name}`,
        ordered: { orderId, itemId, name },
        undo: () => act({ kind: 'undoOrdered', itemId, orderId, everyone: false }),
      },
      '',
    );
  }

  function arrived(item: ComingItem, daysAgo: number | null, once: boolean) {
    const { id: itemId, name, kind, order, low, supply, heldUp, ranOut, assignedOnce } = item;
    if (once) return finish(itemId, daysAgo);
    setCameLast(itemId);
    act(
      { kind: 'arrived', itemId, orderId: order.id, daysAgo, dueOn: dueShown(item) },
      {
        text: `${kind === 'service' ? 'Done' : 'Arrived'}: ${name}`,
        undo: () =>
          act({
            kind: 'undoArrived',
            itemId,
            orderId: order.id,
            order,
            low,
            supply,
            heldUp,
            ranOut,
            assignedOnce,
          }),
      },
      '',
    );
  }

  /** What someone has checked from an order email. It adds to an order already On its way. */
  function orderedBy({ items: all, supplier, link, price, orderedOn, expectedOn, put }: Checked) {
    const each = all.map(({ id: itemId, order }): { said: Doing[]; back: () => Doing[] } => {
      if (!order) {
        const orderId = crypto.randomUUID();
        const said: SaidOrder = {
          ...(orderedOn && { orderedOn }),
          ...(expectedOn && { expectedOn }),
          ...(supplier && { supplier }),
          ...(link && { link }),
          ...(typeof price === 'number' && { price }),
        };
        return {
          said: [{ kind: 'ordered', itemId, orderId, said }],
          back: () => [{ kind: 'undoOrdered', itemId, orderId, everyone: false }],
        };
      }
      const orderId = order.id;
      // What someone has already said stands, unless this Person changed it themselves.
      const from =
        put.includes('supplier') || !order.supplier
          ? supplierFact(order, supplier ? { supplier, link } : null)
          : undefined;
      const costs =
        price !== undefined &&
        price !== (order.price ?? null) &&
        (put.includes('price') || typeof order.price !== 'number');
      const facts: SaidFact[] = [
        ...(from ? [from] : []),
        ...(costs ? [{ what: 'price' as const, value: price }] : []),
      ];
      return {
        said: [
          ...facts.map((fact) => ({ kind: 'fact' as const, itemId, orderId, ...fact })),
          ...(expectedOn ? [{ kind: 'expected' as const, itemId, orderId, on: expectedOn }] : []),
        ],
        back: () => {
          // Someone may have changed the day since, and theirs stands.
          const now = store.view().items?.find(({ id }) => id === itemId)?.order;
          const still = expectedOn && now?.id === orderId && now.expectedOn === expectedOn;
          return [
            ...facts.map((fact) => ({
              kind: 'fact' as const,
              itemId,
              orderId,
              ...undoFact(order, fact),
            })),
            ...(still
              ? [{ kind: 'expected' as const, itemId, orderId, on: order.expectedOn }]
              : []),
          ];
        },
      };
    });
    setEmail(undefined);
    const services = all.every(({ kind }) => kind === 'service');
    const did = all.every(({ order }) => order) ? 'Saved' : services ? 'Booked' : 'Ordered';
    const names = all.map(({ name }) => name);
    const list = [names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(' and ');
    const [first] = each[0]?.said ?? [];
    const alone = all.length === 1 && first && first.kind === 'ordered' ? first : undefined;
    act(
      each.flatMap(({ said }) => said),
      {
        text: `${did}: ${list}`,
        // So it says so if someone else had already ordered it.
        ...(alone && { ordered: { orderId: alone.orderId, itemId: alone.itemId, name: list } }),
        undo: () => act(each.flatMap(({ back }) => back())),
      },
      '',
    );
  }

  /** What someone has checked from an email that says something is due. */
  function dueOn({ of, on, says, every, nextFrom = 'due' }: Due): string | undefined {
    const known = 'id' in of ? of : named(items ?? [], of.name, of.justMe);
    const name = known?.name ?? cleanName(of.name);
    if (!name) return 'That needs a name.';
    if (known && !canBeDue(known)) {
      return `${name} is already here, as ${known.order ? 'something booked or on its way' : 'something else'}. Use another name.`;
    }
    if (!known && named(routines, name, of.justMe)) {
      return `${name} is already here, done on set days. Use another name.`;
    }
    setEmail(undefined);
    const text = `${name}: due ${dayName(on, today)}`;
    if (!known) {
      const itemId = crypto.randomUUID();
      const lowId = crypto.randomUUID();
      act(
        [
          { kind: 'add', itemId, name, lowId, ...(of.justMe && { justMe: true }) },
          { kind: 'answer', itemId, question: 'kind', value: 'service' },
          // It is due that day, so there is nothing to book ahead.
          { kind: 'lead', itemId, days: 0 },
          ...(every
            ? [
                { kind: 'answer', itemId, question: 'nextFrom', value: nextFrom } as const,
                { kind: 'answer', itemId, question: 'orderLasts', value: every } as const,
              ]
            : []),
          { kind: 'lasts', itemId, lowId, days: daysFrom(today, on), on, says },
        ],
        {
          text,
          undo: () =>
            act([
              { kind: 'undoLasts', itemId, lowId, was: on, days: FIRST_LASTS_DAYS },
              { kind: 'undoReport', itemId, lowId, addedItem: true },
            ]),
        },
        '',
      );
      return undefined;
    }
    const { id: itemId, low: was } = known;
    const lowId = was?.id ?? crypto.randomUUID();
    const days = daysFrom(was?.noticedOn ?? today, on);
    act(
      [
        ...(was ? [] : [{ kind: 'report', itemId, lowId } as const]),
        { kind: 'lasts', itemId, lowId, days, on, says },
      ],
      {
        text,
        undo: () => {
          const back = was?.neededOn && { on: was.neededOn, says: was.says };
          const before = was?.lastsDays ?? known.usualDays;
          act([
            { kind: 'undoLasts', itemId, lowId, was: on, days: before, ...(back && { back }) },
            // If someone else had reported it too, that stands.
            ...(was ? [] : [{ kind: 'undoReport', itemId, lowId, addedItem: false } as const]),
          ]);
        },
      },
      '',
    );
    return undefined;
  }

  /**
   * To the Routine something is for: the one chosen, one of the same name, or a new one. What is still
   * missing is asked there.
   */
  function regular(
    { id: itemId, name, justMe }: Pick<Item, 'id' | 'name' | 'justMe'>,
    chosen?: Routine,
    on?: string,
  ) {
    const known = chosen ?? routines.find((one) => clashes(one, { name, justMe }));
    const routineId = known?.id ?? crypto.randomUUID();
    const uses = known && usedBy(itemId, [known]).length > 0;
    // One that uses something else, or only has the same name, is asked about.
    const sure = !known || !comesRound(known) || (chosen && !known.portions?.some((p) => !p.until));
    setOnly(undefined);
    setAbout(undefined);
    setAboutRoutine({
      id: routineId,
      name: known?.name ?? name,
      ...(justMe && { justMe }),
      ...(!uses && {
        start: {
          on,
          fresh: !known,
          ...(sure ? { itemId } : { ask: 'uses' }),
        },
      }),
    });
  }

  /** Where things have come from, likeliest first for this Item. */
  const knownFor = (item: Pick<Item, 'id'>): Known => {
    const own = items?.find(({ id }) => id === item.id);
    const topic = own && topicOf(own, all);
    const alike = (other: Item) =>
      Boolean(topic) && sameName(topicOf(other, all) ?? '', topic ?? '');
    return {
      ...(own && {
        usual: own,
        products: [
          ...(own.product
            ? [{ name: own.product, ...(own.barcode && { code: own.barcode }) }]
            : []),
          ...otherProducts(own),
        ],
      }),
      names: suppliers(item, items ?? [], alike),
      links: (items ?? []).flatMap(({ order, past = [], shop }) => [
        ...(order ? [order] : []),
        ...past,
        ...(shop ? [shop] : []),
      ]),
    };
  };
  /** Of those ordered today, only one is asked about: the last one here, or the first that needs it. */
  const since = coming.filter(({ order }) => order.orderedOn === today);
  const askedOf = [...since.filter(({ id }) => id === orderedLast), ...since].find((item) =>
    toAsk(item, { fresh: true, mayChange: mayChangeIt(mayChange, item), skipped }).some(
      (one) => one === 'from' || one === 'cost',
    ),
  )?.id;

  function skip(orderId: string, question: string) {
    ignoreSecondTap();
    const next = [...skipped, `${orderId} ${question}`].slice(-MOST_SKIPPED);
    save('skipped', next);
    setSkipped(next);
  }

  const comingCard = (item: ComingItem) => (
    <ComingCard
      key={item.id}
      item={item}
      today={today}
      {...common(item)}
      onArrived={(daysAgo) => arrived(item, daysAgo, isOneOff(item))}
      onRanOut={(taken) => ranOut(item, taken)}
      onExpected={(on) =>
        act({ kind: 'expected', itemId: item.id, orderId: item.order.id, on }, undefined, '')
      }
      known={knownFor(item)}
      onFact={(fact) => act({ kind: 'fact', itemId: item.id, orderId: item.order.id, ...fact })}
      fresh={item.id === askedOf}
      justNow={item.id === orderedLast}
      skipped={skipped}
      onSkip={(question) => skip(item.order.id, question)}
      onEmail={() => setEmail({ about: item })}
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

  /** There is none left, or there is after all. */
  function ranOut({ id: itemId, name, supply, ranOut: was }: Item, taken: string | null) {
    const takeBack = (
      what: 'left' | 'ranOut',
      about: string,
      back: Pick<Item, 'supply' | 'ranOut'>,
    ) => ({
      kind: 'fix' as const,
      fixId: crypto.randomUUID(),
      about,
      fix: { kind: 'notSo' as const, what },
      back,
    });
    if (taken) {
      const change = takeBack('ranOut', taken, { supply: null, ranOut: undefined });
      return act(change, {
        text: `${name}: hasn’t run out`,
        undo: () =>
          act({
            kind: 'undoFix',
            fixId: change.fixId,
            about: taken,
            back: { itemId, supply, ranOut: was },
          }),
      });
    }
    const checkId = crypto.randomUUID();
    act(
      { kind: 'left', itemId, checkId, days: 0 },
      {
        text: `Run out: ${name}`,
        undo: () => act(takeBack('left', checkId, { supply, ranOut: was })),
      },
    );
  }

  /** It can't be ordered until then, or can be after all. */
  function holdUp(item: Item, until: string | null, unsure?: true) {
    const { id: itemId, name, heldUp: was } = item;
    const heldId = crypto.randomUUID();
    const doing = verb(item);
    const when = unsure ? 'yet' : until && `until ${dayName(until, today)}`;
    setHeldUpLast(until ? itemId : undefined);
    act(
      {
        kind: 'heldUp',
        itemId,
        heldId,
        until,
        by: person,
        lowId: item.low?.id,
        ...(unsure && { unsure }),
      },
      {
        text: when ? `${name}: can’t ${doing} it ${when}` : `${name}: you can ${doing} it now`,
        undo: () => {
          setHeldUpLast(undefined);
          act({ kind: 'undoHeldUp', itemId, heldId, was });
        },
      },
    );
  }

  function gotIt(item: NeedingItem) {
    const { id: itemId, name, kind, low, supply, heldUp, ranOut, assignedOnce, past = [] } = item;
    const text = kind === 'service' ? `Done: ${name}` : `Got ${name}`;
    const orderId = crypto.randomUUID();
    const among = !item.advice.soon ? 'later' : theirs(item) ? 'others' : 'mine';
    const some = { mine, others, later }[among];
    const next = some.slice(some.findIndex(({ id }) => id === itemId) + 1).map(({ id }) => id);
    setGotLast({ itemId, orderId, among, next });
    const shown = {
      knew: past.map(({ id }) => id),
      knewOn: past.map(({ arrivedOn }) => arrivedOn),
      dueOn: dueShown(item),
    };
    if (low) {
      const lowId = low.id;
      const back = { itemId, lowId, orderId, low, supply, heldUp, ranOut, assignedOnce };
      act(
        [
          { kind: 'gotIt', itemId, lowId, orderId, ...shown },
          // If someone else had already said, theirs stands.
          ...saysFacts(low.says).map((fact) => ({
            kind: 'fact' as const,
            itemId,
            orderId,
            ...fact,
            was: null,
            ...(fact.what === 'supplier' && { wasLink: null }),
          })),
        ],
        { text, undo: () => act({ kind: 'undoGotIt', ...back }) },
      );
      return;
    }
    act(
      {
        kind: 'got',
        itemId,
        orderId,
        since: supply?.on ?? today,
        orders: supply?.orders ?? 0,
        ...shown,
      },
      {
        text,
        undo: () => act({ kind: 'undoGot', itemId, orderId, supply, heldUp, ranOut, assignedOnce }),
      },
    );
  }

  const oneOffCard = (item: Item, advice?: Advice, plain = false) => (
    <OneOffCard
      key={item.id}
      item={item}
      advice={advice}
      plain={plain}
      today={today}
      {...common(item)}
      onBy={(value) => act({ kind: 'answer', itemId: item.id, question: 'by', value })}
      onBooked={() => ordered(item)}
      onDone={() => finish(item.id, 0)}
    />
  );

  /** Asking something on its card, which its group says while it is closed. */
  function asks(thing: Item | Routine): boolean {
    if ('parts' in thing) return false;
    const may = mayChangeIt(mayChange, thing);
    const comes = coming.find(({ id }) => id === thing.id);
    if (!comes) return may && asksLead(thing) && !isOneOff(thing);
    const { late } = comes.waiting;
    return (
      late || toAsk(comes, { fresh: comes.id === askedOf, mayChange: may, skipped }).length > 0
    );
  }

  /** The one just dealt with here, which is in view even if it has moved to a closed group. */
  const stays = ({ id }: Item | Routine) => id === orderedLast || id === heldUpLast;

  function standing<T extends Item | Routine>(key: string, title: string, things: T[]) {
    const isClosed = closed.includes(key);
    const onClose = () => {
      const next = isClosed ? closed.filter((one) => one !== key) : [...closed, key];
      save('closed', next);
      setClosed(next);
      // Closing it closes all of it.
      setOrderedLast(undefined);
      setHeldUpLast(undefined);
    };
    return { title, things, asks, stays, compact, closed: isClosed, onClose };
  }

  /** Those with no day are at hand, but a few are enough. */
  const whenThereIsTime = (
    <Standing {...standing('whenever', 'When you have time', whenever)}>
      {(some) => (
        <>
          {some.slice(0, MOST_WHENEVER).map((item) => oneOffCard(item, undefined, true))}
          {some.length > MOST_WHENEVER && (
            <p>And {some.length - MOST_WHENEVER} more in Everything.</p>
          )}
        </>
      )}
    </Standing>
  );

  const card = (item: NeedingItem) =>
    isOneOff(item) ? (
      oneOffCard(item, item.advice)
    ) : (
      <NeedingCard
        key={item.id}
        item={item}
        today={today}
        {...common(item)}
        onOrdered={() => ordered(item)}
        onLasts={(days, on) =>
          item.low &&
          act({ kind: 'lasts', itemId: item.id, lowId: item.low.id, days, ...(on && { on }) })
        }
        onRegular={() => regular(item, undefined, item.advice.neededBy)}
        onLeft={(days) =>
          act({ kind: 'left', itemId: item.id, checkId: crypto.randomUUID(), days })
        }
        onCount={(change) => act({ ...change, itemId: item.id })}
        known={knownFor(item)}
        onFact={(orderId, fact) => act({ kind: 'fact', itemId: item.id, orderId, ...fact })}
        onRanOut={(taken) => ranOut(item, taken)}
        onHeldUp={(until, unsure) => holdUp(item, until, unsure)}
        onWhyHeldUp={(why) =>
          item.heldUp &&
          act({ kind: 'whyHeldUp', itemId: item.id, heldId: item.heldUp.id, why }, notice)
        }
        justHeldUp={item.id === heldUpLast}
        heldUpBy={item.heldUp?.by?.id === person.id ? undefined : item.heldUp?.by?.name}
        onGotIt={() => gotIt(item)}
      />
    );

  /** What was said of what came and, if that is the usual from now on, what that changes. */
  function sayUsual(item: Item, one: Past, { facts, answers = [], text, naming }: Said) {
    const itemId = item.id;
    // Asked again another day, not straight away.
    if (facts.some(({ value }) => value === 'unsure')) skip(one.id, unsureOn(today));
    const fact = { kind: 'fact' as const, itemId, orderId: one.id };
    const known = { value: one.product ?? null, code: one.code ?? null };
    act(
      [
        // If someone else had already said, theirs stands.
        ...facts.map((said): Doing => {
          if (said.what === 'product') {
            return { ...fact, ...said, was: known.value, wasCode: known.code };
          }
          return { ...fact, ...said, was: one[said.what] ?? null } as Doing;
        }),
        ...answers.map(
          (said) =>
            ({ kind: 'answer', itemId, ...(!naming && { order: one.id }), ...said }) as Doing,
        ),
      ],
      text
        ? {
            text,
            undo: () =>
              act([
                ...facts.map((said) => ({ ...fact, ...undoFact(one, said) }) as Doing),
                ...answers.map(
                  ({ question }) =>
                    ({ kind: 'answer', itemId, question, value: item[question] ?? null }) as Doing,
                ),
              ]),
          }
        : notice,
    );
  }

  /** Where what was just got came from, and what it cost. */
  function gotAsk() {
    const item = items?.find(({ id }) => id === gotLast?.itemId);
    const one = item?.past?.find(({ id }) => id === gotLast?.orderId);
    const asks =
      item && one
        ? gotAsks(item, one, today, { mayChange: mayChangeIt(mayChange, item), skipped })
        : [];
    if (!item || !one || asks.length === 0) return null;
    // After the last there is nothing there to carry on from, and going to the top would lose the place.
    const leave = () => asks.length === 1 && heading.current?.focus({ preventScroll: true });
    return (
      <GotAsk
        key={one.id}
        item={item}
        one={one}
        asks={asks}
        known={knownFor(item)}
        // What was got can still be undone.
        onFact={(fact) => {
          leave();
          // If it turns out someone else had already said, theirs stands.
          const was = { was: null, ...(fact.what === 'supplier' && { wasLink: null }) };
          const said = { kind: 'fact', itemId: item.id, orderId: one.id, ...fact, ...was } as const;
          act(said, notice);
        }}
        whose={(code) => whoseElse(item, code)}
        onSay={(said) => {
          leave();
          sayUsual(item, one, said);
        }}
        onSkip={(question) => {
          leave();
          if (question === 'name') skip(item.id, 'product');
          else skip(one.id, question);
        }}
      />
    );
  }
  const askingGot = gotAsk();
  /** Asked where the card was, so what is around it stays where it is. */
  function cardsOf(some: (NeedingItem | Routine)[], among: Among) {
    const at = some.findIndex(({ id }) => gotLast?.next.includes(id));
    const before = at < 0 ? some : some.slice(0, at);
    return (
      <>
        {before.map(either)}
        {gotLast?.among === among && askingGot}
        {at >= 0 && some.slice(at).map(either)}
      </>
    );
  }

  /** Going through many of them, each leads back to the list. */
  function leaveList(id?: string) {
    setListing(false);
    setPlace(compact || !isAll(listingOf) || words ? { id } : undefined);
  }
  function closeAbout() {
    setOnly(undefined);
    setAbout(undefined);
    setAboutRoutine(undefined);
    setHistory(undefined);
    if (history && lookingBack) return;
    setLookingBack(undefined);
    if (place) setListing(true);
  }
  function openList() {
    setListingOf(ALL);
    setWords('');
    setListing(true);
  }
  function closeList() {
    setListing(false);
    setPlace(undefined);
  }

  /**
   * Something to keep track of that isn't Running low. Naming a known Item means that one, unless this is
   * just for them and everyone sees that.
   */
  function track(name: string, code?: string, onlyMe = false) {
    const known = named(items ?? [], name, onlyMe);
    const justMe = onlyMe ? { justMe: true as const } : {};
    const itemId = known?.id ?? crypto.randomUUID();
    setAdding(false);
    const routine = named(routines, name, onlyMe);
    if (routine && !known) return setAboutRoutine(routine);
    if (known) giveBarcode(known, code);
    else {
      store.do({ kind: 'track', itemId, name: cleanName(name), ...justMe });
      if (code) for (const change of barcodeOf(itemId, code)) store.do(change);
    }
    setAbout(known ?? { id: itemId, name: cleanName(name), ...justMe });
  }

  /**
   * Something a Routine uses, seen by the same people. Nothing if that is the name of something that needs
   * doing, which can't be used up.
   */
  function newItem(name: string, routine: Routine): string | undefined {
    const { justMe } = routine;
    const known = items?.find((item) => clashes(item, { name, justMe }));
    if (known) return known.kind === 'service' ? undefined : known.id;
    const itemId = crypto.randomUUID();
    store.do({ kind: 'track', itemId, name: cleanName(name), ...(justMe && { justMe }) });
    store.do({ kind: 'answer', itemId, question: 'kind', value: 'buy' });
    return itemId;
  }

  function look(next: 'cards' | 'orbit') {
    save('view', next);
    setView(next);
    // No longer the thing just done, so coming back doesn't go to it.
    setOrderedLast(undefined);
    setGotLast(undefined);
    setHeldUpLast(undefined);
  }

  const count = (items?.length ?? 0) + routines.length;
  const anything = count > 0;
  const circling = view === 'orbit' && items && anything;
  const isShown = (thing: Item | Routine, { hidden, topic }: Showing) =>
    !hidden.includes(typeOf(thing)) && (!topic || sameName(topicOf(thing, all) ?? '', topic));
  const topics = topicsIn(all);
  /** The last thing to do with it may since be to do with something else. */
  const still = ({ hidden, topic }: Showing): Showing => ({
    hidden,
    topic: topics.find((name) => sameName(name, topic ?? '')),
  });
  const circlingNow = still(circlingOf);
  const listingNow = still(listingOf);
  const showing = (thing: Item | Routine) => isShown(thing, circlingNow);
  const sky = circling
    ? orbit(
        { items: items.filter(showing), routines: routines.filter(showing) },
        clock,
        picked,
        routines,
        (thing) => Boolean(theirs(thing)),
      )
    : { planets: [], more: 0, resting: 0 };
  const isPicked = ({ id, moons }: Planet) => [{ id }, ...moons].some((one) => one.id === picked);
  const needsMe = ({ id, moons }: Planet) =>
    [{ id }, ...moons].some((one) => mine.some(({ id }) => id === one.id));
  const chosen = sky.planets.find(isPicked) ?? sky.planets.find(needsMe) ?? sky.planets[0];
  // Kept even if something more urgent turns up, so a card never changes under someone's thumb.
  if (circling && chosen && !isPicked(chosen)) setPicked(chosen.id);
  const together = chosen ? [chosen.id, ...chosen.moons.map(({ id }) => id)] : [];
  const unseen = (chosen: Showing) => {
    const of = (some: (Item | Routine)[]) => some.filter((one) => !isShown(one, chosen)).length;
    return {
      topics,
      count: of([...(items ?? []), ...routines]),
      needing: of(mine),
    };
  };

  /** Its card is only what it is, so how much is left is asked below. */
  const isResting = (item: Item) =>
    !isOneOff(item) && ![...needing, ...coming].some(({ id }) => id === item.id);
  const sayLeft = ({ id: itemId, name }: Item, change: Left) =>
    act({ ...change, itemId }, { text: `Saved: ${name}` });

  function cardFor(item: Item) {
    const needs = needing.find(({ id }) => id === item.id);
    if (needs) return card(needs);
    const comes = coming.find(({ id }) => id === item.id);
    if (comes) return comingCard(comes);
    if (isOneOff(item)) return oneOffCard(item);
    return (
      <RestingCard
        key={item.id}
        item={item}
        today={today}
        photo={photo(item)}
        whose={whose(item)}
        onReport={() => reportItem(item)}
        onEdit={() => setAbout(item)}
      />
    );
  }

  // By name if someone else had just added it: the server keeps theirs.
  const shown =
    about &&
    (items?.find((item) => item.id === about.id) ?? named(items ?? [], about.name, about.justMe));
  // Gone, so it mustn't open by itself if it ever comes back.
  if (about && items && !shown) {
    setAbout(undefined);
    setPlace(undefined);
  }
  const shownRoutine =
    aboutRoutine &&
    (routines.find(({ id }) => id === aboutRoutine.id) ??
      named(routines, aboutRoutine.name, aboutRoutine.justMe) ??
      (aboutRoutine.start?.fresh
        ? {
            ...newRoutine(aboutRoutine.id, aboutRoutine.name),
            ...(aboutRoutine.justMe && { justMe: true as const }),
          }
        : undefined));
  if (aboutRoutine && !shownRoutine) {
    setAboutRoutine(undefined);
    setPlace(undefined);
  }

  /** Answers with what is wrong with the name without it, if it is to be taken out of there. */
  function sayEmoji(
    thing: Item | Routine,
    others: (Item | Routine)[],
    value: string | null,
    name?: string,
  ) {
    const problem = name && rename(thing, others, name);
    if (problem) return problem;
    if ('parts' in thing) store.do({ kind: 'emoji', routineId: thing.id, value });
    else store.do({ kind: 'answer', itemId: thing.id, question: 'emoji', value });
    return undefined;
  }

  /** Of both halves of a pair, so none is left saying something else if they are parted later. */
  function sayTopic(thing: Item | Routine, topic: string | null) {
    for (const one of sharing(thing, all)) {
      if ('parts' in one) store.do({ kind: 'topic', routineId: one.id, value: topic });
      else store.do({ kind: 'answer', itemId: one.id, question: 'topic', value: topic });
    }
  }

  function sayWho(thing: Item | Routine, given: Assigning) {
    for (const one of assigning(thing, given).said) store.do(one);
  }

  /** Only now is there anything to keep. */
  function keepRoutine({ id: routineId, name, justMe }: Routine) {
    if (!routines.some(({ id }) => id === routineId)) {
      store.do({ kind: 'addRoutine', routineId, name, ...(justMe && { justMe }) });
    }
    if (aboutRoutine?.start?.fresh) {
      setAboutRoutine({ ...aboutRoutine, start: { ...aboutRoutine.start, fresh: false } });
    }
  }

  const routineCard = ({ routine, occurrence }: (typeof due)[number]) => (
    <RoutineCard
      key={routine.id}
      routine={routine}
      doing={adviseRoutine(routine, occurrence, today, items)}
      {...whoFor(routine)}
      open={open === routine.id}
      onToggle={() => {
        setOpen(open === routine.id ? undefined : routine.id);
        setPicked(routine.id);
      }}
      unsent={
        problem !== undefined && waiting.some((c) => 'routineId' in c && c.routineId === routine.id)
      }
      onEdit={(one) => {
        setOnly(one);
        setAboutRoutine(routine);
      }}
      occurrence={occurrence}
      today={today}
      onDone={() => done(routine, occurrence)}
      onOnce={(once) => changeOnce(routine, once)}
    />
  );

  const either = (one: NeedingItem | Routine) => ('parts' in one ? cardOf(one.id) : card(one));

  /** The card of whatever is picked in the Orbit view. */
  function cardOf(id: string) {
    const item = items?.find((one) => one.id === id);
    if (item) return cardFor(item);
    const now = due.find(({ routine }) => routine.id === id);
    if (now) return routineCard(now);
    const routine = routines.find((one) => one.id === id);
    return (
      routine && (
        <RestingRoutineCard
          key={id}
          routine={routine}
          clock={clock}
          whose={whose(routine)}
          onEdit={() => setAboutRoutine(routine)}
        />
      )
    );
  }

  /** In the Orbit view, only about the one picked. */
  const oneAsk = (about: Item[]) => (
    <OneAsk
      items={about}
      routines={routines}
      kept={items ?? []}
      onPair={(item, routine) => regular(item, routine)}
      first={cameLast}
      skipped={skipped}
      whose={whoseElse}
      onUsual={sayUsual}
      onSkip={(orderId, question) => {
        // The button goes with it, so the keyboard would lose its place.
        heading.current?.focus({ preventScroll: true });
        skip(orderId, question);
      }}
      today={today}
      onSay={(said, text, back) => act(said, { text, undo: () => act(back) })}
    />
  );

  const seen = items?.find(({ id }) => id === seeing);
  if (seeing && !seen?.photo) setSeeing(undefined);
  const needed = mine.length;
  const doing = others.map(theirs);
  /** By name, if they are all one Person's. */
  const oneOther = doing.every((one) => one?.id === doing[0]?.id) ? doing[0]?.name : undefined;
  const quiet = needing.length + coming.length + due.length === 0;

  const allItems = (
    <div className="all-items">
      <Way
        hint={
          sky.resting > 0
            ? `${sky.resting} more ${sky.resting === 1 ? 'needs' : 'need'} nothing now`
            : count === 1
              ? 'One thing'
              : `${count} things`
        }
        onGo={openList}
      >
        Everything
      </Way>
    </div>
  );

  return (
    <MayChange value={mayChange}>
      {!items && !problem && <Loading />}
      {!items && problem && (
        <div className="calm">
          <p role="alert">{UNREACHABLE}</p>
          <button className="primary" type="button" onClick={() => store.sync()}>
            Try again
          </button>
        </div>
      )}
      {items && anything && (
        <div className="view">
          <Choices label="See home as" options={VIEWS} chosen={view} onChoose={look} />
          {!circling && !quiet && <Orbit small />}
        </div>
      )}
      {circling && (
        <div className="cards">
          <h1 ref={heading} tabIndex={-1}>
            {quiet ? 'All quiet' : needsYou(needed)}
          </h1>
          {connection}
          <Types showing={circlingNow} onShow={setCirclingOf} {...unseen(circlingNow)} />
          <OrbitView
            planets={sky.planets}
            clock={clock}
            picked={chosen?.id}
            whose={whose}
            onPick={(id) => {
              setPicked(id);
              setOpen(undefined);
              setGotLast(undefined);
            }}
          />
          {together.map(cardOf)}
          {quiet && !chosen && <p>Nothing needs you right now.</p>}
          {askingGot ?? oneAsk(items.filter(({ id }) => together.includes(id)))}
          {sky.more > 0 && <p>And {sky.more} more in Everything.</p>}
          {allItems}
        </div>
      )}
      {items && !circling && quiet && (
        <div className="calm">
          <Orbit />
          <h1 ref={heading} tabIndex={-1}>
            All quiet
          </h1>
          <p>Nothing needs you right now.</p>
          {connection}
          {askingGot ?? oneAsk(items)}
          {whenever.length > 0 && <div className="cards">{whenThereIsTime}</div>}
          {allItems}
        </div>
      )}
      {items && !circling && !quiet && (
        <div className="cards">
          <h1 ref={heading} tabIndex={-1}>
            {needsYou(needed)}
          </h1>
          {connection}
          <Standing things={mine} asks={asks} compact={compact}>
            {(some) => cardsOf(some, 'mine')}
          </Standing>
          {/* Below what is On its way, where the card of what came was. Closed, it would look like part of it. */}
          {closed.includes('coming') && oneAsk(items)}
          <Standing {...standing('coming', 'On its way', bought)}>
            {(some) => some.map(comingCard)}
          </Standing>
          {!closed.includes('coming') && oneAsk(items)}
          <Standing
            {...standing('others', oneOther ? `${oneOther} is doing` : 'Others are doing', others)}
          >
            {(some) => cardsOf(some, 'others')}
          </Standing>
          <Standing {...standing('booked', 'Booked', booked)}>
            {(some) => some.map(comingCard)}
          </Standing>
          <Standing {...standing('later', 'Coming up', later)}>
            {(some) => cardsOf(some, 'later')}
          </Standing>
          {whenThereIsTime}
          {allItems}
        </div>
      )}
      <div className="at-hand">
        <div role="status">
          {notice && (
            <div className="notice">
              <p className={notice.undo ? undefined : 'whole'}>{instead ?? notice.text}</p>
              {notice.undo && !instead && (
                <button type="button" onClick={notice.undo}>
                  Undo
                </button>
              )}
            </div>
          )}
        </div>
        {items && (
          <div className="row">
            <button className="report" type="button" onClick={() => setReporting(true)}>
              Running low
            </button>
            {mayChange && (
              <button className="add-new" type="button" onClick={() => setAdding(true)}>
                Add
              </button>
            )}
          </div>
        )}
      </div>
      {listing && (
        <ItemsSheet
          items={items ?? []}
          routines={routines}
          clock={clock}
          onPick={(item) => {
            leaveList(item.id);
            setAbout(item);
          }}
          onPickRoutine={(routine) => {
            leaveList(routine.id);
            setAboutRoutine(routine);
          }}
          at={place?.id}
          showing={listingNow}
          onShow={setListingOf}
          isShown={(thing) => isShown(thing, listingNow)}
          onTopic={sayTopic}
          whose={whose}
          unseen={unseen(listingNow)}
          words={words}
          onWords={setWords}
          compact={compact}
          onCompact={onCompact}
          onHistory={() => {
            leaveList();
            setHistory({});
          }}
          onLookBack={() => {
            leaveList();
            setLookingBack(LOOKING);
          }}
          onClose={closeList}
        />
      )}
      {shown && !mayChangeIt(mayChange, shown) && (
        <LookSheet
          name={shown.name}
          problem={stoppedAbout(shown.id)}
          note={shown.order && shown.kind !== 'service' ? shown.note : undefined}
          onHistory={() => {
            setAbout(undefined);
            setHistory({ of: shown });
          }}
          onClose={closeAbout}
        >
          {cardFor(shown)}
          {isResting(shown) && shown.kind !== 'service' && (
            <LeftAsk item={shown} onSay={(change) => sayLeft(shown, change)} />
          )}
        </LookSheet>
      )}
      {shownRoutine && !mayChangeIt(mayChange, shownRoutine) && (
        <LookSheet
          name={shownRoutine.name}
          problem={stoppedAbout(shownRoutine.id)}
          onHistory={() => {
            setAboutRoutine(undefined);
            setHistory({ of: shownRoutine });
          }}
          onClose={closeAbout}
        >
          {cardOf(shownRoutine.id)}
        </LookSheet>
      )}
      {shown && mayChangeIt(mayChange, shown) && (
        <ItemSheet
          // Not its own id, which changes if someone else had just added it. What is typed stays.
          key={about?.id}
          item={shown}
          all={all}
          onTopic={(topic) => sayTopic(shown, topic)}
          onEmoji={(emoji, name) => sayEmoji(shown, items ?? [], emoji, name)}
          person={person}
          onAssign={(said) => sayWho(shown, said)}
          onJustMe={(value) => store.do(seesOf(shown, value))}
          onShare={(personId, value) =>
            store.do({ kind: 'share', itemId: shown.id, personId, value })
          }
          onRegular={(routine) => regular(shown, routine)}
          onRanOut={(taken) => ranOut(shown, taken)}
          today={today}
          only={only}
          onDo={(change) => store.do({ ...change, itemId: shown.id })}
          photo={shown.photo ? photoAt(household.id, shown.photo) : undefined}
          whose={(code) => whoseElse(shown, code)}
          onPhoto={(data) => changePhoto(shown, data)}
          onRoutine={() => {
            const routineId = crypto.randomUUID();
            const { justMe } = shown;
            store.do({
              kind: 'addRoutine',
              routineId,
              name: shown.name,
              insteadOf: shown.id,
              ...(justMe && { justMe }),
            });
            for (const kind of ['note', 'topic', 'emoji', 'assigned'] as const) {
              const value = shown[kind];
              // Nothing in particular was said too.
              if (typeof value === 'string') store.do({ kind, routineId, value, ifNone: true });
            }
            setAbout(undefined);
            setAboutRoutine({ id: routineId, name: shown.name, ...(justMe && { justMe }) });
          }}
          problem={refusedAbout(shown.id)}
          onRename={(name) => rename(shown, items ?? [], name)}
          onHistory={() => {
            setAbout(undefined);
            setHistory({ of: shown });
          }}
          onRemove={() => {
            // Home, which is where Undo shows.
            setPlace(undefined);
            setAbout(undefined);
            act(
              { kind: 'remove', itemId: shown.id },
              {
                text: `Removed: ${shown.name}`,
                undo: () => act({ kind: 'undoRemove', itemId: shown.id, item: shown }),
              },
            );
          }}
          onClose={closeAbout}
        />
      )}
      {seen?.photo && (
        <PhotoSheet
          name={seen.name}
          src={photoAt(household.id, seen.photo)}
          onChange={
            mayChangeIt(mayChange, seen)
              ? () => {
                  setSeeing(undefined);
                  setOnly('photo');
                  setAbout(seen);
                }
              : undefined
          }
          onClose={() => setSeeing(undefined)}
        />
      )}
      {shownRoutine && mayChangeIt(mayChange, shownRoutine) && (
        <RoutineSheet
          key={aboutRoutine?.id}
          routine={shownRoutine}
          clock={clock}
          all={all}
          onTopic={(topic) => {
            keepRoutine(shownRoutine);
            sayTopic(shownRoutine, topic);
          }}
          onEmoji={(emoji, name) => {
            keepRoutine(shownRoutine);
            return sayEmoji(shownRoutine, routines, emoji, name);
          }}
          person={person}
          onAssign={(said) => {
            keepRoutine(shownRoutine);
            sayWho(shownRoutine, said);
          }}
          onJustMe={(value) => {
            keepRoutine(shownRoutine);
            store.do(seesOf(shownRoutine, value));
          }}
          onShare={(personId, value) => {
            keepRoutine(shownRoutine);
            store.do({ kind: 'share', routineId: shownRoutine.id, personId, value });
          }}
          only={only}
          start={aboutRoutine?.start}
          onDo={(change) => {
            keepRoutine(shownRoutine);
            store.do({ ...change, routineId: shownRoutine.id });
          }}
          onItem={(itemId, change) => store.do({ ...change, itemId })}
          onNewItem={(name) => newItem(name, shownRoutine)}
          onGoItem={(item) => {
            setAboutRoutine(undefined);
            setAbout(item);
          }}
          problem={refusedAbout(shownRoutine.id)}
          onRename={(name) => {
            const same =
              !sameName(name, shownRoutine.name) &&
              routines.some(
                (one) => one.id !== shownRoutine.id && clashes(one, { ...shownRoutine, name }),
              );
            if (!same && cleanName(name)) keepRoutine(shownRoutine);
            return rename(shownRoutine, routines, name);
          }}
          onHistory={() => {
            setAboutRoutine(undefined);
            setHistory({ of: shownRoutine });
          }}
          onRemove={() => {
            setPlace(undefined);
            setAboutRoutine(undefined);
            const routineId = shownRoutine.id;
            if (!routines.some(({ id }) => id === routineId)) return;
            act(
              { kind: 'removeRoutine', routineId },
              {
                text: `Removed: ${shownRoutine.name}`,
                undo: () => act({ kind: 'undoRemoveRoutine', routineId, routine: shownRoutine }),
              },
            );
          }}
          onClose={closeAbout}
        />
      )}
      {lookingBack && !history && (
        <LookingBackSheet
          asking={{ personId: person.id, householdId: household.id }}
          today={today}
          looking={lookingBack}
          onLook={setLookingBack}
          topicFor={(of) => {
            const item = items?.find(({ id }) => id === of.id);
            return (item ? topicOf(item, all) : of.topic) ?? undefined;
          }}
          onPick={(of) => setHistory({ of })}
          setTo={(id) => {
            const item = items?.find((one) => one.id === id);
            // What a Routine uses is counted, and a service comes round when it is wanted.
            const says = item && item.kind !== 'service' && !inUse(item.uses ?? []);
            if (!says || !mayChangeIt(mayChange, item)) return undefined;
            const { orderLasts, lastedFrom = null, product } = item;
            return { orderLasts, lastedFrom, product };
          }}
          onSet={(itemId, to) => {
            const answer = { kind: 'answer' as const, itemId };
            const was = items?.find(({ id }) => id === itemId)?.lastedFrom ?? null;
            if (to.lastedFrom !== was) {
              store.do({ ...answer, question: 'lastedFrom', value: to.lastedFrom });
            }
            store.do({ ...answer, question: 'orderLasts', value: to.orderLasts });
          }}
          version={items}
          onSync={() => store.sync()}
          onClose={closeAbout}
        />
      )}
      {history && (
        <HistorySheet
          asking={{ personId: person.id, householdId: household.id }}
          of={history.of}
          note={deliveryWords(items?.find(({ id }) => id === history.of?.id) ?? { kind: null })}
          today={today}
          version={items}
          isUsed={(of) =>
            (of.kind === 'routine' ? routines : (items ?? [])).some((one) => clashes(one, of))
          }
          suppliersFor={(id) => knownFor({ id })}
          waiting={waiting}
          offline={problem !== undefined}
          refused={refused}
          onDo={(change) => store.do(change)}
          onSync={() => store.sync()}
          compact={compact}
          onCompact={onCompact}
          onClose={closeAbout}
        />
      )}
      {adding && mayChange && (
        <AddSheet
          shared={isShared(all) && everyone(all, person.id)}
          onName={(name, justMe) => track(name, undefined, justMe)}
          onScan={(justMe) => {
            setAdding(false);
            setScanning(justMe ? 'addJustMe' : 'add');
          }}
          onEmail={() => {
            setAdding(false);
            setEmail({});
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {email && items && (
        <OrderSheet
          shared={email.text}
          about={email.about}
          items={items}
          known={knownFor({ id: email.about?.id ?? '' })}
          today={today}
          timeZone={household.timeZone}
          others={isShared(all) && everyone(all, person.id)}
          onOrdered={orderedBy}
          onDue={dueOn}
          onClose={() => setEmail(undefined)}
        />
      )}
      {scanning && (
        <ScanSheet
          items={(items ?? []).filter(
            ({ kind, justMe }) => kind !== 'service' && (justMe || scanning !== 'addJustMe'),
          )}
          onCode={(code) => {
            const known = ofBarcode(code, scanning === 'addJustMe');
            if (!known) return false;
            setScanning(undefined);
            if (scanning === 'low') reportKnown(known);
            else setAbout(known);
            return true;
          }}
          onPick={(item, code) => {
            setScanning(undefined);
            if (scanning === 'low') return reportKnown(item, code);
            giveBarcode(item, code);
            setAbout(item);
          }}
          onName={(name, code) => {
            setScanning(undefined);
            if (scanning === 'low') reportNamed(name, code);
            else track(name, code, scanning === 'addJustMe');
          }}
          onClose={() => setScanning(undefined)}
        />
      )}
      {reporting && (
        <ReportSheet
          items={(items ?? []).filter((item) => !item.low && !item.order && !isOneOff(item))}
          onPick={reportItem}
          onName={(name) => reportNamed(name)}
          onScan={() => {
            setReporting(false);
            setScanning('low');
          }}
          onClose={() => setReporting(false)}
        />
      )}
    </MayChange>
  );
}

function connectionWords(problem: NonNullable<View['problem']>, waiting: number): string {
  const what = problem === 'trouble' ? 'Orbit is having trouble.' : 'Can’t reach Orbit.';
  if (waiting === 0) return `${what} This is what this phone last knew.`;
  const changes = waiting === 1 ? 'One change' : `${waiting} changes`;
  return `${what} ${changes} will be sent when it’s back.`;
}

const expected = ({ order, waiting }: ComingItem) => waiting.expectedOn ?? order.orderedOn;

function needsYou(count: number): string {
  if (count === 0) return 'Nothing needs you yet';
  if (count === 1) return 'One thing needs you';
  const words = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  return `${words[count - 2] ?? count} things need you`;
}
