import { type FormEvent, useState } from 'react';
import {
  type Answers,
  LONGEST_ORDER_DAYS,
  MOST_SOON_DAYS,
  PACK_LENGTH,
} from '../../shared/src/answers.ts';
import type { Everything, Item, Person } from '../../shared/src/api.ts';
import { addDays, dayName, daysFrom } from '../../shared/src/dates.ts';
import { seenTogether, usedBy } from '../../shared/src/pairs.ts';
import type { Routine } from '../../shared/src/routines.ts';
import { duration, LONGEST_LASTS_DAYS } from '../../shared/src/runningLow.ts';
import { leadChanges } from '../../shared/src/suggest.ts';
import {
  isOneOff,
  isSure,
  keepsDay,
  oneOffBy,
  plan,
  runsOutOn,
  soonDays,
} from '../../shared/src/supply.ts';
import { Choices } from './Choices.tsx';
import { type Counting, countSteps, unitStep } from './counting.tsx';
import { DayAsk } from './DayAsk.tsx';
import { emojiStep } from './Emoji.tsx';
import { useMayChange } from './mayChange.ts';
import { noteStep } from './Note.tsx';
import { ByAsk } from './OneOff.tsx';
import { photoStep } from './Photo.tsx';
import {
  DUE_LABEL,
  EVERY,
  FROM,
  FROM_LABEL,
  fromName,
  LEFT_LABEL,
  leadQuestion,
  leftChoices,
  NONE_LEFT,
  ORDER_LASTS,
  PACKS,
  PAIR_HINT,
  SOON,
} from './questions.ts';
import { barcodeStep } from './Scan.tsx';
import { type Step, Steps } from './Steps.tsx';
import { topicStep } from './Topic.tsx';
import { ProductAsk } from './UsualAsk.tsx';
import { Way } from './Way.tsx';
import { type Assigning, whoGroup } from './WhoDoes.tsx';

const KINDS = [
  { value: 'buy', label: 'Something I buy' },
  { value: 'oneOff', label: 'Something to do once' },
  { value: 'service', label: 'Something that repeats' },
] as const;
const UNITS = [
  { value: 7, label: 'Weeks' },
  { value: 30, label: 'Months' },
];

type Doing =
  | { [Q in keyof Answers]: { kind: 'answer'; question: Q; value: Answers[Q] } }[keyof Answers]
  | { kind: 'lead'; days: number }
  | { kind: 'lasts'; lowId: string; days: number; on: string }
  | { kind: 'left'; checkId: string; days: number }
  | Counting;

interface Props {
  item: Item;
  all: Everything;
  onTopic: (topic: string) => void;
  onEmoji: (emoji: string | null, name?: string) => string | undefined;
  person: Person;
  onAssign: (said: Assigning) => void;
  onJustMe: (value: boolean) => void;
  onShare: (personId: string, value: boolean) => void;
  today: string;
  /** The one question to ask, if not all of it. */
  only?: string;
  onDo: (change: Doing) => void;
  /** Where to show its photo from, if it has one. */
  photo?: string;
  onPhoto: (data: string | null) => void;
  /** The name of what already has a barcode, if anything does. */
  whose: (barcode: string) => string | undefined;
  /** It turns out to be a Routine, so it starts again as one. */
  onRoutine: () => void;
  /** It is for that Routine, or a new one. */
  onRegular: (routine?: Routine) => void;
  /** The id of what was said, to take it back. Null to say it now. */
  onRanOut: (taken: string | null) => void;
  onHistory: () => void;
  onRename: (name: string) => string | undefined;
  /** What the server wouldn't accept. */
  problem?: string;
  onRemove: () => void;
  onClose: () => void;
}

