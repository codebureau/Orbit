import { type FormEvent, useState } from 'react';
import { checkNote, NOTE_LENGTH, noteLine, noteParts, shortNote } from '../../shared/src/notes.ts';
import type { Step } from './Steps.tsx';

/** What someone wrote about it. A long one is cut short until tapped. */
export function Note({ name, note }: { name: string; note?: string | null }) {
  const [all, setAll] = useState(false);
  if (!note) return null;
  const { parts, more } = shortNote(note);
  return (
    <p className="note">
      {(all ? noteParts(note) : parts).map(({ text, href }, at) =>
        href ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: they never move
          <a key={at} href={href} target="_blank" rel="noreferrer">
            {text}
          </a>
        ) : (
          text
        ),
      )}
      {more && (
        <button
          type="button"
          aria-expanded={all}
          aria-label={`${all ? 'Less' : 'More'} of the note: ${name}`}
          onClick={() => setAll(!all)}
        >
          {all ? 'Less' : 'More'}
        </button>
      )}
    </p>
  );
}

/** Always there to add, and never asked for. */
export const noteStep = (
  note: string | null | undefined,
  onNote: (note: string | null) => void,
  /** Saved as it was, so there is nothing to send. */
  onSame: () => void,
): Step => ({
  id: 'note',
  fact: 'Note',
  known: note ? noteLine(note) : undefined,
  quiet: true,
  says: 'It has a Note',
  adds: 'a Note',
  ask: <NoteAsk note={note} onNote={onNote} onSame={onSame} />,
});

interface AskProps {
  note?: string | null;
  onNote: (note: string | null) => void;
  onSame: () => void;
}

function NoteAsk({ note, onNote, onSame }: AskProps) {
  // Someone else may change it meanwhile. Theirs stands unless this Person changes something too.
  const [was] = useState(note || null);
  const [problem, setProblem] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = checkNote(new FormData(event.currentTarget).get('note'));
    if (next === undefined) return setProblem('That is too long to keep. Try a shorter one.');
    if (next === was) return onSame();
    onNote(next);
  }
  return (
    <form className="add" onSubmit={submit}>
      <label className="field">
        Anything worth remembering?
        <span className="hint">
          Such as “the unscented one”, or where to buy it. It shows when it is needed.
        </span>
        <textarea name="note" rows={3} maxLength={NOTE_LENGTH} defaultValue={was ?? ''} />
      </label>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <button className="primary" type="submit">
        Save
      </button>
    </form>
  );
}
