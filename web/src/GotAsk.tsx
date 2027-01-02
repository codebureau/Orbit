import type { Item } from '../../shared/src/api.ts';
import type { DateOnly } from '../../shared/src/dates.ts';
import { asksMuch } from '../../shared/src/much.ts';
import type { Past, SaidFact } from '../../shared/src/past.ts';
import { supplierFact } from '../../shared/src/shops.ts';
import { InTurn } from './InTurn.tsx';
import { FromAsk, type Known, MuchAsk, PriceAsk } from './OrderFacts.tsx';

/** What to ask about something just got, in turn. Only that day: later it is in what has happened. */
export const gotAsks = (item: Item, one: Past, today: DateOnly, skipped: string[]): string[] =>
  one.got && one.arrivedOn === today
    ? [
        // First, as it is what the next reminder goes by.
        asksMuch(item) && !one.much && 'much',
        !one.supplier && 'from',
        typeof one.price !== 'number' && 'cost',
      ].filter((ask): ask is string => Boolean(ask) && !skipped.includes(`${one.id} ${ask}`))
    : [];

interface Props {
  item: Item;
  one: Past;
  asks: string[];
  known: Known;
  onFact: (fact: SaidFact) => void;
  onSkip: (question: string) => void;
}

/** How much was just got, where from and what it cost, where its card was. Leaving it alone is fine. */
export function GotAsk({ item: { name, kind }, one, asks, known, onFact, onSkip }: Props) {
  const [question, next] = asks;
  const service = kind === 'service';
  return (
    <div className="card asking">
      <InTurn
        question={question}
        next={next}
        name={name}
        justNow
        onSkip={() => question && onSkip(question)}
      >
        {question === 'much' ? (
          <MuchAsk
            name={name}
            usual={known.usual}
            onChoose={(value) => onFact({ what: 'much', value })}
          />
        ) : question === 'from' ? (
          <FromAsk
            label={service ? `Who was ${name} with?` : `Where did you get ${name}?`}
            service={service}
            folded
            known={known}
            onChoose={(value) => {
              const said = supplierFact(one, value);
              if (said) onFact(said);
            }}
          />
        ) : (
          <PriceAsk
            label={`What did ${name} cost?`}
            onChoose={(value) => onFact({ what: 'price', value })}
            onSame={() => onSkip('cost')}
          />
        )}
      </InTurn>
    </div>
  );
}
