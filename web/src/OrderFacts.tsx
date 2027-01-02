import { type FormEvent, useState } from 'react';
import {
  compare,
  isSized,
  MUCH_LENGTH,
  MUCHES,
  muchCompared,
  muchValue,
  readMuch,
  USUAL,
  type Usual,
} from '../../shared/src/much.ts';
import { sameName } from '../../shared/src/names.ts';
import {
  type Facts,
  LINK_LENGTH,
  priceName,
  readPrice,
  type SaidFact,
  stop,
} from '../../shared/src/past.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { readSupplier, siteOf, supplierFact } from '../../shared/src/shops.ts';
import type { Asked } from './Asks.tsx';
import { Choices } from './Choices.tsx';
import { ProductAsk } from './UsualAsk.tsx';

/** As many as fit without scrolling past them. */
const MOST_SHOWN = 4;

interface Ask<T> {
  service: boolean;
  /** How to ask it, where what it is about needs naming. */
  label?: string;
  chosen?: T | null;
  /** Null takes back what was said. */
  onChoose: (value: T | null) => void;
}

/** Where things have come from before, likeliest first, and the addresses given for them. */
export interface Known {
  names: string[];
  links: Pick<Facts, 'supplier' | 'link'>[];
  /** What is usually bought, to compare an amount with. */
  usual?: Usual;
  /** Each product it has been, the usual one first. */
  products?: { name: string; code?: string }[];
}
const EMAIL = '\u0000email';

/** Who an order is from: one tap if it is someone used before. */
export function FromAsk({
  service,
  label = service ? 'Who is it with?' : 'Where is it from?',
  folded = false,
  chosen,
  known,
  onEmail,
  onChoose,
}: Omit<Ask<string>, 'onChoose'> & {
  known: Known;
  /** Only a button until someone chooses to type. */
  folded?: boolean;
  /** To let an order email say it, where there is one order to say it of. */
  onEmail?: () => void;
  onChoose: (value: { supplier: string; link?: string } | null) => void;
}) {
  const [tapped, setTapped] = useState(false);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState('');
  // With nothing to choose from there is only the one thing to do.
  const [first] = useState(!folded && !chosen && known.names.length === 0);
  const typing = tapped || first;

  /** The rest are found by typing, so there is never a page of them. */
  const looked = typed.trim().toLowerCase();
  const matching = looked
    ? known.names.filter((name) => name.toLowerCase().includes(looked)).slice(0, MOST_SHOWN)
    : [];
  if (typing) {
    return (
      <form
        className="day"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const said = readSupplier(typed, known.links);
          if (!said) return setProblem('That needs a name, or a web address.');
          setTapped(false);
          onChoose(said);
        }}
      >
        <label className="field">
          {label}
          <span className="hint">
            A name, or paste the web address. Orbit keeps the address, so you can go straight back.
          </span>
          <input
            name="from"
            required
            maxLength={LINK_LENGTH}
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.currentTarget.value)}
            // biome-ignore lint/a11y/noAutofocus: it replaces the button just tapped to ask for it
            autoFocus={tapped}
          />
        </label>
        <div className="row">
          <button className="chip" type="submit">
            Save
          </button>
          {first && onEmail && (
            <button className="chip" type="button" onClick={onEmail}>
              From the email
            </button>
          )}
        </div>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        {matching.length > 0 && (
          <fieldset className="row" aria-label="Used before">
            {matching.map((name) => (
              <button
                key={name}
                className="chip"
                type="button"
                onClick={() => {
                  setTapped(false);
                  onChoose({ supplier: name });
                }}
              >
                {name}
              </button>
            ))}
          </fieldset>
        )}
      </form>
    );
  }
  const names = [...(chosen ? [chosen] : []), ...known.names]
    .filter((name, at, all) => all.findIndex((other) => sameName(other, name)) === at)
    .slice(0, MOST_SHOWN);
  const someone = service ? 'Someone else' : 'Somewhere else';
  const other = names.length > 0 ? someone : service ? 'Say who' : 'Say where';
  return (
    <Choices
      label={label}
      options={[
        ...names.map((name) => ({ value: name, label: name })),
        { value: '', label: other },
        ...(onEmail ? [{ value: EMAIL, label: 'From the email' }] : []),
        ...(chosen ? [{ value: null, label: 'Don’t say' }] : []),
      ]}
      chosen={chosen || undefined}
      onChoose={(name) => {
        if (name === '') return setTapped(true);
        if (name === EMAIL) return onEmail?.();
        onChoose(name === null ? null : { supplier: name });
      }}
    />
  );
}

