import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { Answers } from '../../shared/src/answers.ts';
import type { Item } from '../../shared/src/api.ts';
import { type Past, PRODUCT_LENGTH, type SaidFact, stop } from '../../shared/src/past.ts';
import { duration } from '../../shared/src/runningLow.ts';
import { usualWords } from '../../shared/src/supply.ts';
import { gotWords, isOther, newUsual, otherProducts, type Which } from '../../shared/src/usual.ts';
import { Choices } from './Choices.tsx';
import { MuchAsk } from './OrderFacts.tsx';
import { Scan } from './Scan.tsx';
import { ignoreSecondTap } from './taps.ts';

type Setting = { [Q in keyof Answers]: { question: Q; value: Answers[Q] } }[keyof Answers];
/** What is said of what came, and what that changes about the usual, if anything. */
export interface Said {
  facts: SaidFact[];
  answers?: Setting[];
  /** It only says what the usual is called, which has nothing to do with what came. */
  naming?: true;
  /** To show with Undo, where it changes the usual. */
  text?: string;
}

/** Which product it is, in someone's own words: one tap if it has been that before. */
export function ProductAsk({
  label,
  hint,
  chosen,
  known = [],
  focus = false,
  onChoose,
}: {
  label: string;
  hint?: string;
  chosen?: string | null;
  known?: { name: string; code?: string }[];
  /** Whether it takes the place of what was just tapped. */
  focus?: boolean;
  onChoose: (name: string, code?: string) => void;
}) {
  const [typing, setTyping] = useState(known.length === 0);
  if (!typing) {
    return (
      <Choices
        label={label}
        hint={hint}
        options={[
          ...known.slice(0, 4).map(({ name }) => ({ value: name, label: name })),
          { value: '', label: 'Another one' },
        ]}
        chosen={chosen ?? undefined}
        onChoose={(name) => {
          if (!name) {
            ignoreSecondTap();
            return setTyping(true);
          }
          onChoose(name, known.find((one) => one.name === name)?.code);
        }}
      />
    );
  }
  return (
    <form
      className="day"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get('product') ?? '').trim();
        if (name) onChoose(name);
      }}
    >
      <label className="field">
        {label}
        <span className="hint">{hint ?? 'Its brand and name, as on the packet.'}</span>
        <input
          name="product"
          required
          autoComplete="off"
          maxLength={PRODUCT_LENGTH}
          defaultValue={chosen ?? ''}
          // biome-ignore lint/a11y/noAutofocus: it replaces the button just tapped to ask for it
          autoFocus={focus || known.length > 0}
        />
      </label>
      <button className="chip" type="submit">
        Save
      </button>
    </form>
  );
}

/** Its barcode, so that scanning it finds this next time. The camera waits until it is asked for. */
function CodeAsk({
  product,
  onCode,
}: {
  product: string;
  onCode: (code: string) => string | undefined;
}) {
  const [scanning, setScanning] = useState(false);
  const [problem, setProblem] = useState('');
  const [tries, setTries] = useState(0);
  if (!scanning) {
    return (
      <Choices
        label={`Scan the barcode of ${product}?`}
        hint="Then scanning it finds this next time."
        options={[{ value: 'scan', label: 'Scan it' }]}
        onChoose={() => {
          ignoreSecondTap();
          setScanning(true);
        }}
      />
    );
  }
  return (
    <Here about={tries}>
      <Scan
        key={tries}
        onCode={(code) => {
          const wrong = onCode(code);
          setProblem(wrong ?? '');
          if (wrong) setTries(tries + 1);
        }}
      />
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </Here>
  );
}

/** What was just tapped has gone, so carry on from what took its place. */
function Here({ about, children }: { about?: unknown; children: ReactNode }) {
  const place = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each time there is something new here
  useEffect(() => {
    if (document.activeElement === document.body) place.current?.focus({ preventScroll: true });
  }, [about]);
  return (
    <div ref={place} tabIndex={-1} className="next">
      {children}
    </div>
  );
}

