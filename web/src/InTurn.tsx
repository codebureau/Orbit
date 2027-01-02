import { Fragment, type ReactNode, useEffect, useRef } from 'react';

interface Props {
  /** What is asked now, if anything. */
  question?: string;
  /** What comes after it. */
  next?: string;
  /** What it is about. */
  name: string;
  /** Whether it is here because of what was only just tapped, somewhere that has gone. */
  justNow: boolean;
  onSkip: () => void;
  children?: ReactNode;
}

/** So it is plain that there is more, and what. */
const NEXT: Record<string, string> = {
  usual: 'whether it was your usual',
  code: 'its barcode',
  much: 'how much it was',
  again: 'whether to buy it from now on',
  name: 'which one is your usual',
  from: 'where it is from',
  cost: 'what it cost',
  lead: 'how long it usually takes',
};

/** Asks one thing at a time, each of which can be skipped. */
export function InTurn({ question, next, name, justNow, onSkip, children }: Props) {
  // The button just used has gone, so carry on from the next question. Only in the card it was in, or the
  // one it made: several can change at once.
  const place = useRef<HTMLDivElement>(null);
  const was = useRef(justNow ? undefined : question);
  // What was used can go before the next question comes, and by then nothing has the focus.
  const inside = useRef(justNow);
  const here = inside.current;
  useEffect(() => {
    if (here && was.current !== question && document.activeElement === document.body) {
      place.current?.focus({ preventScroll: true });
    }
    was.current = question;
  }, [question, here]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only notices where the focus is
    <div
      ref={place}
      tabIndex={-1}
      className="next"
      onFocus={() => {
        inside.current = true;
      }}
      onBlur={({ relatedTarget }) => {
        if (relatedTarget) inside.current = place.current?.contains(relatedTarget) ?? false;
      }}
    >
      {question && (
        <Fragment key={question}>
          {children}
          <button className="quiet" type="button" aria-label={`Skip: ${name}`} onClick={onSkip}>
            Skip
          </button>
          {next && <p>Next: {NEXT[next]}</p>}
        </Fragment>
      )}
    </div>
  );
}
