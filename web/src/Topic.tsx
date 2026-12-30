import { useState } from 'react';
import type { Everything, Item } from '../../shared/src/api.ts';
import { sameName } from '../../shared/src/names.ts';
import type { Routine } from '../../shared/src/routines.ts';
import {
  checkTopic,
  likelyTopic,
  NO_TOPIC,
  TOPIC_LENGTH,
  topicChoices,
  topicOf,
  topicsIn,
} from '../../shared/src/topics.ts';
import { Choices } from './Choices.tsx';
import { WordAsk } from './counting.tsx';
import type { Step } from './Steps.tsx';

interface Props {
  thing: Item | Routine;
  all: Everything;
  onTopic: (topic: string) => void;
  /** Only there to add, because what it asks is already enough. */
  quiet?: boolean;
}

/** Asked last, as nothing depends on it. */
export function topicStep(props: Props): Step {
  const topic = topicOf(props.thing, props.all);
  return {
    id: 'topic',
    fact: 'It is to do with',
    about: 'What it is to do with',
    known: topic === undefined ? undefined : topic || 'nothing in particular',
    quiet: props.quiet,
    ...(topic === '' && { says: '' }),
    ask: <TopicAsk {...props} />,
  };
}

const OTHER = 'other';

function TopicAsk({ thing, all, onTopic }: Props) {
  const [other, setOther] = useState(false);
  const chosen = topicOf(thing, all);
  if (other) {
    return (
      <WordAsk
        label="What is it to do with?"
        hint="Something other things could be to do with too, such as “Caravan”."
        most={TOPIC_LENGTH}
        onChoose={(value) => {
          const topic = checkTopic(value);
          // However it was typed, it is the one they have.
          if (topic) onTopic(topicsIn(all).find((one) => sameName(one, topic)) ?? topic);
        }}
      />
    );
  }
  const likely = chosen === undefined && likelyTopic(thing, all);
  return (
    <Choices
      label="What is it to do with?"
      hint={likely ? `Looks like ${likely}. Then you can see just those together.` : undefined}
      options={[
        ...topicChoices(thing, all).map((name) => ({ value: `=${name}`, label: name })),
        { value: '=', label: 'Nothing in particular' },
        { value: OTHER, label: 'Something else' },
      ]}
      chosen={chosen === undefined ? null : `=${chosen}`}
      onChoose={(value) => (value === OTHER ? setOther(true) : onTopic(value.slice(1) || NO_TOPIC))}
    />
  );
}
