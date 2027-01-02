import { useCallback, useEffect, useRef, useState } from 'react';
import type { Change, Fix } from '../../shared/src/changes.ts';
import { addDays, dayName } from '../../shared/src/dates.ts';
import { type Happened, type History, historyWords, type Yours } from '../../shared/src/history.ts';
import { hasTiming, type SaidFact, TIMINGS } from '../../shared/src/past.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { undoFact } from '../../shared/src/shops.ts';
import { type Asked, Asks } from './Asks.tsx';
import { type Asking, explain, getHistory } from './api.ts';
import { Choices } from './Choices.tsx';
import { type Compactness, CompactSwitch } from './Compact.tsx';
import { DayAsk } from './DayAsk.tsx';
import { mayChangeIt, useMayChange } from './mayChange.ts';
import { factAsks, type Known, muchAsk, productAsk } from './OrderFacts.tsx';
import { Sheet } from './Sheet.tsx';
import type { Store } from './store.ts';

const PAGE = 30;
/** Longer ago than anything here. */
const LONG_AGO_DAYS = 366 * 20;

type Doing = Parameters<Store['do']>[0];

interface Props extends Compactness {
  asking: Asking;
  /** Everything in the Household if missing. */
  of?: { id: string; name: string };
  /** What it all adds up to, if anything. */
  note?: string;
  today: string;
  /** Anything that changes when what is recorded may have, so this is looked up again. */
  version: unknown;
  /** Whether something kept now has its name. */
  isUsed: (removed: Happened['of']) => boolean;
  /** Where things have come from before, likeliest first for this Item. */
  suppliersFor: (itemId: string) => Known;
  /** Done here, but the server doesn't have it yet. */
  waiting: Change[];
  offline: boolean;
  refused?: { text: string; change: Change };
  onDo: (change: Doing) => void;
  onSync: () => Promise<void>;
  onClose: () => void;
}

/** What tells one change from another before and after it is kept. */
const same = (a: Doing, b: Change) =>
  a.kind === b.kind &&
  (('fixId' in a && 'fixId' in b && a.fixId === b.fixId) ||
    ('doneId' in a && 'doneId' in b && a.doneId === b.doneId) ||
    (a.kind === 'fact' &&
      b.kind === 'fact' &&
      a.orderId === b.orderId &&
      a.what === b.what &&
      a.value === b.value &&
      (a.what !== 'supplier' || b.what !== 'supplier' || (a.link ?? null) === (b.link ?? null))));

