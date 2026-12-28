import type { FormEvent } from 'react';
import type { Item } from '../../shared/src/api.ts';
import type { Clock } from '../../shared/src/dates.ts';
import { type Routine, routineStanding } from '../../shared/src/routines.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { standing } from '../../shared/src/supply.ts';
import { Sheet } from './Sheet.tsx';

interface Props {
  items: Item[];
  routines: Routine[];
  clock: Clock;
  onPick: (item: Item) => void;
  onPickRoutine: (routine: Routine) => void;
  onName: (name: string) => void;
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
  onName,
  onHistory,
  onClose,
}: Props) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    if (name) onName(name);
  }

  return (
    <Sheet title="Everything" onClose={onClose}>
      {items.map((item) => (
        <button key={item.id} className="fact" type="button" onClick={() => onPick(item)}>
          <strong>{item.name}</strong>
          <span>{sentence(standing(item, clock.today))}</span>
        </button>
      ))}
      {routines.map((routine) => (
        <button
          key={routine.id}
          className="fact"
          type="button"
          onClick={() => onPickRoutine(routine)}
        >
          <strong>{routine.name}</strong>
          <span>{sentence(routineStanding(routine, clock))}</span>
        </button>
      ))}
      <form className="add" onSubmit={submit}>
        <label className="field">
          Something to keep track of
          <input name="name" required maxLength={60} autoComplete="off" />
        </label>
        <button className="primary" type="submit">
          Add
        </button>
      </form>
      <button className="quiet" type="button" onClick={onHistory}>
        What has happened
      </button>
    </Sheet>
  );
}
