import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { type CameRound, oldestOf, regularity } from '../../shared/src/cameRound.ts';
import { dayName } from '../../shared/src/dates.ts';
import {
  type Bought,
  byProduct,
  type GoingBy,
  goBy,
  isOff,
  type Mark,
  partWords,
  productWords,
  roughly,
  type Span,
  type SpentBy,
  spent,
  spentWords,
  type Tick,
  usuallyLasts,
} from '../../shared/src/lookingBack.ts';
import { muchWords } from '../../shared/src/much.ts';
import { priceName, supplierName } from '../../shared/src/past.ts';
import { duration, sentence } from '../../shared/src/runningLow.ts';
import { within } from '../../shared/src/suggest.ts';
import { type Asking, explain, getBought, getCameRound } from './api.ts';
import { Choices } from './Choices.tsx';
import { Sheet } from './Sheet.tsx';
import { useStay } from './stay.ts';

/** What is being looked at, kept while someone goes to put a cost right and comes back. */
export interface Looking {
  by: SpentBy;
  span: Span;
  /** The part that is open. */
  open?: string;
  /** What was last changed here, and what it was. */
  set?: { id: string; to: GoingBy; was: GoingBy };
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
  onPick: (of: Pick<Bought['of'], 'id' | 'name'>) => void;
  /** How long one is set to last. Undefined where nobody says that, or it can't be changed here. */
  setTo: (id: string) => (GoingBy & { product?: string | null }) | undefined;
  onSet: (id: string, to: GoingBy) => void;
  /** Changes when what is recorded may have, so this is looked up again. */
  version: unknown;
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
  setTo,
  onSet,
  version,
  onSync,
  onClose,
}: Props) {
  const [bought, setBought] = useState<Bought[]>();
  const [cameRound, setCameRound] = useState<CameRound[]>([]);
  const [problem, setProblem] = useState('');
  const look = useCallback(async () => {
    try {
      const asking = { personId, householdId };
      const [things, routines] = await Promise.all([getBought(asking), getCameRound(asking)]);
      setBought(things);
      setCameRound(routines);
      setProblem('');
    } catch (error) {
      setProblem(explain(error));
    }
  }, [personId, householdId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: looked up again when something has changed
  useEffect(() => {
    look();
  }, [look, version]);

  const stay = useStay();
  /** All that is known of each thing, however far back is looked at. */
  const each = useMemo(() => {
    const things = new Map<string, Bought[]>();
    for (const one of bought ?? []) {
      const those = things.get(one.of.id);
      if (those) those.push(one);
      else things.set(one.of.id, [one]);
    }
    return things;
  }, [bought]);
  const { by, span, open } = looking;
  const oldest = useMemo(
    () => [oldestOf(cameRound), ...(bought ?? []).map(({ day }) => day)].filter(Boolean).sort()[0],
    [cameRound, bought],
  );
  // Routines are only shown among things.
  const all =
    bought &&
    spent(bought, { by, span, today, topicFor, oldest: by === 'thing' ? oldest : undefined });
  const words = all && spentWords(all);
  const routines = by === 'thing' ? regularity(cameRound, { span, today, oldest }) : [];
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
          {(bought.length > 0 || cameRound.some(({ days }) => days.length > 0)) && (
            <div className="looking">
              <Choices
                label="How far back?"
                options={SPANS}
                chosen={span}
                onChoose={(value) => onLook({ ...looking, span: value, open: undefined })}
              />
              <Choices
                label="By what?"
                options={BY}
                chosen={by}
                onChoose={(value) => onLook({ ...looking, by: value, open: undefined })}
              />
            </div>
          )}
          <p className="came-to" role="status">
            {words}
          </p>
          <div className="things">
            {all.groups.map((group) => {
              const set = by === 'thing' ? setTo(group.key) : undefined;
              const those = (set && each.get(group.key)) || [];
              const lasts = {
                days: usuallyLasts(those, set?.orderLasts, set),
                set: set?.orderLasts,
              };
              const { amount, detail } = partWords(group, by, lasts);
              const isOpen = open === group.key;
              const parts = by === 'thing' ? byProduct(group.those) : [{ those: group.those }];
              return (
                <Fragment key={group.key}>
                  <button
                    className="fact"
                    type="button"
                    aria-expanded={isOpen}
                    onClick={({ currentTarget }) => {
                      stay(currentTarget);
                      onLook({ ...looking, open: isOpen ? undefined : group.key });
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
                      <Marks of={group.marks} ticks={all.ticks} />
                    )}
                    <span className="stands">{detail}</span>
                  </button>
                  {isOpen && set && (
                    <GoBy
                      {...lasts}
                      canUndo={
                        looking.set?.id === group.key &&
                        looking.set.to.orderLasts === set.orderLasts &&
                        looking.set.to.lastedFrom === set.lastedFrom
                      }
                      onGo={(days) => {
                        const to = goBy(those, days, set, today);
                        onLook({ ...looking, set: { id: group.key, to, was: set } });
                        onSet(group.key, to);
                      }}
                      onUndo={() => {
                        if (looking.set) onSet(group.key, looking.set.was);
                        onLook({ ...looking, set: undefined });
                      }}
                    />
                  )}
                  {isOpen &&
                    parts.map(({ product, those: some }) => (
                      <Fragment key={product ?? ''}>
                        {parts.length > 1 && (
                          <p className="of-product">
                            <strong>{product ?? 'No product given'}</strong> {productWords(some)}
                          </p>
                        )}
                        {some.map(
                          ({
                            id,
                            of,
                            day,
                            price,
                            supplier,
                            took,
                            timing,
                            lasted,
                            much,
                            product,
                            kept,
                          }) => (
                            <button
                              className="fact under"
                              type="button"
                              key={id}
                              onClick={() => onPick(of)}
                            >
                              <strong>
                                {by === 'thing' ? sentence(dayName(day, today)) : of.name}
                              </strong>
                              <span className="amount">
                                {price === null ? 'No cost given' : priceName(price)}
                              </span>
                              <span className="stands">
                                {[
                                  by !== 'thing' && sentence(dayName(day, today)),
                                  by !== 'thing' && product,
                                  sentence(muchWords(much)),
                                  by === 'thing' && kept && 'the usual since',
                                  by !== 'supplier' && supplier && supplierName(supplier),
                                  (by === 'thing' || by === 'supplier') &&
                                    took !== undefined &&
                                    `took ${within(took)}`,
                                  by === 'thing' && timing === 'ranOut' && 'ran out first',
                                  by === 'thing' &&
                                    lasted !== undefined &&
                                    `lasted about ${roughly(lasted)}`,
                                ]
                                  .filter(Boolean)
                                  .join(', ')}
                              </span>
                            </button>
                          ),
                        )}
                      </Fragment>
                    ))}
                </Fragment>
              );
            })}
          </div>
          {routines.length > 0 && (
            <section className="things" aria-labelledby="came-round">
              <h3 className="group-head" id="came-round">
                Routines
              </h3>
              {routines.map(({ id, name, words, marks, ticks }) => (
                <button
                  className="fact"
                  type="button"
                  key={id}
                  onClick={() => onPick({ id, name })}
                >
                  <strong>{name}</strong>
                  <Marks of={marks} ticks={ticks} />
                  <span className="stands">{words}</span>
                </button>
              ))}
            </section>
          )}
        </>
      )}
    </Sheet>
  );
}

