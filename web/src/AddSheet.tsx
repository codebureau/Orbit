import { type FormEvent, useState } from 'react';
import { Sheet } from './Sheet.tsx';
import { Way } from './Way.tsx';
import { SeesNew } from './WhoDoes.tsx';

interface Props {
  /** Who else would see it, if there is anyone. */
  shared: string | false;
  onName: (name: string, justMe: boolean) => void;
  onScan: (justMe: boolean) => void;
  onEmail: () => void;
  onClose: () => void;
}

/** Something new that isn't Running low. What kind of thing it is gets asked next. */
export function AddSheet({ shared, onName, onScan, onEmail, onClose }: Props) {
  const [justMe, setJustMe] = useState(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    if (name) onName(name, justMe);
  }

  return (
    <Sheet title="Add something" onClose={onClose}>
      {/* Above, because the phone's keyboard may cover what is below. */}
      <Way onGo={() => onScan(justMe)}>Scan a barcode</Way>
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
        {shared && <SeesNew others={shared} justMe={justMe} onJustMe={setJustMe} />}
        <button className="primary" type="submit">
          Add
        </button>
      </form>
    </Sheet>
  );
}
