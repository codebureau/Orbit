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

/** What someone chose to see. */
export interface Showing {
  hidden: Type[];
  /** Only what is to do with this. */
  topic?: string;
}
export const ALL: Showing = { hidden: [] };
export const isAll = ({ hidden, topic }: Showing) => hidden.length === 0 && !topic;

export interface Hiding {
  showing: Showing;
  onShow: (showing: Showing) => void;
}

/** With only one in use, there is nothing to choose between. */
const WORTH_CHOOSING = 2;

interface Props extends Hiding {
  /** How many of the hidden there are, and how many of those need someone. */
  count: number;
  needing: number;
  /** What things are to do with, most used first. */
  topics: string[];
}

/** Shows or hides each type. All of them are always here, so they also say what Orbit is for. */
export function Types({ showing, onShow, count, needing, topics }: Props) {
  const { hidden, topic } = showing;
  return (
    <fieldset className="types">
      <legend className="unseen">Show</legend>
      <div className="every-type">
        <button
          className="type"
          type="button"
          aria-pressed={isAll(showing)}
          onClick={() => onShow(ALL)}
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
              onClick={() =>
                onShow({
                  ...showing,
                  hidden: off ? hidden.filter((one) => one !== type) : [...hidden, type],
                })
              }
            >
              <Glyph of={type} />
              {TYPE_NAMES[type]}
            </button>
          );
        })}
      </div>
      {(topics.length >= WORTH_CHOOSING || topic) && (
        <fieldset className="topics">
          <legend className="unseen">Only what is to do with</legend>
          {topics.map((name) => (
            <button
              key={name}
              className="chip"
              type="button"
              aria-pressed={name === topic}
              onClick={() => onShow({ hidden, topic: name === topic ? undefined : name })}
            >
              {name}
            </button>
          ))}
        </fieldset>
      )}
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