/** Offers to go by how long one really lasts, where that isn't what Orbit goes by. */
function GoBy({
  days,
  set,
  canUndo,
  onGo,
  onUndo,
}: {
  days?: number;
  set?: number | null;
  /** It was just changed here, and nobody has changed it since. */
  canUndo: boolean;
  onGo: (days: number) => void;
  onUndo: () => void;
}) {
  if (canUndo && set) {
    return (
      <div className="asked" role="status">
        <p>Orbit now goes by {duration(set)}.</p>
        <button className="chip" type="button" onClick={onUndo}>
          Undo
        </button>
      </div>
    );
  }
  if (set === undefined || !days || !isOff(days, set)) return null;
  return (
    <div className="asked">
      <p>
        {set
          ? 'Use how long it really lasts to work out when to order?'
          : `One lasts about ${roughly(days)}. Use that to work out when to order?`}
      </p>
      <button className="chip" type="button" onClick={() => onGo(days)}>
        Go by {duration(days)}
      </button>
    </div>
  );
}

/** When, from left to right, and what it cost by its height. The words and the list say it too. */
function Marks({ of, ticks }: { of: Mark[]; ticks: Tick[] }) {
  return (
    <span className="marks" aria-hidden="true">
      {ticks.map(({ at, label }) => (
        <span key={label} className="tick" style={{ insetInlineStart: `${at * 100}%` }}>
          {label}
        </span>
      ))}
      {of.map(({ at, high }) => (
        <span
          key={at}
          className={high === null ? 'when unsaid' : 'when'}
          style={{
            insetInlineStart: `${at * 100}%`,
            height: high === null ? undefined : `${Math.max(0.12, high) * 100}%`,
          }}
        />
      ))}
    </span>
  );
}
