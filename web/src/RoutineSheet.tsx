import { type FormEvent, useEffect, useRef, useState } from 'react';
import { type Clock, dayName } from '../../shared/src/dates.ts';
import {
  everyName,
  isPattern,
  LONGEST_EVERY,
  nextDay,
  type Part,
  type Remind,
  type Routine,
  routinePlan,
  timeName,
  type Unit,
} from '../../shared/src/routines.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { Choices } from './Choices.tsx';
import { DayAsk } from './DayAsk.tsx';
import { type Step, Steps } from './Steps.tsx';

type Pattern = Pick<Part, 'every' | 'unit'>;
type NewPart = Omit<Part, 'until'>;
type Doing =
  | { kind: 'setPart'; version: string; part: NewPart }
  | { kind: 'removePart'; partId: string }
  | { kind: 'remind'; remind: Remind }
  | { kind: 'cutOff'; value: string };

interface Props {
  routine: Routine;
  clock: Clock;
  onDo: (change: Doing) => void;
  onRemove: () => void;
  onClose: () => void;
}

const COMMON: Pattern[] = [
  { every: 1, unit: 'week' },
  { every: 2, unit: 'week' },
  { every: 4, unit: 'week' },
  { every: 1, unit: 'month' },
  { every: 3, unit: 'month' },
];
const key = ({ every, unit }: Pattern) => `${every} ${unit}`;
const UNITS = [
  { value: 'day', label: 'Days' },
  { value: 'week', label: 'Weeks' },
  { value: 'month', label: 'Months' },
] as const;
const DAYS_BEFORE = [
  { value: 0, label: 'On the day' },
  { value: 1, label: 'The day before' },
];
const OTHER = 'other';
const other = { value: OTHER, label: 'Something else' };

export function RoutineSheet({ routine, clock, onDo, onRemove, onClose }: Props) {
  /** Whether its parts take turns, until there is one to tell from. */
  const [turns, setTurns] = useState<boolean>();
  return (
    <Steps
      title={routine.name}
      plan={routinePlan(routine, clock)}
      steps={(answered) =>
        stepsFor(routine, clock, turns, setTurns, (change) => {
          answered();
          onDo(change);
        })
      }
      onRemove={onRemove}
      onClose={onClose}
    />
  );
}

function stepsFor(
  routine: Routine,
  { today }: Clock,
  turns: boolean | undefined,
  setTurns: (turns: boolean) => void,
  say: (change: Doing) => void,
): Step[] {
  const parts = routine.parts.filter(({ until }) => !until);
  const named = parts[0] ? parts[0].name !== null : turns;
  const save = (part: NewPart) => say({ kind: 'setPart', version: crypto.randomUUID(), part });
  const { remind, cutOff } = routine;

  const steps: Step[] = parts.map((part) => {
    const next = nextDay([part], today);
    return {
      id: part.id,
      fact: part.name ? sentence(part.name) : 'It comes round',
      known: `${everyName(part)}${next ? `, ${near(next, today) ? '' : 'next '}${dayName(next, today)}` : ''}`,
      ask: (
        <>
          <PartAsk part={part} named={part.name !== null} from={today} next={next} onSave={save} />
          {parts.length > 1 && (
            <button
              className="quiet"
              type="button"
              onClick={() => say({ kind: 'removePart', partId: part.id })}
            >
              Remove {part.name}
            </button>
          )}
        </>
      ),
    };
  });
  if (parts.length === 0 && named === undefined) {
    steps.push({
      id: 'turns',
      fact: 'What happens',
      ask: (
        <Choices
          label="Is it always the same, or do different parts take turns?"
          options={[
            { value: 0, label: 'Always the same' },
            { value: 1, label: 'Parts take turns' },
          ]}
          onChoose={(value) => setTurns(value === 1)}
        />
      ),
    });
    return steps;
  }
  if (parts.length === 0 || named) {
    steps.push({
      id: `part ${parts.length}`,
      fact: parts.length > 0 ? 'Another part' : 'How often',
      // One part can't take turns, so it is worth asking about the second.
      known: parts.length > 1 ? 'Add' : undefined,
      ask: <PartAsk named={named === true} from={today} onSave={save} />,
    });
  }
  if (parts.length === 0) return steps;
  return [
    ...steps,
    {
      id: 'remind',
      fact: 'Orbit reminds you',
      known: remind ? remindName(remind) : undefined,
      ask: (
        <RemindAsk chosen={remind} onChoose={(value) => say({ kind: 'remind', remind: value })} />
      ),
    },
    {
      id: 'cutOff',
      fact: 'It stops mattering',
      known: cutOff === null ? undefined : cutOffName(cutOff),
      ask: <CutOffAsk chosen={cutOff} onChoose={(value) => say({ kind: 'cutOff', value })} />,
    },
  ];
}

/** "today" and "tomorrow" say enough alone. */
const near = (day: string, today: string) => /^to/.test(dayName(day, today));
const remindName = ({ daysBefore, at }: Remind) =>
  `${at ? sentence(timeName(at)) : 'In the 8am summary'} ${daysBefore ? 'the day before' : 'on the day'}`;
const cutOffName = (value: string) =>
  value === 'never' ? 'After a few days' : `About ${timeName(value)} on the day`;

interface PartProps {
  part?: Part;
  named: boolean;
  from: string;
  next?: string;
  onSave: (part: NewPart) => void;
}