/** What has been recorded, newest first. The phone doesn't keep it, so it needs a connection. */
export function HistorySheet({
  asking,
  of,
  note,
  today,
  version,
  isUsed,
  suppliersFor,
  waiting,
  offline,
  refused,
  compact,
  onCompact,
  onDo,
  onSync,
  onClose,
}: Props) {
  const mayChange = useMayChange();
  const [history, setHistory] = useState<History>();
  const [most, setMost] = useState(PAGE);
  const [problem, setProblem] = useState('');
  /** The one being put right. */
  const [open, setOpen] = useState<string>();
  /** What was last put right, and how to undo it unless that was the undoing. */
  const [last, setLast] = useState<{ change: Doing; undo?: Doing }>();
  const said = useRef<HTMLDivElement>(null);
  /** Only the answer to the latest question counts. */
  const asked = useRef(0);
  const { personId, householdId } = asking;
  const id = of?.id;

  const look = useCallback(async () => {
    asked.current += 1;
    const mine = asked.current;
    try {
      const answer = await getHistory({ personId, householdId }, id, most);
      if (mine !== asked.current) return;
      setHistory(answer);
      setProblem('');
    } catch (error) {
      if (mine === asked.current) setProblem(explain(error));
    }
  }, [personId, householdId, id, most]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: looked up again when something has changed
  useEffect(() => {
    look();
  }, [look, version]);

  // The button just used has gone, so carry on from what came of it.
  useEffect(() => {
    if (last) said.current?.focus();
  }, [last]);

  function act(change: Doing, undo?: Doing) {
    setOpen(undefined);
    setLast({ change, undo });
    onDo(change);
  }

  const wrong = last && refused && same(last.change, refused.change) ? refused.text : undefined;
  const unsent = last && waiting.some((one) => same(last.change, one));
  const undo = wrong ? undefined : last?.undo;
  function outcome() {
    if (wrong) return wrong;
    if (unsent) return offline ? 'This will be sent when Orbit is back.' : 'Saving …';
    return last?.undo ? 'Put right.' : 'Undone.';
  }

  return (
    <Sheet
      title={of ? `${of.name} so far` : 'What has happened'}
      aside={<CompactSwitch compact={compact} onCompact={onCompact} />}
      onClose={onClose}
    >
      {last && (
        <div className="notice" role="status" tabIndex={-1} ref={said}>
          <p>{outcome()}</p>
          {undo && (
            <button type="button" onClick={() => act(undo)}>
              Undo
            </button>
          )}
        </div>
      )}
      {note && <p>{note}</p>}
      {history?.happened.length === 0 && <p>Nothing yet.</p>}
      {history?.happened.map((one) => {
        const { what, detail } = historyWords(one, today);
        const key = `${one.kind} ${one.id}`;
        const day = sentence(dayName(one.day, today));
        const title = of ? what : `${one.of.name}: ${what[0]?.toLowerCase()}${what.slice(1)}`;
        const toggle = () => setOpen(open === key ? undefined : key);
        return (
          <section className={compact ? 'happened compact' : 'happened'} key={key}>
            {compact && !detail && !canChange(one, mayChange) ? (
              <div className="entry">
                <strong>{title}</strong>
                <span>{day}</span>
              </div>
            ) : compact ? (
              <button className="entry" type="button" aria-expanded={open === key} onClick={toggle}>
                <strong>{title}</strong>
                <span>{day}</span>
                {detail && <span className="detail">{detail}</span>}
              </button>
            ) : (
              <>
                <p>{day}</p>
                <strong>{title}</strong>
                {detail && <p>{detail}</p>}
              </>
            )}
            {!compact && canChange(one, mayChange) && (
              <button
                className="quiet"
                type="button"
                aria-expanded={open === key}
                aria-label={`Change: ${one.of.name}, ${what}, ${day}`}
                onClick={toggle}
              >
                {open === key ? 'Leave it' : 'Change'}
              </button>
            )}
            {open === key && canChange(one, mayChange) && (
              <PutRight
                one={one}
                today={today}
                isUsed={isUsed}
                suppliersFor={suppliersFor}
                onDo={act}
              />
            )}
          </section>
        );
      })}
      <p role="status">{problem || (history ? '' : 'Looking …')}</p>
      {problem && (
        <button className="chip" type="button" onClick={() => onSync().then(look)}>
          Try again
        </button>
      )}
      {history?.more && !problem && (
        <button className="chip" type="button" onClick={() => setMost(most + PAGE)}>
          Show earlier
        </button>
      )}
    </Sheet>
  );
}

/**
 * Something removed has to be brought back before anything else about it is changed. Someone who can
 * only use things can put right what they recorded, and say that something was done.
 */
function canChange(one: Happened, mayChange: boolean) {
  // It is changed on its card, while it still matters.
  if (one.kind === 'heldUp') return false;
  if (one.of.removed !== (one.kind === 'removed')) return false;
  if (mayChangeIt(mayChange, one.of) || (one.kind === 'day' && one.doneBy.length === 0))
    return true;
  return Boolean(one.yours?.length);
}

/** What could be wrong about it, each put right with one answer. */
function PutRight({
  one,
  today,
  isUsed,
  suppliersFor,
  onDo,
}: {
  one: Happened;
  today: string;
  isUsed: Props['isUsed'];
  suppliersFor: Props['suppliersFor'];
  onDo: (change: Doing, back: Doing) => void;
}) {
  const mayChange = useMayChange(one.of);
  const yours = (what: Yours) => mayChange || one.yours?.includes(what);
  function fix(about: string, what: Fix) {
    const fixId = crypto.randomUUID();
    onDo({ kind: 'fix', fixId, about, fix: what }, { kind: 'undoFix', fixId, about });
  }
  const never = (what: 'low' | 'order' | 'left') => (
    <button className="chip" type="button" onClick={() => fix(one.id, { kind: 'notSo', what })}>
      This didn’t happen
    </button>
  );
  const service = one.of.kind === 'service';
  switch (one.kind) {
    case 'low':
      return never('low');
    case 'left':
    case 'count':
      return never('left');
    case 'removed':
      if (isUsed(one.of)) {
        return (
          <p>Something else has that name now. Rename that one first, then bring this back.</p>
        );
      }
      return (
        <button
          className="chip"
          type="button"
          onClick={() => fix(one.of.id, { kind: 'bringBack' })}
        >
          Bring it back
        </button>
      );
    case 'day': {
      const { id: routineId } = one.of;
      const on = one.day;
      const doneId = crypto.randomUUID();
      return one.doneBy.length > 0 ? (
        <button
          className="chip"
          type="button"
          onClick={() => fix(routineId, { kind: 'notDone', on })}
        >
          It wasn’t done
        </button>
      ) : (
        <button
          className="chip"
          type="button"
          onClick={() =>
            onDo(
              { kind: 'done', routineId, doneId, on },
              { kind: 'undoDone', routineId, doneId, on },
            )
          }
        >
          It was done
        </button>
      );
    }
    case 'order': {
      const { orderedOn, arrived, arrivedOn } = one;
      // Only the day that was wrong, as someone else may have said the other since.
      const dates = (changes: { orderedOn?: string; arrivedOn?: string | null }) =>
        fix(one.id, { kind: 'dates', ...changes });
      const fact = { kind: 'fact' as const, itemId: one.of.id, orderId: one.id };
      const say = (said: SaidFact) =>
        onDo({ ...fact, ...said }, { ...fact, ...undoFact(one, said) });
      const longAgo = addDays(today, -LONG_AGO_DAYS);
      const timing = TIMINGS.find(({ value }) => value === one.timing)?.label;
      const asks: Asked[] = [
        ...(one.got || !yours('ordered')
          ? []
          : [
              {
                id: 'ordered',
                fact: service ? 'Booked' : 'Ordered',
                known: dayName(orderedOn, today),
                ask: () => (
                  <DayAsk
                    label={service ? 'When was it booked?' : 'When was it ordered?'}
                    from={longAgo}
                    to={arrivedOn ?? today}
                    chosen={orderedOn}
                    onChoose={(day) => dates({ orderedOn: day })}
                  />
                ),
              },
            ]),
        ...(arrived && yours('arrived')
          ? [
              {
                id: 'arrived',
                fact: service ? 'Done' : one.got ? 'Got' : 'Arrived',
                known: arrivedOn ? dayName(arrivedOn, today) : 'Some day',
                ask: () => (
                  <>
                    <DayAsk
                      label={service ? 'When was it done?' : 'When did it arrive?'}
                      from={one.got ? longAgo : orderedOn}
                      to={today}
                      chosen={arrivedOn}
                      // Bought there and then, both are the same day.
                      onChoose={(day) =>
                        dates({ arrivedOn: day, ...(one.got && { orderedOn: day }) })
                      }
                    />
                    {arrivedOn && !one.got && (
                      <button
                        className="quiet"
                        type="button"
                        onClick={() => dates({ arrivedOn: null })}
                      >
                        Not sure which day
                      </button>
                    )}
                  </>
                ),
              },
            ]
          : []),
        ...(arrived && hasTiming(one, one.of.kind)
          ? [
              {
                id: 'timing',
                fact: 'In time?',
                known: timing,
                spoken: `Did it come in time? ${timing ?? ''}`.trim(),
                ask: () => (
                  <Choices
                    label="Did it come in time?"
                    options={TIMINGS}
                    chosen={one.timing ?? null}
                    onChoose={(value) => say({ what: 'timing', value })}
                  />
                ),
              },
            ]
          : []),
        ...(service
          ? []
          : [
              productAsk(one, suppliersFor(one.of.id), say),
              muchAsk(one, suppliersFor(one.of.id), say),
            ]),
        ...factAsks(one, one.of.kind, suppliersFor(one.of.id), say),
      ];
      return <Asks all={asks}>{yours('it') && never('order')}</Asks>;
    }
  }
}