/** What to buy from now on, naming the thing where it is only an amount of it. */
export function againWords(item: Item, one: Past) {
  const words = gotWords(item, one);
  if (isOther(item, one)) return words;
  return words === 'this much' ? `this much ${item.name}` : `${words} of ${item.name}`;
}

/** What changes if that is the usual from now on, and what to say of it. */
export function fromNowOn(item: Item, one: Past): Said {
  const to = newUsual(item, one);
  const answers = Object.entries(to).map(
    ([question, value]) => ({ question, value: value ?? null }) as Setting,
  );
  const lasts = to.orderLasts ? `, about ${duration(to.orderLasts)} each` : '';
  return {
    facts: [{ what: 'again', value: 'yes' }],
    answers,
    text: `${item.name}: ${gotWords(item, one)} from now on${lasts}`,
  };
}

/** Whether what came was the usual and, only if it wasn't, what was different. */
export function UsualAsk({
  item,
  one,
  question,
  whose,
  onSay,
}: {
  item: Item;
  one: Past;
  question: Which;
  /** The name of what has that barcode already, if it isn't this. */
  whose: (code: string) => string | undefined;
  onSay: (said: Said) => void;
}) {
  const [different, setDifferent] = useState<'amount' | 'product'>();
  const { name } = item;
  const usual = usualWords(item);
  const hint = usual ? `Usually ${stop(usual)}` : undefined;
  const say = (...facts: SaidFact[]) => onSay({ facts });
  const much = (
    <MuchAsk
      name={name}
      different={different === 'amount'}
      usual={item}
      onChoose={(value) => say({ what: 'much', value })}
    />
  );
  if (different === 'amount') return <Here>{much}</Here>;
  if (question === 'much') return much;
  if (different === 'product') {
    return (
      <Here>
        <ProductAsk
          label={`Which ${name} was it?`}
          known={otherProducts(item)}
          focus
          onChoose={(value, code) => say({ what: 'product', value, ...(code && { code }) })}
        />
      </Here>
    );
  }
  switch (question) {
    case 'usual':
      return (
        <Choices
          label={`Was it your usual ${name}?`}
          hint={hint}
          options={[
            { value: 'yes', label: 'Yes' },
            { value: 'amount', label: 'Different amount' },
            { value: 'product', label: 'Different product' },
          ]}
          onChoose={(value) => {
            if (value !== 'yes') {
              ignoreSecondTap();
              return setDifferent(value === 'amount' ? 'amount' : 'product');
            }
            say(
              { what: 'much', value: '100' },
              ...(item.product
                ? [
                    {
                      what: 'product' as const,
                      value: item.product,
                      ...(item.barcode && { code: item.barcode }),
                    },
                  ]
                : []),
            );
          }}
        />
      );
    case 'code': {
      const product = one.product ?? name;
      return (
        <CodeAsk
          product={product}
          onCode={(code) => {
            const other = whose(code);
            if (other) return `${other} already has that barcode.`;
            if (code === item.barcode) return 'That is the barcode of your usual one.';
            say({ what: 'product', value: product, code });
            return undefined;
          }}
        />
      );
    }
    case 'again':
      return (
        <Choices
          label={`Buy ${againWords(item, one)} from now on?`}
          options={[
            { value: 'yes', label: 'Yes' },
            { value: 'once', label: 'Just this once' },
            { value: 'unsure', label: 'Not sure yet' },
          ]}
          onChoose={(value) =>
            value === 'yes'
              ? onSay(fromNowOn(item, one))
              : say({ what: 'again', value: value === 'once' ? 'once' : 'unsure' })
          }
        />
      );
    case 'name':
      return (
        <ProductAsk
          label={`Which ${name} do you usually buy?`}
          onChoose={(value) =>
            onSay({
              facts: one.product ? [] : [{ what: 'product', value }],
              answers: [{ question: 'product', value }],
              naming: true,
            })
          }
        />
      );
  }
}