/** What it is, how often, then when: kept together, because none means anything alone. */
function PartAsk({ part, named, from, next, onSave }: PartProps) {
  const [name, setName] = useState<string>();
  const [pattern, setPattern] = useState<Pattern>();
  const [choosing, setChoosing] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const step = named && name === undefined ? 'name' : pattern ? 'day' : 'every';
  const was = useRef(step);
  useEffect(() => {
    if (was.current !== step) box.current?.focus({ preventScroll: true });
    was.current = step;
  }, [step]);

  function keepName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const given = String(new FormData(event.currentTarget).get('part') ?? '').trim();
    if (given) setName(given);
  }

  return (
    <div ref={box} tabIndex={-1}>
      {step === 'name' && (
        <form className="add" onSubmit={keepName}>
          <label className="field">
            {part ? 'What is it called?' : 'What is one of the parts?'}
            <span className="hint">Such as “recycling”.</span>
            <input
              name="part"
              required
              maxLength={40}
              autoComplete="off"
              defaultValue={part?.name ?? ''}
            />
          </label>
          <button className="primary" type="submit">
            Next
          </button>
        </form>
      )}
      {step === 'every' && choosing && (
        <Choices
          label={`How often does ${name ?? 'it'} come round?`}
          options={[...COMMON.map((one) => ({ value: key(one), label: everyName(one) })), other]}
          chosen={part && key(part)}
          onChoose={(value) => {
            const known = COMMON.find((one) => key(one) === value);
            if (known) setPattern(known);
            else setChoosing(false);
          }}
        />
      )}
      {step === 'every' && !choosing && <OtherPattern onChoose={setPattern} />}
      {step === 'day' && (
        <DayAsk
          label={`When is ${name ?? 'it'} next?`}
          from={from}
          chosen={next}
          onChoose={(startsOn) =>
            pattern &&
            onSave({
              id: part?.id ?? crypto.randomUUID(),
              name: name ?? null,
              ...pattern,
              startsOn,
            })
          }
        />
      )}
    </div>
  );
}

function OtherPattern({ onChoose }: { onChoose: (pattern: Pattern) => void }) {
  const [unit, setUnit] = useState<Unit>('week');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const every = Number(new FormData(event.currentTarget).get('every'));
    if (isPattern(every, unit)) onChoose({ every, unit });
  }
  return (
    <form className="add" onSubmit={submit}>
      <label className="field">
        Every how many?
        <input
          name="every"
          type="number"
          inputMode="numeric"
          required
          min={1}
          max={LONGEST_EVERY[unit]}
          // biome-ignore lint/a11y/noAutofocus: it replaces the button just tapped to ask for it
          autoFocus
        />
      </label>
      <Choices label="Days, weeks or months?" options={UNITS} chosen={unit} onChoose={setUnit} />
      <button className="primary" type="submit">
        Next
      </button>
    </form>
  );
}

const REMINDERS: { value: string; label: string; remind: Remind }[] = [
  { value: 'summary', label: 'In the 8am summary that day', remind: { daysBefore: 0, at: null } },
  { value: 'evening', label: 'At 7pm the day before', remind: { daysBefore: 1, at: '19:00' } },
  { value: 'day', label: 'At 7pm that day', remind: { daysBefore: 0, at: '19:00' } },
];

function RemindAsk({
  chosen,
  onChoose,
}: {
  chosen: Remind | null;
  onChoose: (remind: Remind) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [daysBefore, setDaysBefore] = useState(chosen?.daysBefore ?? 0);
  const same = REMINDERS.find(
    ({ remind }) => remind.at === chosen?.at && remind.daysBefore === chosen?.daysBefore,
  );
  if (!asking) {
    return (
      <Choices
        label="When should Orbit remind you?"
        options={[...REMINDERS, { value: OTHER, label: 'Another time' }]}
        chosen={chosen ? (same?.value ?? OTHER) : null}
        onChoose={(value) => {
          const known = REMINDERS.find((one) => one.value === value);
          if (known) onChoose(known.remind);
          else setAsking(true);
        }}
      />
    );
  }
  return (
    <>
      <Choices
        label="Which day?"
        options={DAYS_BEFORE}
        chosen={daysBefore}
        onChoose={setDaysBefore}
      />
      <TimeAsk
        label="What time?"
        chosen={chosen?.at}
        onChoose={(at) => onChoose({ daysBefore, at })}
      />
    </>
  );
}

const CUT_OFFS = [
  { value: 'never', label: 'No, keep it for a few days' },
  { value: '10:00', label: 'About 10am' },
  { value: '12:00', label: 'About midday' },
  { value: OTHER, label: 'Another time' },
];

function CutOffAsk({
  chosen,
  onChoose,
}: {
  chosen: string | null;
  onChoose: (value: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  if (asking) return <TimeAsk label="About what time?" chosen={chosen} onChoose={onChoose} />;
  const known = CUT_OFFS.some(({ value }) => value === chosen);
  return (
    <Choices
      label="Is there a time on the day when it’s too late to matter?"
      options={CUT_OFFS}
      chosen={chosen && !known ? OTHER : chosen}
      onChoose={(value) => (value === OTHER ? setAsking(true) : onChoose(value))}
    />
  );
}

interface TimeProps {
  label: string;
  chosen?: string | null;
  onChoose: (time: string) => void;
}

/** A question answered with a time, using the phone's own clock. */
function TimeAsk({ label, chosen, onChoose }: TimeProps) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const time = String(new FormData(event.currentTarget).get('time') ?? '').slice(0, 5);
    if (time) onChoose(time);
  }
  return (
    <form className="day" onSubmit={submit}>
      <label className="field">
        {label}
        <input
          name="time"
          type="time"
          required
          defaultValue={chosen && chosen !== 'never' ? chosen : ''}
        />
      </label>
      <button className="chip" type="submit">
        Save
      </button>
    </form>
  );
}
