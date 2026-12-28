import { useEffect, useRef } from 'react';
import type { Item } from '../../shared/src/api.ts';
import type { Clock } from '../../shared/src/dates.ts';
import { type Routine, routineStanding } from '../../shared/src/routines.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { standing } from '../../shared/src/supply.ts';
import { type Compactness, CompactSwitch } from './Compact.tsx';
import { Sheet } from './Sheet.tsx';

interface Props extends Compactness {
  items: Item[];
  routines: Routine[];
  clock: Clock;
  /** The one last opened from here. */
  at?: string;
  onPick: (item: Item) => void;
  onPickRoutine: (routine: Routine) => void;
  onHistory: () => void;
  onClose: () => void;
}

/** Everything Orbit keeps track of, including what needs nothing now. */
export function ItemsSheet({
  items,
  routines,
  clock,
  onPick,
  onPickRoutine,
  at,
  compact,
  onCompact,
  onHistory,
  onClose,
}: Props) {
  // Back from one of them, carry on from there.
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (at) list.current?.querySelector<HTMLElement>(`[data-id="${at}"]`)?.focus();
  }, [at]);

  return (
    <Sheet
      title="Everything"
      aside={<CompactSwitch compact={compact} onCompact={onCompact} />}
      onClose={onClose}
    >
      <div className={compact ? 'things compact' : 'things'} ref={list}>
        {items.map((item) => (
          <button
            key={item.id}
            data-id={item.id}
            className="fact"
            type="button"
            onClick={() => onPick(item)}
          >
            <strong>{item.name}</strong>
            <span>{sentence(standing(item, clock.today))}</span>
          </button>
        ))}
        {routines.map((routine) => (
          <button
            key={routine.id}
            data-id={routine.id}
            className="fact"
            type="button"
            onClick={() => onPickRoutine(routine)}
          >
            <strong>{routine.name}</strong>
            <span>{sentence(routineStanding(routine, clock))}</span>
          </button>
        ))}
      </div>
      <button className="quiet" type="button" onClick={onHistory}>
        What has happened
      </button>
    </Sheet>
  );
}
