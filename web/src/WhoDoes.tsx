import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from 'react';
import type { Everything, Item, Person } from '../../shared/src/api.ts';
import {
  ANYONE,
  assignedTo,
  canBeJustMe,
  isShared,
  justOnce,
  usuallyFor,
} from '../../shared/src/assigned.ts';
import { dayName } from '../../shared/src/dates.ts';
import { linked } from '../../shared/src/pairs.ts';
import { untimely } from '../../shared/src/reminders.ts';
import { type Remind, type Routine, timeName } from '../../shared/src/routines.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { isOneOff } from '../../shared/src/supply.ts';
import type { Asked } from './Asks.tsx';
import { Choices } from './Choices.tsx';
import { useMayChange } from './mayChange.ts';
import type { Group, Step } from './Steps.tsx';
import { TimeAsk } from './TimeAsk.tsx';
import { ignoreSecondTap } from './taps.ts';

/** Just this once, null is as usual and '' is anyone. Every time, null is anyone. */
export interface Assigning {
  value: string | null;
  once: boolean;
}

interface Props {
  thing: Item | Routine;
  all: Everything;
  /** Who is signed in here. */
  person: Person;
  today: string;
  /** For a Routine, the day it is or will next be for. */
  on?: string;
  onAssign: (said: Assigning) => void;
  /** Whether only this Person sees it from now on. */
  onJustMe: (value: boolean) => void;
}

export const JUST_ME = 'Just me';

/** A question in place of the one just answered, whose button has gone, so carry on from here. */
function Next({ children }: { children: ReactNode }) {
  const here = useRef<HTMLDivElement>(null);
  useEffect(() => here.current?.focus({ preventScroll: true }), []);
  return (
    <div ref={here} tabIndex={-1}>
      {children}
    </div>
  );
}

/** Whose it is now, as it shows beside what it is. */
export function whoseOf(thing: Item | Routine, all: Everything, person: Person, on?: string) {
  if (thing.justMe) return JUST_ME;
  const one = isShared(all) ? assignedTo(thing, all, on) : undefined;
  return one && (one.id === person.id ? 'You' : one.name);
}

/** The same, saying if that is only for now. */
function whoseNow({ thing, all, person, on }: Props) {
  const whose = whoseOf(thing, all, person, on);
  return justOnce(thing, on) === undefined ? whose : `${whose ?? 'Anyone'}, just this once`;
}

function WhoAsk({ thing, all, person, today, on, onAssign }: Props) {
  /** Who was picked, until it is known for how long. */
  const [picked, setPicked] = useState<string | null>();
  const others = (all.people ?? []).filter(({ id }) => id !== person.id);
  const now = assignedTo(thing, all, on)?.id ?? null;
  const usual = usuallyFor(thing, all)?.id ?? null;
  const isOnce = justOnce(thing, on) !== undefined;
  const isRoutine = 'parts' in thing;
  const canBeOnce = isRoutine ? on !== undefined : !isOneOff(thing);
  if (picked !== undefined) {
    const name =
      picked === null
        ? 'Anyone'
        : picked === person.id
          ? 'You'
          : others.find(({ id }) => id === picked)?.name;
    return (
      <Next>
        <Choices
          label={`${name}: every time, or just this once?`}
          hint={
            isRoutine && on
              ? `Just this once is for ${dayName(on, today)}.`
              : `Just this once is until it is next ${!isRoutine && thing.kind === 'service' ? 'done' : 'got'}.`
          }
          options={[
            { value: false, label: 'Every time' },
            { value: true, label: 'Just this once' },
          ].map(({ value, label }) => ({ value: String(value), label }))}
          onChoose={(once) =>
            onAssign(
              once === 'true'
                ? { value: picked ?? ANYONE, once: true }
                : { value: picked, once: false },
            )
          }
        />
      </Next>
    );
  }
  return (
    <>
      <Choices
        label="Who does it?"
        hint={
          isRoutine
            ? 'Only they are reminded.'
            : 'Only they are reminded, until its last day to act.'
        }
        options={[
          { value: null, label: 'Anyone' },
          { value: person.id, label: 'You' },
          ...others.map(({ id, name }) => ({ value: id, label: name })),
        ]}
        chosen={now}
        onChoose={(value) => {
          if (isOnce && value === usual) onAssign({ value: null, once: true });
          else if (value === now || !canBeOnce)
            onAssign(isOnce ? { value: value ?? ANYONE, once: true } : { value, once: false });
          else {
            ignoreSecondTap();
            setPicked(value);
          }
        }}
      />
      {isOnce && (
        <button
          className="quiet"
          type="button"
          onClick={() => onAssign({ value: null, once: true })}
        >
          Back to usual
        </button>
      )}
    </>
  );
}

