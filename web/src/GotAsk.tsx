import type { Item } from '../../shared/src/api.ts';
import type { DateOnly } from '../../shared/src/dates.ts';
import type { Past, SaidFact } from '../../shared/src/past.ts';
import { supplierFact } from '../../shared/src/shops.ts';
import { type Which, whichAsks } from '../../shared/src/usual.ts';
import { InTurn } from './InTurn.tsx';
import { FromAsk, type Known, PriceAsk } from './OrderFacts.tsx';
import { type Said, UsualAsk } from './UsualAsk.tsx';

/** What to ask about something just got, in turn. Only that day: later it is in what has happened. */
export const gotAsks = (
  item: Item,
  one: Past,
  today: DateOnly,
  about: { mayChange: boolean; skipped: string[] },
): string[] =>
  one.got && one.arrivedOn === today
    ? [
        // First, as it is what the next reminder goes by.
        ...whichAsks(item, one, about),
        ...[!one.supplier && 'from', typeof one.price !== 'number' && 'cost'].filter(
          (ask): ask is string => Boolean(ask) && !about.skipped.includes(`${one.id} ${ask}`),
        ),
      ]
    : [];

interface Props {
  item: Item;
  one: Past;
  asks: string[];
  known: Known;
  whose: (code: string) => string | undefined;
  onFact: (fact: SaidFact) => void;
  onSay: (said: Said) => void;
  onSkip: (question: string) => void;
}

/** Whether what was just got was the usual, where from and what it cost, where its card was. Leaving it alone is fine. */
export function GotAsk({ item, one, asks, known, whose, onFact, onSay, onSkip }: Props) {
  const { name, kind } = item;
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
        {question && question !== 'from' && question !== 'cost' ? (
          <UsualAsk
            key={question}
            item={item}
            one={one}
            question={question as Which}
            whose={whose}
            onSay={onSay}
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
