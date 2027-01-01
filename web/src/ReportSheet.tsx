import type { FormEvent } from 'react';
import type { Item } from '../../shared/src/api.ts';
import { toldApart } from '../../shared/src/pairs.ts';
import { Emoji } from './Emoji.tsx';
import { useMayChange } from './mayChange.ts';
import { Sheet } from './Sheet.tsx';
import { Way } from './Way.tsx';

interface ReportProps {
  items: Item[];
  onPick: (item: Item) => void;
  onName: (name: string) => void;
  onScan: () => void;
  onClose: () => void;
}

export function ReportSheet({ items, onPick, onName, onScan, onClose }: ReportProps) {
  const mayChange = useMayChange();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    if (name) onName(name);
  }

  return (
    <Sheet title="What’s running low?" onClose={onClose}>
      {items.length > 0 && (
        <div className="row">
          {items.map((item) => (
            <button key={item.id} className="chip" type="button" onClick={() => onPick(item)}>
              <Emoji of={item.emoji} />
              {toldApart(item)}
            </button>
          ))}
        </div>
      )}
      {mayChange ? (
        <form className="add" onSubmit={submit}>
          <label className="field">
            {items.length > 0 ? 'Something else' : 'What is it?'}
            <input name="name" required maxLength={60} autoComplete="off" />
          </label>
          <button className="primary" type="submit">
            Add
          </button>
        </form>
      ) : (
        <p>Not here? Someone who can change things has to add it first.</p>
      )}
      <Way onGo={onScan}>Scan a barcode</Way>
    </Sheet>
  );
}
