import { type FormEvent, useState } from 'react';
import type { Everything, Item, Person } from '../../shared/src/api.ts';
import {
  checkNote,
  mentionsUnseen,
  NOTE_LENGTH,
  noteLine,
  noteParts,
  shortNote,
} from '../../shared/src/notes.ts';
import { linked } from '../../shared/src/pairs.ts';
import type { Routine } from '../../shared/src/routines.ts';
import { Choices } from './Choices.tsx';
import type { Step } from './Steps.tsx';
import { ignoreSecondTap } from './taps.ts';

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
  /** Nothing more to say about it. */
  onDone: () => void,
  sharing: Sharing,
): Step => ({
  id: 'note',
  fact: 'Note',
  known: note ? noteLine(note) : undefined,
  quiet: true,
  says: 'It has a Note',
  adds: 'a Note',
  ask: <NoteAsk note={note} onNote={onNote} onDone={onDone} sharing={sharing} />,
});

/** Whether to ask about sharing it with someone the Note mentions. */
export interface Sharing {
  thing: Item | Routine;
  all: Everything;
  person: Person;
  onShare: (personId: string, value: boolean) => void;
}

interface AskProps {
  note?: string | null;
  onNote: (note: string | null) => void;
  onDone: () => void;
  sharing: Sharing;
}

function NoteAsk({ note, onNote, onDone, sharing }: AskProps) {
  const { thing, all, person, onShare } = sharing;
  /** Who it mentions that can't see it, once it is saved. Asked about one at a time. */
  const [unseen, setUnseen] = useState<Person[]>([]);
  // Someone else may change it meanwhile. Theirs stands unless this Person changes something too.
  const [was] = useState(note || null);
  const [problem, setProblem] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = checkNote(new FormData(event.currentTarget).get('note'));
    if (next === undefined) return setProblem('That is too long to keep. Try a shorter one.');
    if (next === was) return onDone();
    // Kept first, so it is there whatever is said next.
    onNote(next);
    const those = mentionsUnseen({ was, note: next }, thing, all, person.id);
    if (those.length === 0) return onDone();
    ignoreSecondTap();
    setUnseen(those);
  }
  const [who, ...rest] = unseen;
  if (who) {
    const goes = linked(thing, all)
      .filter(({ id }) => id !== thing.id)
      .map(({ name }) => name);
    return (
      <Choices
        key={who.id}
        label={`Share it with ${who.name}?`}
        hint={`Your Note is saved. It mentions ${who.name}, who can’t see this. They would also see what has happened to it.${
          goes.length > 0 ? ` The same goes for ${goes.join(' and ')}.` : ''
        }`}
        options={[
          { value: 'yes', label: `Share with ${who.name}` },
          // Leaving it as it is says so too, but goes on to nobody else.
          ...(rest.length > 0 ? [{ value: 'no', label: 'Not now' }] : []),
        ]}
        onChoose={(value) => {
          if (value === 'yes') onShare(who.id, true);
          if (rest.length === 0) return onDone();
          ignoreSecondTap();
          setUnseen(rest);
        }}
      />
    );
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
