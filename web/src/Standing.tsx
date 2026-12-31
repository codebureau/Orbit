import { createContext, type ReactNode, useContext, useState } from 'react';
import { Glyph } from './Glyph.tsx';

/** How the cards of one Standing are shown. Missing anywhere but on Cards, where every card is whole. */
interface Folding {
  /** Each is a line until it is tapped. */
  lines: boolean;
  compact: boolean;
  /** The ids of those asking something. */
  asking: ReadonlySet<string>;
  /** Those someone has turned, and which way. */
  whole: Readonly<Record<string, boolean>>;
  onFold: (id: string, whole: boolean) => void;
}
const Folds = createContext<Folding | undefined>(undefined);

/**
 * Whether a card is a line, and what turns it into one or back. Neither where it must be whole. One `justNow`
 * dealt with starts whole, so it doesn't fold under someone's finger.
 */
export function useFold(
  id: string,
  must: boolean,
  justNow: boolean,
): { folded: boolean; onFold?: () => void } {
  const folds = useContext(Folds);
  if (!folds?.lines) return { folded: false };
  // What asks something has to be noticed, unless someone would rather see more at once.
  if (must || (folds.asking.has(id) && !folds.compact)) return { folded: false };
  const whole = folds.whole[id] ?? justNow;
  return { folded: !whole, onFold: () => folds.onFold(id, !whole) };
}

const questions = (count: number) => (count === 1 ? '1 question' : `${count} questions`);

interface Props<T> {
  /** Missing for what needs this Person, which is never closed. */
  title?: string;
  things: T[];
  asks: (thing: T) => boolean;
  /** Those shown even while it is closed. None, if missing. */
  stays?: (thing: T) => boolean;
  compact: boolean;
  closed?: boolean;
  onClose?: () => void;
  /** Those given, which are only some of them while it is closed. */
  children: (some: T[]) => ReactNode;
}

/** Everything of one Standing. Closed, it is a heading that says how many there are, and how many ask something. */
export function Standing<T extends { id: string }>({
  title,
  things,
  asks,
  stays = () => false,
  compact,
  closed = false,
  onClose,
  children,
}: Props<T>) {
  /** Here, so moving to another Standing makes it a line again. */
  const [whole, setWhole] = useState<Record<string, boolean>>({});
  const asking = things.filter(asks);
  return (
    <>
      {title && things.length > 0 && (
        <h2>
          <button className="closes" type="button" aria-expanded={!closed} onClick={onClose}>
            {title}
            {closed && ` · ${things.length}`}
            {closed && asking.length > 0 && ` · ${questions(asking.length)}`}
            <Glyph of="open" />
          </button>
        </h2>
      )}
      <Folds
        value={{
          lines: compact || title !== undefined,
          compact,
          asking: new Set(asking.map(({ id }) => id)),
          whole,
          onFold: (id, next) => setWhole({ ...whole, [id]: next }),
        }}
      >
        <div className={title ? 'standing' : undefined}>
          {children(closed ? things.filter(stays) : things)}
        </div>
      </Folds>
    </>
  );
}
