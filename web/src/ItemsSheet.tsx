import { Fragment, useEffect, useRef } from 'react';
import type { Item } from '../../shared/src/api.ts';
import type { Clock } from '../../shared/src/dates.ts';
import { onlyFor } from '../../shared/src/pairs.ts';
import { type Routine, routineStanding } from '../../shared/src/routines.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { standing } from '../../shared/src/supply.ts';
import { typeOf } from '../../shared/src/types.ts';
import { type Compactness, CompactSwitch } from './Compact.tsx';
import { Sheet } from './Sheet.tsx';
import { Cue, type Hiding, Types } from './Types.tsx';
import { Way } from './Way.tsx';

interface Props extends Compactness, Hiding {
  items: Item[];
  routines: Routine[];
  clock: Clock;
  /** How many of the hidden there are, and how many of those need someone. */
  unseen: { count: number; needing: number };
  /** The one last opened from here. */
  at?: string;
  onPick: (item: Item) => void;
  onPickRoutine: (routine: Routine) => void;
  onHistory: () => void;
  onClose: () => void;
}

/** What Orbit keeps track of, including what needs nothing now. What a Routine uses is under it. */
export function ItemsSheet({
  items,
  routines,
  clock,
  onPick,
  onPickRoutine,
  hidden,
  onHide,
  unseen,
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

  const seen = hidden.includes('repeats') ? [] : routines;
  const bought = items.filter((item) => !hidden.includes(typeOf(item)));
  const pairs = seen.map((routine) => ({ routine, uses: onlyFor(routine, bought, routines) }));
  const paired = new Set(pairs.flatMap(({ uses }) => uses.map(({ id }) => id)));

  const row = (item: Item, under = false) => (
    <button
      key={item.id}
      data-id={item.id}
      className={under ? 'fact under' : 'fact'}
      type="button"
      onClick={() => onPick(item)}
    >
      <strong>{item.name}</strong>
      <Cue type={typeOf(item)} />
      <span className="stands">{sentence(standing(item, clock.today))}</span>
    </button>
  );

  return (
    <Sheet
      title="Everything"
      aside={<CompactSwitch compact={compact} onCompact={onCompact} />}
      onClose={onClose}
    >
      <Types hidden={hidden} onHide={onHide} {...unseen} />
      <div className={compact ? 'things compact' : 'things'} ref={list}>
        {bought.filter(({ id }) => !paired.has(id)).map((item) => row(item))}
        {pairs.map(({ routine, uses }) => (
          <Fragment key={routine.id}>
            <button
              data-id={routine.id}
              className="fact"
              type="button"
              onClick={() => onPickRoutine(routine)}
            >
              <strong>{routine.name}</strong>
              <Cue type="repeats" />
              <span className="stands">{sentence(routineStanding(routine, clock))}</span>
            </button>
            {uses.map((item) => row(item, true))}
          </Fragment>
        ))}
      </div>
      <Way onGo={onHistory}>What has happened</Way>
    </Sheet>
  );
}
