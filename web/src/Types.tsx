import { useLayoutEffect, useRef } from 'react';
import { TYPE_NAMES, TYPES, type Type } from '../../shared/src/types.ts';
import { Glyph } from './Glyph.tsx';

/** What a thing is, and who has taken it on, in the same few words and symbols everywhere. */
export function Cue({
  type,
  name,
  whose,
  marked = false,
}: {
  type: Type;
  /** From `typeName`. */
  name: string;
  whose?: string;
  /** Its symbol is already beside it. */
  marked?: boolean;
}) {
  return (
    <span className="cue">
      {!marked && <Glyph of={type} />}
      <span className="cue-name">{name}</span>
      {whose && <span className="whose">{whose}</span>}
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

const NONE: Showing = { hidden: [...TYPES] };

const partsOf = (buttons: HTMLElement | null) => {
  const sheet = buttons?.closest<HTMLElement>('.sheet');
  return {
    scroller: sheet ?? document.scrollingElement,
    below: sheet?.querySelector<HTMLElement>('.things') ?? buttons?.closest<HTMLElement>('.cards'),
  };
};

/**
 * What is below may now be shorter, which would pull these buttons away from the thumb on them. It gets
 * just enough room to stay scrolled where it was.
 */
function holdStill(buttons: HTMLElement | null, top: number) {
  const { scroller, below } = partsOf(buttons);
  if (!scroller || !below) return;
  below.style.minHeight = '';
  const enough = top + scroller.clientHeight;
  if (top > 0 && scroller.scrollHeight < enough + 1) {
    // More than enough, then less what isn't needed: what is too short to scroll doesn't say by how much.
    const most = below.offsetHeight + enough;
    below.style.minHeight = `${most}px`;
    below.style.minHeight = `${most - (scroller.scrollHeight - enough)}px`;
  }
  scroller.scrollTop = top;
}

interface Props extends Hiding {
  /** How many of the hidden there are, and how many of those need someone. */
  count: number;
  needing: number;
  /** What things are to do with. */
  topics: string[];
}

/** Shows or hides each type. All of them are always here, so they also say what Orbit is for. */
export function Types({ showing, onShow, count, needing, topics }: Props) {
  const { hidden, topic } = showing;
  const buttons = useRef<HTMLFieldSetElement>(null);
  /** How far down it was when one was tapped. */
  const scrolled = useRef<number>(undefined);
  const show = (next: Showing) => {
    scrolled.current = partsOf(buttons.current).scroller?.scrollTop;
    onShow(next);
  };
  useLayoutEffect(() => {
    if (scrolled.current !== undefined) holdStill(buttons.current, scrolled.current);
    scrolled.current = undefined;
  });
  // Always in the same places, however many are to do with each.
  const inOrder = [...topics].sort((a, b) => a.localeCompare(b));
  return (
    <fieldset className="types" ref={buttons}>
      <legend className="unseen">Show</legend>
      <div className="every-type">
        <button
          className="type"
          type="button"
          aria-pressed={isAll(showing)}
          // With all of them off, one more tap shows just one.
          onClick={() => show(isAll(showing) ? NONE : ALL)}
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
                show({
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
      {topics.length > 0 && (
        <fieldset className="topics">
          <legend className="unseen">Only what is to do with</legend>
          {inOrder.map((name) => (
            <button
              key={name}
              className="chip"
              type="button"
              aria-pressed={name === topic}
              onClick={() =>
                show({
                  // Picked while all are off, it is what they want to see.
                  hidden: hidden.length === TYPES.length ? [] : hidden,
                  topic: name === topic ? undefined : name,
                })
              }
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
