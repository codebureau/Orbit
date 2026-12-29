import type { FormEvent } from 'react';
import { Sheet } from './Sheet.tsx';
import { Way } from './Way.tsx';

interface Props {
  onName: (name: string) => void;
  onScan: () => void;
  onEmail: () => void;
  onClose: () => void;
}

/** Something new that isn't Running low. What kind of thing it is gets asked next. */
export function AddSheet({ onName, onScan, onEmail, onClose }: Props) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    if (name) onName(name);
  }

  return (
    <Sheet title="Add something" onClose={onClose}>
      {/* Above, because the phone's keyboard may cover what is below. */}
      <Way onGo={onScan}>Scan a barcode</Way>
      <Way onGo={onEmail}>From an order email</Way>
      <form className="add" onSubmit={submit}>
        <label className="field">
          Something to keep track of
          <span className="hint">
            You buy it, it needs doing, once or often, or it’s done on set days. If it is both, such
            as tablets to buy and to give, start with either.
          </span>
          <input name="name" required maxLength={60} autoComplete="off" data-first />
        </label>
        <button className="primary" type="submit">
          Add
        </button>
      </form>
    </Sheet>
  );
}
