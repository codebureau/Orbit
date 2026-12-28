import type { FormEvent } from 'react';
import { Sheet } from './Sheet.tsx';

interface Props {
  onName: (name: string) => void;
  onClose: () => void;
}

/** Something new that isn't Running low. What kind of thing it is gets asked next. */
export function AddSheet({ onName, onClose }: Props) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    if (name) onName(name);
  }

  return (
    <Sheet title="Add something" onClose={onClose}>
      <form className="add" onSubmit={submit}>
        <label className="field">
          Something to keep track of
          <span className="hint">You buy it, it needs doing, or it’s done on set days.</span>
          <input
            name="name"
            required
            maxLength={60}
            autoComplete="off"
            // biome-ignore lint/a11y/noAutofocus: the only thing here to do
            autoFocus
          />
        </label>
        <button className="primary" type="submit">
          Add
        </button>
      </form>
    </Sheet>
  );
}
