import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { Everything, Item, Person } from '../../shared/src/api.ts';
import { amount, type Portion } from '../../shared/src/counting.ts';
import { type Clock, dayName } from '../../shared/src/dates.ts';
import { sameThing } from '../../shared/src/emoji.ts';
import { seenTogether } from '../../shared/src/pairs.ts';
import {
  dueNow,
  everyName,
  isPattern,
  LONGEST_EVERY,
  nextDay,
  type Once,
  type Part,
  partNames,
  type Remind,
  type Routine,
  routinePlan,
  timeName,
  turnNow,
  type Unit,
  upNext,
} from '../../shared/src/routines.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { Choices } from './Choices.tsx';
import { type Counting, countSteps, PortionAsk, unitStep, WordAsk } from './counting.tsx';
import { DayAsk } from './DayAsk.tsx';
import { emojiStep } from './Emoji.tsx';
import { useMayChange } from './mayChange.ts';
import { noteStep } from './Note.tsx';
import { OnceAsk } from './OnceAsk.tsx';
import { PAIR_HINT } from './questions.ts';
import { type Step, Steps } from './Steps.tsx';
import { TimeAsk } from './TimeAsk.tsx';
import { topicStep } from './Topic.tsx';
import { Way } from './Way.tsx';
import { type Assigning, whoGroup } from './WhoDoes.tsx';

type Pattern = Pick<Part, 'every' | 'unit'>;
type NewPart = Omit<Part, 'until'>;
type Doing =
  | { kind: 'setPart'; version: string; part: NewPart }
  | { kind: 'removePart'; partId: string }
  | { kind: 'remind'; remind: Remind }
  | { kind: 'cutOff'; value: string }
  | { kind: 'note'; value: string | null }
  | { kind: 'tellAll'; value: Remind | null }
  | { kind: 'once'; once: Once }
  | { kind: 'setPortion'; version: string; portion: NewPortion }
  | { kind: 'removePortion'; portionId: string };
/** What can be said here about what it uses. */
type AboutItem = Counting | { kind: 'answer'; question: 'regular'; value: 'no' };
type NewPortion = Omit<Portion, 'from' | 'until'>;

/** What is known from the Item someone came from. */
export interface Start {
  /** The day that is needed by, if someone gave one. */
  on?: string;
  /** What it uses, for one only now being set up. */
  itemId?: string;
  /** The question to begin with, for one already set up. */
  ask?: string;
  /** Nobody has said anything about it yet, so it isn't kept until they do. */
  fresh?: boolean;
}

