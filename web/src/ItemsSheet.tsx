import type { FormEvent } from 'react';
import type { Item } from '../../shared/src/api.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { standing } from '../../shared/src/supply.ts';
import { Sheet } from './Sheet.tsx';

interface Props {
  items: Item[];
  today: string;
  onPick: (item: Item) => void;
  onName: (name: string) => void;
  onClose: () => void;
}

/** Everything Orbit keeps track of, including what needs nothing now. */
export function ItemsSheet({ items, today, onPick, onName, onClose }: Props) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    if (name) onName(name);
  }

  return (
    <Sheet title="All Items" onClose={onClose}>
      {items.map((item) => (
        <button key={item.id} className="fact" type="button" onClick={() => onPick(item)}>
          <strong>{item.name}</strong>
          <span>{sentence(standing(item, today))}</span>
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
    </Sheet>
  );
}
