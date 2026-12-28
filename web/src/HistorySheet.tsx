import { useCallback, useEffect, useState } from 'react';
import type { Fix } from '../../shared/src/changes.ts';
import { addDays, dayName } from '../../shared/src/dates.ts';
import { type Happened, type History, historyWords } from '../../shared/src/history.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { type Asking, explain, getHistory } from './api.ts';
import { DayAsk } from './DayAsk.tsx';
import { Sheet } from './Sheet.tsx';
import type { Store } from './store.ts';

const PAGE = 30;
/** Longer ago than anything here. */
const LONG_AGO_DAYS = 366 * 20;

type Doing = Parameters<Store['do']>[0];

interface Props {
  asking: Asking;
  /** Everything in the Household if missing. */
  of?: { id: string; name: string };
  today: string;
  /** Anything that changes when what is recorded may have, so this is looked up again. */
  version: unknown;
  /** Whether something kept now has its name. */
  isUsed: (removed: Happened['of']) => boolean;
  onDo: (change: Doing) => void;
  onClose: () => void;
}

/** What has been recorded, newest first. The phone doesn't keep it, so it needs a connection. */
export function HistorySheet({ asking, of, today, version, isUsed, onDo, onClose }: Props) {
  const [history, setHistory] = useState<History>();
  const [most, setMost] = useState(PAGE);
  const [problem, setProblem] = useState('');
  /** The one being put right. */
  const [open, setOpen] = useState<string>();
  const [undo, setUndo] = useState<Doing>();
  const { personId, householdId } = asking;
  const id = of?.id;

  const look = useCallback(async () => {
    try {
      setHistory(await getHistory({ personId, householdId }, id, most));
      setProblem('');
    } catch (error) {
      setProblem(explain(error));
    }
  }, [personId, householdId, id, most]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: looked up again when something has changed
  useEffect(() => {
    look();
  }, [look, version]);

  function act(change: Doing, back: Doing) {
    setOpen(undefined);
    setUndo(back);
    onDo(change);
  }

  return (
    <Sheet title={of ? `${of.name} so far` : 'What has happened'} onClose={onClose}>
      {undo && (
        <div className="notice" role="status">
          <p>Put right.</p>
          <button
            type="button"
            onClick={() => {
              setUndo(undefined);
              onDo(undo);
            }}
          >
            Undo
          </button>
        </div>
      )}
      {history?.happened.length === 0 && <p>Nothing yet.</p>}
      {history?.happened.map((one) => {
        const { what, detail } = historyWords(one, today);
        const key = `${one.kind} ${one.id}`;
        const day = sentence(dayName(one.day, today));
        return (
          <section className="happened" key={key}>
            <p>{day}</p>
            <strong>
              {of ? what : `${one.of.name}: ${what[0]?.toLowerCase()}${what.slice(1)}`}
            </strong>
            {detail && <p>{detail}</p>}
            {canChange(one) && (
              <button
                className="quiet"
                type="button"
                aria-expanded={open === key}
                aria-label={`Change: ${one.of.name}, ${what}, ${day}`}
                onClick={() => setOpen(open === key ? undefined : key)}
              >
                {open === key ? 'Leave it' : 'Change'}
              </button>
            )}
            {open === key && <PutRight one={one} today={today} isUsed={isUsed} onDo={act} />}
          </section>
        );
      })}
      <p role="status">{problem || (history ? '' : 'Looking …')}</p>
      {problem && (
        <button className="chip" type="button" onClick={look}>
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

/** Something removed has to be brought back before anything else about it is changed. */
const canChange = ({ of, kind }: Happened) => of.removed === (kind === 'removed');

/** What could be wrong about it, each put right with one answer. */
function PutRight({
  one,
  today,
  isUsed,
  onDo,
}: {
  one: Happened;
  today: string;
  isUsed: Props['isUsed'];
  onDo: (change: Doing, back: Doing) => void;
}) {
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
      const dates = (changes: { orderedOn?: string; arrivedOn?: string | null }) =>
        fix(one.id, { kind: 'dates', orderedOn, arrivedOn, ...changes });
      const longAgo = addDays(today, -LONG_AGO_DAYS);
      return (
        <div className="put-right">
          {!one.got && (
            <DayAsk
              label={service ? 'When was it booked?' : 'When was it ordered?'}
              from={longAgo}
              to={arrivedOn ?? today}
              chosen={orderedOn}
              onChoose={(day) => dates({ orderedOn: day })}
            />
          )}
          {arrived && (
            <DayAsk
              label={service ? 'When was it done?' : 'When did it arrive?'}
              from={one.got ? longAgo : orderedOn}
              to={today}
              chosen={arrivedOn}
              // Bought there and then, both are the same day.
              onChoose={(day) => dates({ arrivedOn: day, ...(one.got && { orderedOn: day }) })}
            />
          )}
          {arrived && arrivedOn && !one.got && (
            <button className="chip" type="button" onClick={() => dates({ arrivedOn: null })}>
              Not sure which day
            </button>
          )}
          {never('order')}
        </div>
      );
    }
  }
}