const SEEN_BY = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'me', label: JUST_ME },
] as const;

const ONLY_ME =
  'Just me: nobody else sees it in Orbit. Whoever runs the server could still read it there.';

/** Who sees something that is being added. */
export const SeesNew = ({ justMe, onJustMe }: { justMe: boolean } & Pick<Props, 'onJustMe'>) => (
  <Choices
    label="Who sees it?"
    hint={ONLY_ME}
    options={SEEN_BY}
    chosen={justMe ? 'me' : 'everyone'}
    onChoose={(value) => onJustMe(value === 'me')}
  />
);

function SeesAsk({
  thing,
  all,
  person,
  onJustMe,
}: Pick<Props, 'thing' | 'all' | 'person' | 'onJustMe'>) {
  const with_ = linked(thing, all)
    .filter(({ id }) => id !== thing.id)
    .map(({ name }) => name);
  const goes = with_.length > 0 ? ` The same goes for ${with_.join(' and ')}.` : '';
  if (!thing.justMe && !canBeJustMe(thing, all, person.id)) {
    return (
      <p>
        Everyone. It can’t be just for you, because someone else has done or said something about{' '}
        {with_.length > 0 ? 'it or what goes with it' : 'it'}.
      </p>
    );
  }
  return (
    <Choices
      label="Who sees it?"
      hint={
        thing.justMe
          ? `Everyone would also see what has happened to it.${goes}`
          : `${ONLY_ME}${goes}`
      }
      options={SEEN_BY}
      chosen={thing.justMe ? 'me' : 'everyone'}
      onChoose={(value) => onJustMe(value === 'me')}
    />
  );
}

/** Showing it to everyone adds it for them too. */
function SeesOwn(props: ComponentProps<typeof SeesAsk>) {
  if (useMayChange()) return <SeesAsk {...props} />;
  return <p>Just you. Someone who can only use things can’t show it to everyone.</p>;
}

/** A line of its card. */
export function whoLine(props: Props): Asked | undefined {
  if (props.thing.justMe) {
    return {
      id: 'seen',
      fact: 'Who sees it',
      known: JUST_ME,
      ask: (done) => (
        <SeesAsk
          {...props}
          onJustMe={(value) => {
            done();
            props.onJustMe(value);
          }}
        />
      ),
    };
  }
  if (!isShared(props.all)) return undefined;
  return {
    id: 'assigned',
    fact: 'Who does it',
    known: whoseNow(props),
    ask: (done) => (
      <WhoAsk
        {...props}
        onAssign={(said) => {
          done();
          props.onAssign(said);
        }}
      />
    ),
  };
}

const lower = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

