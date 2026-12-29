import { TYPE_NAMES, TYPES, type Type } from '../../shared/src/types.ts';
import { Glyph } from './Glyph.tsx';

/** What a thing is, in the same few words and symbols everywhere. */
export function Cue({ type }: { type: Type }) {
  return (
    <span className="cue">
      <Glyph of={type} />
      <span className="cue-name">{TYPE_NAMES[type]}</span>
    </span>
  );
}

export interface Hiding {
  hidden: Type[];
  onHide: (hidden: Type[]) => void;
}

interface Props extends Hiding {
  /** How many of the hidden there are, and how many of those need someone. */
  count: number;
  needing: number;
}

/** Shows or hides each type. All of them are always here, so they also say what Orbit is for. */
export function Types({ hidden, onHide, count, needing }: Props) {
  return (
    <fieldset className="types">
      <legend className="unseen">Show</legend>
      <div className="every-type">
        <button
          className="type"
          type="button"
          aria-pressed={hidden.length === 0}
          onClick={() => onHide([])}
        >
          All
        </button>
        {TYPES.map((type) => {
          const off = hidden.includes(type);
          return (
            <button
              key={type}
              className="type"
              type="button"
              aria-pressed={!off}
              onClick={() => onHide(off ? hidden.filter((one) => one !== type) : [...hidden, type])}
            >
              <Glyph of={type} />
              {TYPE_NAMES[type]}
            </button>
          );
        })}
      </div>
      <p className="types-hidden" role="status">
        {count > 0 && `${count} hidden${whom(needing, count)}.`}
      </p>
    </fieldset>
  );
}

/** Hiding something must never hide that it needs someone. */
function whom(needing: number, count: number): string {
  if (needing === 0) return '';
  if (count === 1) return ', and it needs you';
  return `, and ${needing} of them ${needing === 1 ? 'needs' : 'need'} you`;
}
