import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import { useStay } from './stay.ts';

export interface Asked {
  id: string;
  /** What it is: "From", "Cost". */
  fact: string;
  /** What is known. Missing until someone has said. */
  known?: string;
  /** What tapping it does at once while nothing is known, rather than asking something. */
  offer?: string;
  /** Read out instead, where the two alone wouldn't say what tapping it does. */
  spoken?: string;
  /** `done` folds it away again, or goes on to another. */
  ask?: (done: (next?: string) => void) => ReactNode;
  /** Opens a panel for it instead. */
  onGo?: () => void;
}

/** What is known, a line each, and what could be. Tapping one asks it below, one at a time. */
export function Asks({
  all,
  first,
  carryOn,
  children,
}: {
  all: Asked[];
  /** The likeliest to be wanted, which begins open. */
  first?: string;
  /** What it is about has just moved here, so the keyboard comes too. */
  carryOn?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(first);
  const stay = useStay();
  const lines = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it first shows
  useEffect(() => {
    if (!carryOn || document.activeElement !== document.body) return;
    lines.current
      ?.querySelector<HTMLElement>('.fact[aria-expanded="true"]')
      ?.focus({ preventScroll: true });
  }, []);
  // The button just used has gone, so carry on from the one that opened it.
  function fold(next?: string) {
    lines.current?.querySelector<HTMLElement>('.fact[aria-expanded="true"]')?.focus();
    setOpen(next);
  }
  return (
    <div className="asks" ref={lines}>
      {all.map(({ id, fact, known, offer, spoken, ask, onGo }) => (
        <Fragment key={id}>
          <button
            className="fact"
            type="button"
            aria-expanded={onGo ? undefined : id === open}
            aria-label={spoken ?? `${fact} ${known ?? `(${offer?.toLowerCase() ?? 'add'})`}`}
            onClick={
              onGo ??
              (({ currentTarget }) => {
                stay(currentTarget);
                setOpen(id === open ? undefined : id);
              })
            }
          >
            <span>{fact}</span>
            {known ? (
              <strong>{known}</strong>
            ) : (
              <span className={offer && 'offer'}>{offer ?? 'Add'}</span>
            )}
          </button>
          {id === open && ask && <div className="asked">{ask(fold)}</div>}
        </Fragment>
      ))}
      {children && <div className="row">{children}</div>}
    </div>
  );
}
