import { type FormEvent, useState } from 'react';
import { type Answers, UNIT_LENGTH } from '../../shared/src/answers.ts';
import type { Item } from '../../shared/src/api.ts';
import {
  amount,
  leftName,
  leftNow,
  MOST_HALVES,
  MOST_HOLDS,
  MOST_PORTION_HALVES,
  several,
} from '../../shared/src/counting.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { Choices } from './Choices.tsx';
import type { Step } from './Steps.tsx';

// Questions about something a Routine uses, asked when setting up either.

export type Counting =
  | { kind: 'answer'; question: 'unit'; value: Answers['unit'] }
  | { kind: 'answer'; question: 'holds'; value: Answers['holds'] }
  | { kind: 'count'; checkId: string; halves: number };

export const unitStep = (item: Item, say: (change: Counting) => void): Step => ({
  id: 'unit',
  fact: 'Counted in',
  about: 'What one is called',
  known: item.unit ? several(item.unit) : undefined,
  ask: (
    <WordAsk
      label="What is one of them called?"
      hint="Such as “tablet” or “sachet”."
      chosen={item.unit}
      onChoose={(value) => say({ kind: 'answer', question: 'unit', value })}
    />
  ),
});

export function countSteps(item: Item, today: string, say: (change: Counting) => void): Step[] {
  const { unit, holds, supply, uses = [] } = item;
  const them = unit ? several(unit) : 'of them';
  return [
    {
      id: 'holds',
      fact: item.pack ? `A ${item.pack} holds` : 'What you buy holds',
      about: 'How many in a pack',
      known: holds ? amount(holds * 2, unit) : undefined,
      ask: (
        <NumberAsk
          label={`How many ${them} are in one pack?`}
          most={MOST_HOLDS}
          chosen={holds}
          onChoose={(value) => say({ kind: 'answer', question: 'holds', value })}
        />
      ),
    },
    // On its way, how many there are will soon be more, but it is still worth knowing.
    {
      id: 'left',
      fact: 'You have',
      about: 'How many you have',
      known: supply?.count
        ? sentence(leftName(leftNow(supply.count, uses, today), unit))
        : undefined,
      ask: <CountAsk item={item} onCount={(change) => say(change)} />,
    },
  ];
}

export function CountAsk({
  item: { unit },
  onCount,
}: {
  item: Item;
  onCount: (change: Extract<Counting, { kind: 'count' }>) => void;
}) {
  return (
    <NumberAsk
      label={`About how many ${unit ? several(unit) : ''} are left?`.replace('  ', ' ')}
      least={0}
      most={MOST_HALVES / 2}
      halves
      onChoose={(left) =>
        onCount({ kind: 'count', checkId: crypto.randomUUID(), halves: Math.round(left * 2) })
      }
    />
  );
}

const PORTIONS = [1, 2, 3, 4];

/** Who it is for, if there is more than one, and how much each time. */
export function PortionAsk({
  unit,
  name: known,
  named,
  chosen,
  onSave,
}: {
  unit?: string | null;
  name?: string | null;
  named: boolean;
  chosen?: number;
  onSave: (name: string | null, halves: number) => void;
}) {
  const [name, setName] = useState<string>();
  const [other, setOther] = useState(false);
  if (named && name === undefined) {
    return (
      <WordAsk
        label="Who is it for?"
        hint="Such as a pet’s name."
        chosen={known}
        most={40}
        action="Next"
        onChoose={setName}
      />
    );
  }
  const label = `How much ${name ? `for ${name} ` : ''}each time?`;
  const save = (halves: number) => onSave(name ?? null, halves);
  if (other) {
    return (
      <NumberAsk
        label={label}
        least={0.5}
        most={MOST_PORTION_HALVES / 2}
        halves
        onChoose={(value) => save(Math.round(value * 2))}
      />
    );
  }
  return (
    <Choices
      label={label}
      options={[
        ...PORTIONS.map((value) => ({ value, label: sentence(amount(value, unit)) })),
        { value: 0, label: 'Something else' },
      ]}
      chosen={chosen && !PORTIONS.includes(chosen) ? 0 : chosen}
      onChoose={(value) => (value ? save(value) : setOther(true))}
    />
  );
}

export function WordAsk({
  label,
  hint,
  chosen,
  most = UNIT_LENGTH,
  action = 'Save',
  onChoose,
}: {
  label: string;
  hint: string;
  chosen?: string | null;
  most?: number;
  action?: string;
  onChoose: (value: string) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get('words') ?? '').trim();
    if (value) onChoose(value);
  }
  return (
    <form className="add" onSubmit={submit}>
      <label className="field">
        {label}
        <span className="hint">{hint}</span>
        <input
          name="words"
          required
          maxLength={most}
          autoComplete="off"
          defaultValue={chosen ?? ''}
        />
      </label>
      <button className="primary" type="submit">
        {action}
      </button>
    </form>
  );
}

function NumberAsk({
  label,
  least = 1,
  most,
  halves = false,
  chosen,
  onChoose,
}: {
  label: string;
  least?: number;
  most: number;
  halves?: boolean;
  chosen?: number | null;
  onChoose: (value: number) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const given = new FormData(event.currentTarget).get('number');
    if (given) onChoose(Number(given));
  }
  return (
    <form className="day" onSubmit={submit}>
      <label className="field">
        {label}
        <input
          name="number"
          type="number"
          inputMode={halves ? 'decimal' : 'numeric'}
          step={halves ? 0.5 : 1}
          required
          min={least}
          max={most}
          defaultValue={chosen ?? ''}
        />
      </label>
      <button className="chip" type="submit">
        Save
      </button>
    </form>
  );
}