interface Props {
  routine: Routine;
  clock: Clock;
  all: Everything;
  onTopic: (topic: string) => void;
  onEmoji: (emoji: string | null, name?: string) => string | undefined;
  person: Person;
  onAssign: (said: Assigning) => void;
  onJustMe: (value: boolean) => void;
  onShare: (personId: string, value: boolean) => void;
  /** The one question to ask, if not all of it. */
  only?: string;
  /** Set when it is reached from an Item it may be for. */
  start?: Start;
  onDo: (change: Doing) => void;
  onItem: (itemId: string, change: AboutItem) => void;
  /** To what it uses. */
  onGoItem: (item: Item) => void;
  /** Something to buy that Orbit doesn't know yet. Answers with its id, unless it can't be used here. */
  onNewItem: (name: string) => string | undefined;
  onHistory: () => void;
  onRename: (name: string) => string | undefined;
  /** What the server wouldn't accept. */
  problem?: string;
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
const TURNS = [
  { value: 0, label: 'Always the same' },
  { value: 1, label: 'Parts take turns' },
];
const SEVERAL = [
  { value: 0, label: 'Just one amount' },
  { value: 1, label: 'More than one' },
];
const OTHER = 'other';
const other = { value: OTHER, label: 'Something else' };

export function RoutineSheet({
  routine,
  clock,
  all,
  onTopic,
  onEmoji,
  person,
  onAssign,
  onJustMe,
  onShare,
  only,
  start,
  onDo,
  onItem,
  onGoItem,
  onNewItem,
  onHistory,
  onRename,
  problem,
  onRemove,
  onClose,
}: Props) {
  /** Whether its parts take turns, until there is one to tell from. */
  const [turns, setTurns] = useState<boolean>();
  /** What it uses and whether by more than one, until there is a Portion to tell from. */
  const [using, setUsing] = useState<string | null | undefined>(start?.itemId);
  const [several, setSeveral] = useState<boolean>();
  // Most use nothing, so it is only asked while the rest is being set up.
  const [setting] = useState(
    routine.parts.length === 0 || routine.remind === null || routine.cutOff === null,
  );
  return (
    <Steps
      title={routine.name}
      plan={routinePlan(routine, clock)}
      only={only}
      first={start?.ask}
      steps={(answered) => {
        const say = (change: Doing) => {
          answered();
          onDo(change);
        };
        const sayTurns = (value: boolean) => {
          answered();
          setTurns(value);
        };
        const steps = stepsFor(routine, clock, turns, sayTurns, say, start?.on);
        const note = noteStep(routine.note, (value) => onDo({ kind: 'note', value }), answered, {
          thing: routine,
          all,
          person,
          onShare,
        });
        const emoji = emojiStep({
          thing: routine,
          onEmoji: (value, name) => {
            const problem = onEmoji(value, name);
            if (!problem) answered();
            return problem;
          },
        });
        const when = 'When it comes round';
        if (!routine.parts.some(({ until }) => !until)) {
          return {
            ask: steps,
            groups: [
              { title: 'About it', steps: [emoji, note] },
              { title: when, steps },
            ],
          };
        }
        const uses = usingSteps({
          routine,
          items: all.items.filter((one) => seenTogether(one, routine)),
          today: clock.today,
          using,
          several,
          asked: !setting,
          onUse: (itemId) => {
            answered();
            setUsing(itemId);
          },
          onSeveral: (value) => {
            answered();
            setSeveral(value);
          },
          onNewItem,
          say,
          onItem: (itemId, change) => {
            answered();
            onItem(itemId, change);
          },
          onGoItem,
        });
        const topic = topicStep({
          thing: routine,
          all,
          onTopic: (topic) => {
            answered();
            onTopic(topic);
          },
        });
        const reminds = steps.filter(({ id }) => id === 'remind');
        const rest = steps.filter(({ id }) => id !== 'remind');
        const parts = rest.filter(({ id }) => id !== 'cutOff');
        return {
          // What it uses is asked before when to be reminded, so that it isn't missed.
          ask: [...parts, ...uses, ...reminds, ...rest.filter(({ id }) => id === 'cutOff'), topic],
          groups: [
            { title: 'About it', steps: [topic, emoji, note] },
            { title: when, steps: rest },
            { title: 'What it uses', steps: uses },
            ...whoGroup(
              {
                thing: routine,
                all,
                person,
                today: clock.today,
                on: turnNow(routine, clock),
                onAssign: (said) => {
                  answered();
                  onAssign(said);
                },
                onJustMe: (value) => {
                  answered();
                  onJustMe(value);
                },
                onShare,
              },
              { onTellAll: (value) => say({ kind: 'tellAll', value }) },
            ),
            { title: 'Reminders', steps: reminds },
          ],
        };
      }}
      onHistory={onHistory}
      onRename={onRename}
      problem={problem}
      onRemove={onRemove}
      onClose={onClose}
    />
  );
}

function stepsFor(
  routine: Routine,
  clock: Clock,
  turns: boolean | undefined,
  setTurns: (turns: boolean) => void,
  say: (change: Doing) => void,
  /** When it is likely to be next. */
  on?: string,
): Step[] {
  const { today } = clock;
  const parts = routine.parts.filter(({ until }) => !until);
  const named = parts[0] ? parts[0].name !== null : turns;
  const save = (part: NewPart) => say({ kind: 'setPart', version: crypto.randomUUID(), part });
  const { remind, cutOff } = routine;

  const steps: Step[] = parts.map((part) => {
    const next = nextDay([part], today);
    const changed = routine.once?.some(
      ({ on, to, parts: due }) => on === next && (to !== on || (due && !due.includes(part.id))),
    );
    const when = changed ? 'usually ' : next && near(next, today) ? '' : 'next on ';
    return {
      id: part.id,
      fact: part.name ? sentence(part.name) : 'It comes round',
      known: `${lower(everyName(part))}${next ? `, ${when}${dayName(next, today)}` : ''}`,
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
  if (parts.length === 0) {
    steps.push({
      id: 'turns',
      fact: 'What happens',
      known: turns === undefined ? undefined : TURNS[Number(turns)]?.label,
      says: '',
      ask: (
        <Choices
          label="Is it always the same, or do different parts take turns?"
          options={TURNS}
          chosen={turns === undefined ? undefined : Number(turns)}
          onChoose={(value) => setTurns(value === 1)}
        />
      ),
    });
    if (turns === undefined) return steps;
  }
  const [only] = parts;
  if (only && !named) {
    const { until, ...part } = only;
    steps.push({
      id: 'first part',
      fact: 'Another part',
      quiet: true,
      ask: (
        <WordAsk
          label="First, what is this one called?"
          hint="Such as “recycling”."
          most={40}
          action="Next"
          onChoose={(name) => save({ ...part, name })}
        />
      ),
    });
  } else {
    steps.push({
      id: `part ${parts.length}`,
      fact: parts.length > 0 ? 'Another part' : 'How often',
      // One part can't take turns, so it is worth asking about the second.
      quiet: parts.length > 1,
      ask: <PartAsk named={named === true} from={today} next={on} onSave={save} />,
    });
  }
  if (parts.length === 0) return steps;
  const next = dueNow(routine, clock) ?? upNext(routine, clock);
  if (next) {
    steps.push({
      id: 'once',
      fact: 'Next time',
      says: `Next is ${[dayName(next.on, today), partNames(next.parts)].filter(Boolean).join(', ')}`,
      known: [dayName(next.on, today), partNames(next.parts)].filter(Boolean).join(', '),
      ask: (
        <OnceAsk
          routine={routine}
          occurrence={next}
          today={today}
          onOnce={(once) => say({ kind: 'once', once })}
        />
      ),
    });
  }
  return [
    ...steps,
    {
      id: 'remind',
      fact: 'Orbit reminds you',
      about: 'When Orbit reminds you',
      known: remind ? lower(remindName(remind)) : undefined,
      ...(remind && {
        says: `Orbit reminds you ${lower(remindName(remind)).replace(/^(?=\d)/, 'at ')}`,
      }),
      ask: (
        <RemindAsk chosen={remind} onChoose={(value) => say({ kind: 'remind', remind: value })} />
      ),
    },
    {
      id: 'cutOff',
      fact: 'It stops mattering',
      about: 'When it stops mattering',
      known: cutOff === null ? undefined : lower(cutOffName(cutOff)),
      ask: <CutOffAsk chosen={cutOff} onChoose={(value) => say({ kind: 'cutOff', value })} />,
    },
  ];
}

interface Using {
  routine: Routine;
  items: Item[];
  today: string;
  using?: string | null;
  several?: boolean;
  asked: boolean;
  onUse: (itemId: string | null) => void;
  onSeveral: (several: boolean) => void;
  onNewItem: (name: string) => string | undefined;
  say: (change: Doing) => void;
  onItem: (itemId: string, change: AboutItem) => void;
  onGoItem: (item: Item) => void;
}

/** What it uses, how much for whom, and how much of it there is. */
function usingSteps(props: Using): Step[] {
  const { routine, items, today, asked, onUse, onSeveral, onNewItem, say, onItem } = props;
  const all = (routine.portions ?? []).filter(({ until }) => !until);
  const portions = all.filter(({ itemId }) => items.some(({ id }) => id === itemId));
  const item = items.find(({ id }) => id === (portions[0]?.itemId ?? props.using));
  const save = (portion: NewPortion) =>
    say({ kind: 'setPortion', version: crypto.randomUUID(), portion });

  function choose(itemId: string | null) {
    onUse(itemId);
    if (!itemId) {
      // Said from this half, so the other isn't asked either.
      for (const one of items) {
        const its = all.some((portion) => portion.itemId === one.id);
        if (one.kind !== 'service' && (its || sameThing(one.name, routine.name))) {
          onItem(one.id, { kind: 'answer', question: 'regular', value: 'no' });
        }
      }
    }
    for (const { from, until, ...portion } of all) {
      if (itemId) save({ ...portion, itemId });
      else say({ kind: 'removePortion', portionId: portion.id });
    }
  }
  const steps: Step[] = [
    {
      id: 'uses',
      fact: 'It uses',
      about: 'What it uses up',
      known:
        (item && (portions.length > 0 ? item.name : `${item.name}, once you say how much`)) ??
        (props.using === null ? 'nothing you buy' : asked ? 'nothing yet' : undefined),
      ask: (
        <>
          <UsesAsk
            items={items}
            chosen={item?.id}
            now={portions.length > 0 ? item?.name : undefined}
            onChoose={choose}
            onNew={(name) => {
              const itemId = onNewItem(name);
              if (itemId) choose(itemId);
              return itemId !== undefined;
            }}
            name={routine.name}
          />
          {item && portions.length > 0 && (
            <Way hint="How much there is, and ordering it" onGo={() => props.onGoItem(item)}>
              {item.name}
            </Way>
          )}
        </>
      ),
    },
  ];
  if (!item) return steps;
  const sayItem = (change: Counting) => onItem(item.id, change);
  steps.push(unitStep(item, sayItem));
  const named = portions[0] ? portions[0].name !== null : props.several;
  for (const portion of portions) {
    steps.push({
      id: portion.id,
      fact: portion.name ? `For ${portion.name}` : 'Each time',
      known: amount(portion.halves, item.unit),
      says: sentence(
        `${amount(portion.halves, item.unit)} ${portion.name ? `for ${portion.name}` : 'each time'}`,
      ),
      ask: (
        <>
          <PortionAsk
            unit={item.unit}
            name={portion.name}
            named={portion.name !== null}
            chosen={portion.halves}
            onSave={(name, halves) => save({ id: portion.id, itemId: item.id, name, halves })}
          />
          {portions.length > 1 && (
            <button
              className="quiet"
              type="button"
              onClick={() => say({ kind: 'removePortion', portionId: portion.id })}
            >
              Remove {portion.name}
            </button>
          )}
        </>
      ),
    });
  }
  if (portions.length === 0) {
    steps.push({
      id: 'several',
      fact: 'Who it is for',
      known: props.several === undefined ? undefined : SEVERAL[Number(props.several)]?.label,
      says: '',
      ask: (
        <Choices
          label="Is it for more than one, each with their own amount?"
          options={SEVERAL}
          chosen={props.several === undefined ? undefined : Number(props.several)}
          onChoose={(value) => onSeveral(value === 1)}
        />
      ),
    });
    if (props.several === undefined) return steps;
  }
  const [only] = portions;
  if (only && !named) {
    steps.push({
      id: 'first portion',
      fact: 'Someone else',
      quiet: true,
      ask: (
        <WordAsk
          label="First, who is this one for?"
          hint="Such as a pet’s name."
          most={40}
          action="Next"
          onChoose={(name) => save({ id: only.id, itemId: item.id, name, halves: only.halves })}
        />
      ),
    });
  } else {
    steps.push({
      id: `portion ${portions.length}`,
      fact: portions.length > 0 ? 'Someone else' : 'Each time',
      quiet: portions.length > 1,
      ask: (
        <PortionAsk
          unit={item.unit}
          named={named === true}
          onSave={(name, halves) =>
            save({ id: crypto.randomUUID(), itemId: item.id, name, halves })
          }
        />
      ),
    });
  }
  return portions.length > 0 ? [...steps, ...countSteps(item, today, sayItem)] : steps;
}

function UsesAsk({
  items,
  chosen,
  now,
  onChoose,
  onNew,
  name,
}: {
  items: Item[];
  /** Often what is bought for it has the same name. */
  name: string;
  chosen?: string;
  /** What it is known to use, which another would replace. */
  now?: string;
  onChoose: (itemId: string | null) => void;
  /** Whether it could be. */
  onNew: (name: string) => boolean;
}) {
  const mayAdd = useMayChange();
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string>();
  if (asking) {
    return (
      <>
        <WordAsk
          label="What is it?"
          hint="Such as “cat tablets”. It can have the same name."
          chosen={items.some((item) => sameThing(item.name, name)) ? undefined : name}
          most={60}
          action="Next"
          onChoose={(given) => {
            if (!onNew(given))
              setProblem(`${given} is already something this can’t use. Give this another name.`);
          }}
        />
        <p className="problem" role="alert">
          {problem}
        </p>
      </>
    );
  }
  return (
    <Choices<string | null>
      label="Does it use up something you buy?"
      hint={now ? `It uses ${now} now. Another would take its place.` : PAIR_HINT}
      options={[
        { value: null, label: 'No' },
        ...items
          .filter(({ kind }) => kind !== 'service')
          .map(({ id, name }) => ({ value: id, label: name })),
        ...(mayAdd ? [{ value: OTHER, label: 'Something new' }] : []),
      ]}
      chosen={chosen}
      onChoose={(value) => (value === OTHER ? setAsking(true) : onChoose(value))}
    />
  );
}

/** "today" and "tomorrow" say enough alone. */
const near = (day: string, today: string) => /^to/.test(dayName(day, today));
const lower = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);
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
              // The same as before, so the 31st stays the 31st though the next is the 28th.
              startsOn:
                part && startsOn === next && key(part) === key(pattern) ? part.startsOn : startsOn,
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