/** The address of where it was ordered. Left empty, it takes back what was said. */
function LinkAsk({
  chosen,
  onChoose,
  onSame,
}: Omit<Ask<string>, 'service'> & { onSame: () => void }) {
  const [problem, setProblem] = useState('');
  return (
    <form
      className="day"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const typed = String(new FormData(event.currentTarget).get('link') ?? '').trim();
        const link = typed ? readSupplier(typed)?.link : null;
        if (link === undefined) return setProblem('That doesn’t look like a web address.');
        setProblem('');
        if (link === (chosen ?? null)) return onSame();
        onChoose(link);
      }}
    >
      <label className="field">
        What is its web address?
        <span className="hint">Orbit keeps it, so you can go straight back next time.</span>
        <input
          name="link"
          inputMode="url"
          autoComplete="off"
          maxLength={LINK_LENGTH}
          defaultValue={chosen ?? ''}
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

/** What it cost. Left empty, it takes back what was said. */
export function PriceAsk({
  label = 'What did it cost?',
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
        {label}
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

const OTHER = 'other';

/** How much it was, next to the usual: one tap, or the amount where there is a size to compare it with. */
export function MuchAsk({
  name,
  different = false,
  usual = { pack: null, packs: null },
  chosen,
  onChoose,
}: Pick<Ask<string>, 'chosen'> & {
  /** What it is about, where nothing around it says. */
  name?: string;
  /** It is known not to be the same. */
  different?: boolean;
  usual?: Usual;
  onChoose: (value: string) => void;
}) {
  const [typing, setTyping] = useState(false);
  const [problem, setProblem] = useState('');
  const said = readMuch(chosen);
  const hint = usual.pack
    ? `Usually ${usual.packs && usual.packs > 1 ? `${usual.packs} × ` : ''}${stop(usual.pack)}`
    : undefined;
  if (!typing) {
    return (
      <Choices
        label={different ? `How much ${name} was it?` : `Was ${name ?? 'it'} as much as usual?`}
        hint={hint}
        options={[
          ...MUCHES.filter(({ value }) => !different || value !== String(USUAL)),
          ...(isSized(usual) ? [{ value: OTHER, label: 'Another amount' }] : []),
        ]}
        chosen={said && (said.words ? OTHER : (chosen ?? undefined))}
        onChoose={(value) => (value === OTHER ? setTyping(true) : onChoose(value))}
      />
    );
  }
  return (
    <form
      className="day"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const typed = String(new FormData(event.currentTarget).get('much') ?? '');
        const much = compare(typed, usual);
        if (!much)
          return setProblem(`That can’t be compared with “${usual.pack}”. Try just a size.`);
        onChoose(muchValue(much));
      }}
    >
      <label className="field">
        {name ? `How much ${name} was it?` : 'How much was it?'}
        <span className="hint">{hint}</span>
        <input
          name="much"
          required
          autoComplete="off"
          maxLength={MUCH_LENGTH}
          defaultValue={said?.words ?? ''}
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

/** Which product an order was, folded away until tapped. */
export const productAsk = (
  { product }: Facts,
  { products = [] }: Known,
  onFact: (fact: SaidFact) => void,
): Asked => ({
  id: 'product',
  fact: 'Product',
  known: product ?? undefined,
  ask: (folded) => (
    <ProductAsk
      label="Which one was it?"
      chosen={product}
      known={products}
      onChoose={(value, code) => {
        folded();
        if (value !== product) onFact({ what: 'product', value, ...(code && { code }) });
      }}
    />
  ),
});

/** How much an order was, folded away until tapped. */
export const muchAsk = (
  { much }: Facts,
  { usual }: Known,
  onFact: (fact: SaidFact) => void,
): Asked => ({
  id: 'much',
  fact: 'Amount',
  known: readMuch(much) && (sentence(muchCompared(much)) || 'The usual'),
  ask: (folded) => (
    <MuchAsk
      usual={usual}
      chosen={much}
      onChoose={(value) => {
        folded();
        if (value !== much) onFact({ what: 'much', value });
      }}
    />
  ),
});

/** Who an order is from, where that is and what it cost, each folded away until tapped. */
export function factAsks(
  facts: Facts,
  kind: string | null,
  known: Known,
  onFact: (fact: SaidFact) => void,
  onEmail?: () => void,
): [from: Asked, link: Asked, cost: Asked] {
  const { supplier, link, price } = facts;
  const service = kind === 'service';
  const say = (folded: () => void) => (said: SaidFact | undefined) => {
    folded();
    if (said) onFact(said);
  };
  return [
    {
      id: 'from',
      fact: service ? 'With' : 'From',
      known: supplier ?? undefined,
      ask: (folded) => (
        <FromAsk
          service={service}
          chosen={supplier}
          known={known}
          onEmail={onEmail}
          onChoose={(value) => say(folded)(supplierFact(facts, value))}
        />
      ),
    },
    {
      id: 'link',
      fact: 'Web address',
      known: link ? siteOf(link) : undefined,
      ask: (folded) => (
        <LinkAsk
          chosen={link}
          onChoose={(value) => {
            const name = supplier ?? (value ? readSupplier(value, known.links)?.supplier : null);
            say(folded)(name ? supplierFact(facts, { supplier: name, link: value }) : undefined);
          }}
          onSame={folded}
        />
      ),
    },
    {
      id: 'cost',
      fact: 'Cost',
      known: typeof price === 'number' ? priceName(price) : undefined,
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
