import { useCallback, useEffect, useState } from 'react';
import { dayName } from '../../shared/src/dates.ts';
import { type History, historyWords } from '../../shared/src/history.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { type Asking, explain, getHistory } from './api.ts';
import { Sheet } from './Sheet.tsx';

const PAGE = 30;

interface Props {
  asking: Asking;
  /** Everything in the Household if missing. */
  of?: { id: string; name: string };
  today: string;
  /** Anything that changes when what is recorded may have, so this is looked up again. */
  version: unknown;
  onClose: () => void;
}

/** What has been recorded, newest first. The phone doesn't keep it, so it needs a connection. */
export function HistorySheet({ asking, of, today, version, onClose }: Props) {
  const [history, setHistory] = useState<History>();
  const [most, setMost] = useState(PAGE);
  const [problem, setProblem] = useState('');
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

  return (
    <Sheet title={of ? `${of.name} so far` : 'What has happened'} onClose={onClose}>
      {history?.happened.length === 0 && <p>Nothing yet.</p>}
      {history?.happened.map((one) => {
        const { what, detail } = historyWords(one, today);
        return (
          <section className="happened" key={`${one.kind} ${one.id}`}>
            <p>{sentence(dayName(one.day, today))}</p>
            <strong>
              {of ? what : `${one.of.name}: ${what[0]?.toLowerCase()}${what.slice(1)}`}
            </strong>
            {detail && <p>{detail}</p>}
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