export function ItemSheet({
  item,
  all,
  onTopic,
  onEmoji,
  person,
  onAssign,
  onJustMe,
  onShare,
  today,
  only,
  onDo,
  photo,
  onPhoto,
  whose,
  onRoutine,
  onRegular,
  onRanOut,
  onHistory,
  onRename,
  problem,
  onRemove,
  onClose,
}: Props) {
  const mayAdd = useMayChange();
  return (
    <Steps
      title={item.name}
      plan={plan(item, today)}
      only={only}
      steps={(answered) => {
        const say = (...changes: Doing[]) => {
          answered();
          for (const change of changes) onDo(change);
        };
        const own = stepsFor({
          item,
          routines: all.routines.filter((one) => seenTogether(one, item)),
          today,
          onRoutine,
          onRegular,
          onRanOut: (taken) => {
            if (taken) answered();
            onRanOut(taken);
          },
          mayAdd,
          say,
        });
        // Until it is known what it is, that comes first.
        const known = Boolean(item.kind || item.uses?.length);
        const topic = topicStep({
          thing: item,
          all,
          quiet: isOneOff(item),
          onTopic: (topic) => {
            answered();
            onTopic(topic);
          },
        });
        const emoji = emojiStep({
          thing: item,
          onEmoji: (value, name) => {
            const problem = onEmoji(value, name);
            if (!problem) answered();
            return problem;
          },
        });
        const barcode = barcodeStep({
          barcode: item.barcode,
          onBarcode: (value) => {
            const other = value && value !== item.barcode && whose(value);
            if (other) return `${other} already has that barcode.`;
            say({ kind: 'answer', question: 'barcode', value });
            return undefined;
          },
        });
        const note = noteStep(
          item.note,
          (value) => onDo({ kind: 'answer', question: 'note', value }),
          answered,
          { thing: item, all, person, onShare },
        );
        const picture = photoStep({
          name: item.name,
          src: photo,
          onPhoto: (data) => {
            answered();
            onPhoto(data);
          },
        });
        const service = item.kind === 'service';
        const these = (...ids: string[]) => own.filter(({ id }) => ids.includes(id));
        return {
          ask: known ? [...own, topic] : own,
          groups: [
            {
              title: 'About it',
              steps: [...these('kind'), ...(known ? [topic] : []), emoji, note, picture],
            },
            {
              title: service ? 'When it needs doing' : 'How long it lasts',
              steps: these(
                'by',
                'nextFrom',
                'every',
                'due',
                'regular',
                'unit',
                'holds',
                'orderLasts',
                'left',
                'ranOut',
              ),
            },
            {
              title: service ? 'Booking it' : 'Buying it',
              steps: [...these('product', 'pack', 'packs', 'lead'), ...(service ? [] : [barcode])],
            },
            ...whoGroup(
              {
                thing: item,
                all,
                person,
                today,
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
              { onOthersToo: (value) => say({ kind: 'answer', question: 'othersToo', value }) },
            ),
            { title: 'Reminders', steps: these('soon') },
          ].filter(({ steps }) => steps.length > 0),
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

function stepsFor({
  item,
  routines,
  today,
  onRoutine,
  onRegular,
  onRanOut,
  mayAdd,
  say,
}: Pick<Props, 'item' | 'today' | 'onRoutine' | 'onRegular' | 'onRanOut'> & {
  mayAdd: boolean;
  /** Those it could be for. */
  routines: Routine[];
  say: (...changes: Doing[]) => void;
}): Step[] {
  const { kind, orderLasts, leadDays, pack, packs } = item;
  const until = runsOutOn(item);
  const once = isOneOff(item);
  const what = once ? 'oneOff' : kind;
  /** Missing if this phone last heard from an older Orbit. */
  const known = (value: number | null | undefined, words: (value: number) => string) =>
    (value ?? null) === null ? undefined : words(Number(value));
  const kindStep: Step = {
    id: 'kind',
    fact: 'This is',
    about: 'What it is',
    known: what ? KINDS.find(({ value }) => value === what)?.label.replace('S', 's') : undefined,
    ask: (
      <Choices
        label="What is it?"
        options={KINDS}
        chosen={what}
        onChoose={(value) => {
          const oneOff = value === 'oneOff';
          say(
            { kind: 'answer', question: 'kind', value: oneOff ? 'service' : value },
            ...(oneOff || item.oneOff
              ? [
                  {
                    kind: 'answer' as const,
                    question: 'oneOff' as const,
                    value: oneOff ? (1 as const) : null,
                  },
                  // Its day was for that once. Asked again if it is ever done once again.
                  ...(oneOff
                    ? []
                    : [{ kind: 'answer' as const, question: 'by' as const, value: null }]),
                ]
              : []),
          );
        }}
      />
    ),
  };
  const lead = leadQuestion(kind);
  const ahead: Step = {
    id: 'lead',
    fact: leadDays === 0 ? 'It needs' : 'You book it ahead by about',
    about: 'Whether it needs booking',
    known: known(leadDays, (days) => (days === 0 ? 'no booking' : duration(days))),
    ask: <Choices {...lead} chosen={leadDays} onChoose={(days) => say({ kind: 'lead', days })} />,
  };
  if (once) {
    const by = oneOffBy(item);
    return [
      kindStep,
      {
        id: 'by',
        fact: by ? 'It needs doing by' : 'It needs doing',
        about: 'When it needs doing',
        known: by ? dayName(by, today) : item.by ? 'when you have time' : undefined,
        ask: (
          <ByAsk
            today={today}
            chosen={by ?? item.by ?? null}
            onChoose={(value) => say({ kind: 'answer', question: 'by', value })}
          />
        ),
      },
      // With no day to be ready for, how far ahead isn't worth asking.
      ...(by || leadDays !== null ? [ahead] : []),
    ];
  }
  if (kind === 'service') {
    const keeps = keepsDay(item);
    const { low } = item;
    const sure = isSure(item);
    const due = keeps && low ? (low.neededOn ?? (sure ? until : null)) : until;
    return [
      kindStep,
      {
        id: 'nextFrom',
        fact: 'The next is counted from',
        about: 'What the next is counted from',
        // One set up before this was asked has been counted from when it was done.
        known: item.nextFrom || orderLasts ? fromName(item.nextFrom ?? 'done') : undefined,
        ask: (
          <Choices
            label={FROM_LABEL}
            hint="A window clean counts from the last one. A renewal keeps its day, early or late."
            options={
              // Only while nothing is recorded about it, or that would be lost.
              !mayAdd || item.supply || low || item.order || item.photo
                ? FROM
                : [...FROM, { value: 'routine' as const, label: 'Set days of the week or month' }]
            }
            chosen={item.nextFrom ?? (orderLasts ? 'done' : null)}
            onChoose={(value) =>
              value === 'routine'
                ? onRoutine()
                : say({ kind: 'answer', question: 'nextFrom', value })
            }
          />
        ),
      },
      {
        id: 'every',
        fact: 'It needs doing every',
        about: 'How often it needs doing',
        known: orderLasts === null ? undefined : duration(orderLasts).replace(/^a /, ''),
        ask: (
          <HowLong
            label="How often does it need doing?"
            options={EVERY}
            chosen={orderLasts}
            onChoose={(value) => say({ kind: 'answer', question: 'orderLasts', value })}
          />
        ),
      },
      ...((low && !keeps) || item.order
        ? []
        : [
            {
              id: 'due',
              fact: sure || (keeps && low) ? 'It is next due' : 'It is next due about',
              about: 'When it is next due',
              known: due && due >= today ? dayName(due, today) : undefined,
              ask: (
                <DayAsk
                  label={DUE_LABEL}
                  from={today}
                  // What was noticed can be due no further off than that.
                  to={low ? addDays(low.noticedOn, LONGEST_LASTS_DAYS) : undefined}
                  chosen={due}
                  onChoose={(day) =>
                    say(
                      low
                        ? {
                            kind: 'lasts',
                            lowId: low.id,
                            days: Math.max(0, daysFrom(low.noticedOn, day)),
                            on: day,
                          }
                        : {
                            kind: 'left',
                            checkId: crypto.randomUUID(),
                            days: daysFrom(today, day),
                          },
                    )
                  }
                />
              ),
            },
          ]),
      { ...ahead, quiet: keeps },
    ];
  }
  // A Routine uses it, so there is no need to guess how long it lasts.
  const used = Boolean(item.uses?.length);
  const amounts: Step[] = used ? [unitStep(item, say), ...countSteps(item, today, say)] : [];
  const lasts: Step = {
    id: 'orderLasts',
    fact: 'An order lasts about',
    about: 'How long an order lasts',
    known: known(orderLasts, duration),
    ask: (
      <HowLong
        label="How long does an order usually last?"
        options={ORDER_LASTS}
        chosen={orderLasts}
        onChoose={(value) => say({ kind: 'answer', question: 'orderLasts', value })}
      />
    ),
  };
  const takers = usedBy(item.id, routines);
  const regular: Step = {
    id: 'regular',
    fact: 'It is for',
    about: 'What it is for',
    known:
      takers.map(({ name }) => name).join(' and ') ||
      // One set up before this was asked needn't be asked now.
      (item.regular || orderLasts ? 'nothing on set days' : undefined),
    ...(takers.length === 0 && { says: '' }),
    ask:
      takers.length > 0 ? (
        takers.map((routine) => (
          <Way key={routine.id} hint="What uses it, and when" onGo={() => onRegular(routine)}>
            {routine.name}
          </Way>
        ))
      ) : (
        <Choices
          label="Is it for something done on set days?"
          hint={PAIR_HINT}
          options={[
            { value: 'no', label: 'No' },
            ...routines.map(({ id, name }) => ({ value: id, label: name })),
            ...(mayAdd ? [{ value: 'new', label: 'Something new' }] : []),
          ]}
          chosen={item.regular}
          onChoose={(value) => {
            if (value === 'no') say({ kind: 'answer', question: 'regular', value });
            else onRegular(routines.find(({ id }) => id === value));
          }}
        />
      ),
  };
  const { ranOut } = item;
  const gone: Step = {
    id: 'ranOut',
    fact: 'It ran out',
    about: 'It has run out',
    adds: 'that it has run out',
    known: ranOut && dayName(ranOut.on, today),
    quiet: true,
    offer: { words: 'Say so', onSay: () => onRanOut(null) },
    ask: (
      <div className="row">
        <button className="chip" type="button" onClick={() => ranOut && onRanOut(ranOut.id)}>
          It hasn’t run out
        </button>
      </div>
    ),
  };
  return [
    kindStep,
    ...(kind === 'buy' || used ? [regular, gone] : []),
    ...(used ? amounts : [lasts]),
    // While it is Running low or On its way, that says more than this would.
    ...(!used && orderLasts && !item.low && !item.order
      ? [
          {
            id: 'left',
            fact: 'What you have should last until about',
            about: 'How long what you have will last',
            // An old estimate that has passed is worth asking about again.
            known: until && until >= today ? dayName(until, today) : undefined,
            ask: (
              <Choices
                label={LEFT_LABEL}
                options={[...leftChoices(orderLasts), NONE_LEFT]}
                onChoose={(days) => say({ kind: 'left', checkId: crypto.randomUUID(), days })}
              />
            ),
          },
        ]
      : []),
    {
      id: 'lead',
      fact: leadDays === 0 ? 'You buy it' : 'It arrives in about',
      about: 'How long it takes to arrive',
      known: known(leadDays, (days) => (days === 0 ? 'locally' : duration(days))),
      ask: (
        <Choices
          {...lead}
          chosen={leadDays}
          onChoose={(days) => say(...leadChanges(item, days, today))}
        />
      ),
    },
    {
      id: 'soon',
      fact: 'Orbit brings it up',
      known: `${duration(soonDays(item))} ahead`,
      ask: (
        <HowLong
          label="How long before it needs ordering should Orbit bring it up?"
          options={SOON}
          most={MOST_SOON_DAYS}
          chosen={soonDays(item)}
          onChoose={(value) =>
            say(
              { kind: 'answer', question: 'soon', value },
              { kind: 'answer', question: 'soonAsked', value: today },
            )
          }
        />
      ),
    },
    {
      id: 'product',
      fact: 'Your usual is',
      about: 'Which product you buy',
      known: item.product ?? undefined,
      ask: (
        <ProductAsk
          label={`Which ${item.name} do you usually buy?`}
          chosen={item.product}
          onChoose={(value) => say({ kind: 'answer', question: 'product', value })}
        />
      ),
    },
    {
      id: 'pack',
      fact: 'You buy',
      about: 'What size you buy',
      known: pack ?? undefined,
      ask: (
        <Pack
          chosen={pack}
          onChoose={(value) => say({ kind: 'answer', question: 'pack', value })}
        />
      ),
    },
    ...(pack
      ? [
          {
            id: 'packs',
            fact: 'How many at a time',
            says: `You buy ${packs} at a time`,
            adds: 'how many you buy at a time',
            known: known(packs, String),
            ask: (
              <Choices
                label="How many do you usually order at a time?"
                options={PACKS}
                chosen={packs}
                onChoose={(value) => say({ kind: 'answer', question: 'packs', value })}
              />
            ),
          },
        ]
      : []),
  ];
}

interface AnswerProps<T> {
  chosen: T | null;
  onChoose: (value: T) => void;
}

interface HowLongProps extends AnswerProps<number> {
  label: string;
  options: { value: number; label: string }[];
  /** The longest that can be said, in days. */
  most?: number;
}

function HowLong({ label, options, most = LONGEST_ORDER_DAYS, chosen, onChoose }: HowLongProps) {
  const [other, setOther] = useState(false);
  const [unit, setUnit] = useState(7);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const count = Number(new FormData(event.currentTarget).get('count'));
    if (count > 0) onChoose(count * unit);
  }

  if (!other) {
    return (
      <Choices
        label={label}
        options={[...options, { value: 0, label: 'Something else' }]}
        chosen={chosen}
        onChoose={(days) => (days ? onChoose(days) : setOther(true))}
      />
    );
  }
  return (
    <form className="add" onSubmit={submit}>
      <label className="field">
        About how many?
        <input
          name="count"
          type="number"
          inputMode="numeric"
          required
          min={1}
          max={Math.floor(most / unit)}
          // biome-ignore lint/a11y/noAutofocus: it replaces the button just tapped to ask for it
          autoFocus
        />
      </label>
      <Choices label="Weeks or months?" options={UNITS} chosen={unit} onChoose={setUnit} />
      <button className="primary" type="submit">
        Save
      </button>
    </form>
  );
}

function Pack({ chosen, onChoose }: AnswerProps<string>) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const pack = String(new FormData(event.currentTarget).get('pack') ?? '').trim();
    if (pack) onChoose(pack);
  }

  return (
    <form className="add" onSubmit={submit}>
      <label className="field">
        What size or pack do you usually buy?
        <span className="hint">Such as “15 kg bag” or “box of 80”.</span>
        <input
          name="pack"
          required
          maxLength={PACK_LENGTH}
          autoComplete="off"
          defaultValue={chosen ?? ''}
        />
      </label>
      <button className="primary" type="submit">
        Save
      </button>
    </form>
  );
}
