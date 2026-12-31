import { Fragment, useCallback, useEffect, useState } from 'react';
import { dayName } from '../../shared/src/dates.ts';
import {
  type Bought,
  type Mark,
  partWords,
  type Span,
  type SpentBy,
  spent,
  spentWords,
} from '../../shared/src/lookingBack.ts';
import { priceName, supplierName } from '../../shared/src/past.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { type Asking, explain, getBought } from './api.ts';
import { Choices } from './Choices.tsx';
import { Sheet } from './Sheet.tsx';
import { useStay } from './stay.ts';

/** What is being looked at, kept while someone goes to put a cost right and comes back. */
export interface Looking {
  by: SpentBy;
  span: Span;
  /** The part that is open. */
  open?: string;
}
export const LOOKING: Looking = { by: 'thing', span: 12 };

const BY: { value: SpentBy; label: string }[] = [
  { value: 'thing', label: 'Thing' },
  { value: 'topic', label: 'Topic' },
  { value: 'supplier', label: 'Supplier' },
  { value: 'month', label: 'Month' },
];
const SPANS: { value: Span; label: string }[] = [
  { value: 3, label: '3 months' },
  { value: 12, label: '12 months' },
  { value: null, label: 'All of it' },
];

interface Props {
  asking: Asking;
  today: string;
  looking: Looking;
  onLook: (looking: Looking) => void;
  topicFor: (of: Bought['of']) => string | undefined;
  /** To what has happened to it, where a cost can be said or put right. */
  onPick: (of: Bought['of']) => void;
  onSync: () => Promise<void>;
  onClose: () => void;
}

/** How often things are got, what they cost, and how that is changing. The phone keeps only the last few of each, so it needs a connection. */
export function LookingBackSheet({
  asking: { personId, householdId },
  today,
  looking,
  onLook,
  topicFor,
  onPick,
  onSync,
  onClose,
}: Props) {
  const [bought, setBought] = useState<Bought[]>();
  const [problem, setProblem] = useState('');
  const look = useCallback(async () => {
    try {
      setBought(await getBought({ personId, householdId }));
      setProblem('');
    } catch (error) {
      setProblem(explain(error));
    }
  }, [personId, householdId]);
  useEffect(() => {
    look();
  }, [look]);

  const stay = useStay();
  const { by, span, open } = looking;
  const all = bought && spent(bought, { by, span, today, topicFor });
  const words = all && spentWords(all);
  const most = Math.max(1, ...(all?.groups ?? []).map(({ total }) => total));
  return (
    <Sheet title="Looking back" onClose={onClose}>
      <p className="found" role="status">
        {problem || (all ? '' : 'Looking …')}
      </p>
      {problem && (
        <button className="chip" type="button" onClick={() => onSync().then(look)}>
          Try again
        </button>
      )}
      {all && words && (
        <>
          {bought.length > 0 && (
            <div className="looking">
              <Choices
                label="How far back?"
                options={SPANS}
                chosen={span}
                onChoose={(value) => onLook({ by, span: value })}
              />
              <Choices
                label="By what?"
                options={BY}
                chosen={by}
                onChoose={(value) => onLook({ by: value, span })}
              />
            </div>
          )}
          <p className="came-to" role="status">
            {words}
          </p>
          <div className="things">
            {all.groups.map((group) => {
              const { amount, detail } = partWords(group, by);
              const isOpen = open === group.key;
              return (
                <Fragment key={group.key}>
                  <button
                    className="fact"
                    type="button"
                    aria-expanded={isOpen}
                    onClick={({ currentTarget }) => {
                      stay(currentTarget);
                      onLook({ by, span, open: isOpen ? undefined : group.key });
                    }}
                  >
                    <strong>{group.name}</strong>
                    <span className="amount">{amount}</span>
                    {by === 'month' ? (
                      <span className="share" aria-hidden="true">
                        <span
                          className="share-in"
                          style={{ width: `${(100 * group.total) / most}%` }}
                        />
                      </span>
                    ) : (
                      <Marks of={group.marks} />
                    )}
                    <span className="stands">{detail}</span>
                  </button>
                  {isOpen &&
                    group.those.map(({ id, of, day, price, supplier }) => (
                      <button
                        className="fact under"
                        type="button"
                        key={id}
                        onClick={() => onPick(of)}
                      >
                        <strong>{by === 'thing' ? sentence(dayName(day, today)) : of.name}</strong>
                        <span className="amount">
                          {price === null ? 'No cost given' : priceName(price)}
                        </span>
                        <span className="stands">
                          {[
                            by !== 'thing' && sentence(dayName(day, today)),
                            by !== 'supplier' && supplier && supplierName(supplier),
                          ]
                            .filter(Boolean)
                            .join(', ')}
                        </span>
                      </button>
                    ))}
                </Fragment>
              );
            })}
          </div>
        </>
      )}
    </Sheet>
  );
}

/** When, from left to right, and what it cost by its height. The words and the list say it too. */
function Marks({ of }: { of: Mark[] }) {
  return (
    <span className="marks" aria-hidden="true">
      {of.map(({ at, high }) => (
        <span
          key={at}
          className={high === null ? 'mark unsaid' : 'mark'}
          style={{
            insetInlineStart: `${at * 100}%`,
            height: high === null ? undefined : `${Math.max(0.12, high) * 100}%`,
          }}
        />
      ))}
    </span>
  );
}
