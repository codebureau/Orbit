import { type FormEvent, useState } from 'react';
import { cleanNote, NOTE_LENGTH, noteLine, noteParts, shortNote } from '../../shared/src/notes.ts';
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
): Step => ({
  id: 'note',
  fact: 'Note',
  known: note ? noteLine(note) : 'Add',
  ask: <NoteAsk note={note} onNote={onNote} />,
});

function NoteAsk({
  note,
  onNote,
}: {
  note?: string | null;
  onNote: (note: string | null) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onNote(cleanNote(String(new FormData(event.currentTarget).get('note') ?? '')) || null);
  }
  return (
    <form className="add" onSubmit={submit}>
      <label className="field">
        Anything worth remembering?
        <span className="hint">
          Such as “the unscented one”, or where to buy it. It shows when it is needed.
        </span>
        <textarea name="note" rows={3} maxLength={NOTE_LENGTH} defaultValue={note ?? ''} />
      </label>
      <button className="primary" type="submit">
        Save
      </button>
    </form>
  );
}
