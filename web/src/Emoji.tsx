import { useState } from 'react';
import type { Item } from '../../shared/src/api.ts';
import { checkEmoji, emojiFor, typedEmoji } from '../../shared/src/emoji.ts';
import type { Routine } from '../../shared/src/routines.ts';
import { Choices } from './Choices.tsx';
import { WordAsk } from './counting.tsx';
import type { Step } from './Steps.tsx';

/** Before a name. It isn't read out, as the name already says what it is. */
export const Emoji = ({ of }: { of?: string | null }) =>
  of ? <span aria-hidden="true">{`${of}\u00a0`}</span> : null;

interface Props {
  thing: Item | Routine;
  /** `name` if it was typed in the name, and is to be taken out. Answers with what is wrong, if anything. */
  onEmoji: (emoji: string | null, name?: string) => string | undefined;
}

/** Always there to add, and never asked for. */
export const emojiStep = (props: Props): Step => ({
  id: 'emoji',
  fact: 'Emoji',
  known: props.thing.emoji ?? undefined,
  quiet: true,
  says: '',
  adds: 'an emoji',
  ask: <EmojiAsk {...props} />,
});

const [OTHER, NONE] = ['other', 'none'];

function EmojiAsk({ thing, onEmoji }: Props) {
  const { name, emoji } = thing;
  const [typing, setTyping] = useState(false);
  const [problem, setProblem] = useState<string>();
  const say = (value: string | null, rest?: string) => setProblem(onEmoji(value, rest));
  const wrong = (
    <p className="problem" role="alert">
      {problem}
    </p>
  );

  const typed = emoji ? undefined : typedEmoji(name);
  if (typed) {
    return (
      <>
        <Choices
          label={`Keep ${typed.emoji} apart from the name?`}
          hint={`It still shows in front, and the name is just “${typed.name}”.`}
          options={[{ value: 'yes', label: 'Keep it apart' }]}
          onChoose={() => say(typed.emoji, typed.name)}
        />
        {wrong}
      </>
    );
  }

  const likely = emojiFor(name);
  const offered = emoji && !likely.includes(emoji) ? [emoji, ...likely] : likely;
  if (typing || offered.length === 0) {
    return (
      <>
        <WordAsk
          label="Which emoji?"
          hint="Choose one from your keyboard."
          most={40}
          onChoose={(value) => {
            const one = checkEmoji(value);
            if (one) say(one);
            else setProblem('That needs to be just one emoji.');
          }}
        />
        {wrong}
      </>
    );
  }
  return (
    <Choices
      label="Which emoji?"
      hint="It shows before the name, to help you pick it out."
      options={[
        ...offered.map((one) => ({ value: one, label: one })),
        { value: OTHER, label: 'Another' },
        ...(emoji ? [{ value: NONE, label: 'None' }] : []),
      ]}
      chosen={emoji ?? null}
      onChoose={(value) => (value === OTHER ? setTyping(true) : say(value === NONE ? null : value))}
    />
  );
}
