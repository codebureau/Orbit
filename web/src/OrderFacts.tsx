import { type FormEvent, useState } from 'react';
import { sameName } from '../../shared/src/names.ts';
import {
  checkFact,
  type Facts,
  fromWords,
  priceName,
  readPrice,
  type SaidFact,
  SUPPLIER_LENGTH,
} from '../../shared/src/past.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import type { Asked } from './Asks.tsx';
import { Choices } from './Choices.tsx';

/** As many as fit without scrolling past them. */
const MOST_SHOWN = 4;

interface Ask<T> {
  service: boolean;
  chosen?: T | null;
  /** Null takes back what was said. */
  onChoose: (value: T | null) => void;
}

/** Who an order is from: one tap if it is someone used before. */
function FromAsk({ service, chosen, known, onChoose }: Ask<string> & { known: string[] }) {
  const [typing, setTyping] = useState(false);
  const [problem, setProblem] = useState('');
  const label = service ? 'Who is it with?' : 'Where is it from?';

  if (typing) {
    return (
      <form
        className="day"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const name = checkFact('supplier', new FormData(event.currentTarget).get('from'));
          if (typeof name !== 'string') return setProblem('That needs a name.');
          setTyping(false);
          onChoose(name);
        }}
      >
        <label className="field">
          {label}
          <input
            name="from"
            required
            maxLength={SUPPLIER_LENGTH}
            autoComplete="off"
            // biome-ignore lint/a11y/noAutofocus: it replaces the button just tapped to ask for it
            autoFocus
          />
        </label>
        <button className="chip" type="submit">
          Save
        </button>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
      </form>
    );
  }
  const names = [...(chosen ? [chosen] : []), ...known]
    .filter((name, at, all) => all.findIndex((other) => sameName(other, name)) === at)
    .slice(0, MOST_SHOWN);
  return (
    <Choices
      label={label}
      options={[
        ...names.map((name) => ({ value: name, label: name })),
        { value: '', label: service ? 'Someone else' : 'Somewhere else' },
        ...(chosen ? [{ value: null, label: 'Don’t say' }] : []),
      ]}
      chosen={chosen || undefined}
      onChoose={(name) => (name === '' ? setTyping(true) : onChoose(name))}
    />
  );
}

/** What it cost. Left empty, it takes back what was said. */
function PriceAsk({
  chosen,
  onChoose,
  onSame,
}: Omit<Ask<number>, 'service'> & { onSame: () => void }) {
  const [problem, setProblem] = useState('');
  return (
    <form
      className="day"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const typed = String(new FormData(event.currentTarget).get('price') ?? '').trim();
        const price = typed ? readPrice(typed) : null;
        if (price === undefined) return setProblem('That doesn’t look like a price. Try 42.50.');
        setProblem('');
        if (price === (chosen ?? null)) return onSame();
        onChoose(price);
      }}
    >
      <label className="field">
        What did it cost?
        <input
          name="price"
          inputMode="decimal"
          autoComplete="off"
          maxLength={12}
          defaultValue={typeof chosen === 'number' ? priceName(chosen) : ''}
        />
      </label>
      <button className="chip" type="submit">
        Save
      </button>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </form>
  );
}

/** Who an order is from and what it cost, each folded away until tapped. */
export function factAsks(
  { supplier, price }: Facts,
  kind: string | null,
  known: string[],
  onFact: (fact: SaidFact) => void,
): [Asked, Asked] {
  const service = kind === 'service';
  const say = (folded: () => void) => (fact: SaidFact) => {
    folded();
    onFact(fact);
  };
  return [
    {
      id: 'from',
      label: supplier ? sentence(fromWords(supplier, kind)) : service ? 'Who with' : 'Where from',
      ask: (folded) => (
        <FromAsk
          service={service}
          chosen={supplier}
          known={known}
          onChoose={(value) => say(folded)({ what: 'supplier', value })}
        />
      ),
    },
    {
      id: 'cost',
      label: typeof price === 'number' ? `Cost ${priceName(price)}` : 'Cost',
      ask: (folded) => (
        <PriceAsk
          chosen={price}
          onChoose={(value) => say(folded)({ what: 'price', value })}
          onSame={folded}
        />
      ),
    },
  ];
}
