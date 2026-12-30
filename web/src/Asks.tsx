import { Fragment, type ReactNode, useRef, useState } from 'react';

export interface Asked {
  id: string;
  /** What it is: "From", "Cost". */
  fact: string;
  /** What is known. Missing until someone has said. */
  known?: string;
  /** Read out instead, where the two alone wouldn't say what tapping it does. */
  spoken?: string;
  /** `done` folds it away again. */
  ask: (done: () => void) => ReactNode;
}

/** What is known, a line each, and what could be. Tapping one asks it below, one at a time. */
export function Asks({ all, children }: { all: Asked[]; children?: ReactNode }) {
  const [open, setOpen] = useState<string>();
  const lines = useRef<HTMLDivElement>(null);
  // The button just used has gone, so carry on from the one that opened it.
  function fold() {
    lines.current?.querySelector<HTMLElement>('.fact[aria-expanded="true"]')?.focus();
    setOpen(undefined);
  }
  return (
    <div className="asks" ref={lines}>
      {all.map(({ id, fact, known, spoken, ask }) => (
        <Fragment key={id}>
          <button
            className="fact"
            type="button"
            aria-expanded={id === open}
            aria-label={spoken ?? `${fact} ${known ?? '(add)'}`}
            onClick={() => setOpen(id === open ? undefined : id)}
          >
            <span>{fact}</span>
            {known ? <strong>{known}</strong> : <span>Add</span>}
          </button>
          {id === open && <div className="asked">{ask(fold)}</div>}
        </Fragment>
      ))}
      {children && <div className="row">{children}</div>}
    </div>
  );
}
