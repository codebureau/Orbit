import { dayName } from '../../shared/src/dates.ts';
import type { Occurrence, Once, Routine } from '../../shared/src/routines.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { DayAsk } from './DayAsk.tsx';

interface Props {
  routine: Routine;
  occurrence: Occurrence;
  today: string;
  onOnce: (once: Once) => void;
}

/** What is different about one occurrence, such as after a public holiday. The rest carry on. */
export function OnceAsk({ routine, occurrence, today, onOnce }: Props) {
  const on = occurrence.was ?? occurrence.on;
  const known = routine.once?.find((one) => one.on === on);
  const now: Once = { on, to: occurrence.on, parts: known?.parts ?? null };
  const parts = routine.parts.filter(({ until }) => !until);
  const { joined } = occurrence;
  const due = occurrence.parts.map(({ id }) => id);

  function swap(id: string) {
    const next = due.includes(id) ? due.filter((other) => other !== id) : [...due, id];
    if (next.length > 0) onOnce({ ...now, parts: next });
  }

  return (
    <>
      {joined && (
        <button
          className="chip"
          type="button"
          onClick={() => onOnce({ on: joined, to: joined, parts: null })}
        >
          Put {dayName(joined, today)} back
        </button>
      )}
      {parts.length > 1 && !joined && (
        <fieldset className="choices">
          <legend>What is due, just this time?</legend>
          <div className="row">
            {parts.map(({ id, name }) => (
              <button
                key={id}
                className="chip"
                type="button"
                aria-pressed={due.includes(id)}
                onClick={() => swap(id)}
              >
                {sentence(name ?? routine.name)}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <DayAsk
        label="Another day, just this time?"
        from={today}
        chosen={occurrence.on}
        onChoose={(to) => onOnce({ ...now, to })}
      />
      {known && (known.to !== on || known.parts) && (
        <button className="quiet" type="button" onClick={() => onOnce({ on, to: on, parts: null })}>
          Back to usual
        </button>
      )}
    </>
  );
}