/** In its panel. Never asked for, as most things are for anyone to do. */
export function whoGroup(
  props: Props,
  {
    onOthersToo,
    onTellAll,
  }: {
    onOthersToo?: (value: 'no' | null) => void;
    onTellAll?: (value: Remind | null) => void;
  },
): Group[] {
  const { thing, all, person, on } = props;
  const sees: Step = {
    id: 'seen',
    fact: 'Seen by',
    about: 'Who sees it',
    known: thing.justMe ? 'just me' : 'everyone',
    quiet: true,
    ask: <SeesOwn {...props} />,
  };
  if (thing.justMe) return [{ title: 'Who sees it', steps: [sees] }];
  if (!isShared(all)) return [];
  const known = whoseNow(props);
  const steps: Step[] = [
    {
      id: 'assigned',
      fact: 'Done by',
      about: 'Who does it',
      known: known?.startsWith('You') || known?.startsWith('Anyone,') ? lower(known) : known,
      quiet: true,
      ask: <WhoAsk {...props} />,
    },
  ];
  const whose = whoseOf(thing, all, person, on);
  const taken = whose ?? usuallyFor(thing, all)?.name;
  if (taken && onOthersToo) {
    const you = whose === 'You';
    const only = 'othersToo' in thing && thing.othersToo === 'no';
    steps.push({
      id: 'othersToo',
      fact: 'Told on its last day',
      known: only ? `only ${you ? 'you' : taken}` : 'everyone',
      says: only
        ? `Only ${you ? 'you are' : `${taken} is`} told on its last day`
        : 'Everyone is told on its last day',
      ask: (
        <Choices
          label="Who is told if its last day to act comes?"
          options={[
            { value: null, label: 'Everyone' },
            { value: 'no' as const, label: you ? 'Only you' : `Only ${taken}` },
          ]}
          chosen={only ? 'no' : null}
          onChoose={onOthersToo}
        />
      ),
    });
  }
  if (taken && onTellAll && 'parts' in thing) {
    const tell = thing.tellAll ?? null;
    const wrong = tell && untimely(thing, tell);
    steps.push({
      id: 'tellAll',
      fact: 'If it isn’t done, everyone is told',
      known: tell
        ? `${lower(tellName(tell))}${wrong ? `, which is ${WRONG[wrong]}` : ''}`
        : 'never',
      ...(!tell && { says: '' }),
      ask: <TellAsk routine={thing} chosen={tell} onChoose={onTellAll} />,
    });
  }
  return [{ title: 'Who does it', steps: [...steps, sees] }];
}

const WRONG = {
  early: 'no later than its reminder',
  late: 'after it stops mattering',
};
const tellName = ({ daysBefore, at }: Remind) =>
  `${timeName(at ?? '')} ${daysBefore ? 'the day before' : 'on the day'}`;

const TIMES: Remind[] = [
  { daysBefore: 1, at: '21:00' },
  { daysBefore: 0, at: '07:00' },
  { daysBefore: 0, at: '12:00' },
  { daysBefore: 0, at: '18:00' },
  { daysBefore: 0, at: '21:00' },
];
const key = ({ daysBefore, at }: Remind) => `${daysBefore} ${at}`;
/** More than this is slower than choosing a time. */
const MOST_TIMES = 3;
const [NEVER, OTHER] = ['never', 'other'];

/** Only the times that come after its first reminder, and before it stops mattering. */
function TellAsk({
  routine,
  chosen,
  onChoose,
}: {
  routine: Routine;
  chosen: Remind | null;
  onChoose: (value: Remind | null) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [daysBefore, setDaysBefore] = useState(chosen?.daysBefore ?? 0);
  const [problem, setProblem] = useState('');
  const times = TIMES.filter((one) => !untimely(routine, one)).slice(0, MOST_TIMES);
  if (!asking) {
    const same = chosen && times.find((one) => key(one) === key(chosen));
    return (
      <Choices
        label="If it still isn’t done, when should everyone be told?"
        hint="Once, in case it was forgotten."
        options={[
          { value: NEVER, label: 'Never' },
          ...times.map((one) => ({ value: key(one), label: sentence(tellName(one)) })),
          { value: OTHER, label: 'Another time' },
        ]}
        chosen={chosen ? (same ? key(same) : OTHER) : NEVER}
        onChoose={(value) => {
          if (value === OTHER) {
            ignoreSecondTap();
            setAsking(true);
          } else onChoose(times.find((one) => key(one) === value) ?? null);
        }}
      />
    );
  }
  return (
    <Next>
      <Choices
        label="Which day?"
        options={[
          { value: 0, label: 'On the day' },
          { value: 1, label: 'The day before' },
        ]}
        chosen={daysBefore}
        onChoose={(value) => {
          setDaysBefore(value);
          setProblem('');
        }}
      />
      <TimeAsk
        label="What time?"
        chosen={chosen?.at}
        onChoose={(at) => {
          const wrong = untimely(routine, { daysBefore, at });
          if (!wrong) return onChoose({ daysBefore, at });
          setProblem(`That is ${WRONG[wrong]}.`);
        }}
      />
      <p className="problem" role="alert">
        {problem}
      </p>
    </Next>
  );
}
