import type { Everything, Item, Person } from '../../shared/src/api.ts';
import { assignedTo } from '../../shared/src/assigned.ts';
import type { Routine } from '../../shared/src/routines.ts';
import type { Asked } from './Asks.tsx';
import { Choices } from './Choices.tsx';
import type { Group } from './Steps.tsx';

interface Props {
  thing: Item | Routine;
  all: Everything;
  /** Who is signed in here. */
  person: Person;
  onAssign: (personId: string | null) => void;
}

/** In a Household of one there is nothing to say. */
const isShared = ({ people = [] }: Everything) => people.length > 1;

/** Whose it is, as it shows beside what it is. */
export function whoseOf(thing: Item | Routine, all: Everything, person: Person) {
  const one = isShared(all) ? assignedTo(thing, all) : undefined;
  return one && (one.id === person.id ? 'You' : one.name);
}

function WhoAsk({ thing, all, person, onAssign }: Props) {
  const others = (all.people ?? []).filter(({ id }) => id !== person.id);
  return (
    <Choices
      label="Who does it?"
      hint={
        'parts' in thing
          ? 'Only they are reminded.'
          : 'Only they are reminded, until its last day to act.'
      }
      options={[
        { value: null, label: 'Anyone' },
        { value: person.id, label: 'You' },
        ...others.map(({ id, name }) => ({ value: id, label: name })),
      ]}
      chosen={assignedTo(thing, all)?.id ?? null}
      onChoose={onAssign}
    />
  );
}

/** A line of its card. */
export function whoLine(props: Props): Asked | undefined {
  if (!isShared(props.all)) return undefined;
  const known = whoseOf(props.thing, props.all, props.person);
  return {
    id: 'assigned',
    fact: 'Who does it',
    known,
    ask: (done) => (
      <WhoAsk
        {...props}
        onAssign={(id) => {
          done();
          props.onAssign(id);
        }}
      />
    ),
  };
}

/** In its panel. Never asked for, as most things are for anyone to do. */
export function whoGroup(props: Props, onOthersToo?: (value: 'no' | null) => void): Group[] {
  const { thing, all, person } = props;
  if (!isShared(all)) return [];
  const whose = whoseOf(thing, all, person);
  const you = whose === 'You';
  const only = 'othersToo' in thing && thing.othersToo === 'no';
  const onlyThem = you ? 'only you' : `only ${whose}`;
  return [
    {
      title: 'Who does it',
      steps: [
        {
          id: 'assigned',
          fact: 'Done by',
          about: 'Who does it',
          known: you ? 'you' : whose,
          quiet: true,
          ask: <WhoAsk {...props} />,
        },
        ...(whose && onOthersToo
          ? [
              {
                id: 'othersToo',
                fact: 'Told on its last day',
                known: only ? onlyThem : 'everyone',
                says: only
                  ? `O${onlyThem.slice(1)} ${you ? 'are' : 'is'} told on its last day`
                  : 'Everyone is told on its last day',
                ask: (
                  <Choices
                    label="Who is told if its last day to act comes?"
                    options={[
                      { value: null, label: 'Everyone' },
                      { value: 'no' as const, label: you ? 'Only you' : `Only ${whose}` },
                    ]}
                    chosen={only ? 'no' : null}
                    onChoose={onOthersToo}
                  />
                ),
              },
            ]
          : []),
      ],
    },
  ];
}
