import { type ReactNode, useState } from 'react';

export interface Asked {
  id: string;
  /** What is known, or what could be said: "From Example Pets", "Cost". */
  label: string;
  /** Read out instead, where the label alone wouldn't say what tapping it does. */
  spoken?: string;
  /** `done` folds it away again. */
  ask: (done: () => void) => ReactNode;
}

/** Several things that could be said, one line in all until one is tapped. Only one is open at a time. */
export function Asks({ all, children }: { all: Asked[]; children?: ReactNode }) {
  const [open, setOpen] = useState<string>();
  const now = all.find(({ id }) => id === open);
  return (
    <div className="asks">
      <div className="row">
        {all.map(({ id, label, spoken }) => (
          <button
            key={id}
            className="chip"
            type="button"
            aria-expanded={id === open}
            aria-label={spoken}
            onClick={() => setOpen(id === open ? undefined : id)}
          >
            {label}
          </button>
        ))}
        {children}
      </div>
      {now && <div key={now.id}>{now.ask(() => setOpen(undefined))}</div>}
    </div>
  );
}
