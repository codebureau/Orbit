import { type ComponentProps, Fragment, useEffect, useRef } from 'react';
import type { Item } from '../../shared/src/api.ts';
import type { Clock } from '../../shared/src/dates.ts';
import { found } from '../../shared/src/find.ts';
import { onlyFor } from '../../shared/src/pairs.ts';
import { type Routine, routineStanding } from '../../shared/src/routines.ts';
import { sentence } from '../../shared/src/runningLow.ts';
import { standing } from '../../shared/src/supply.ts';
import { topicOf } from '../../shared/src/topics.ts';
import { typeName, typeOf } from '../../shared/src/types.ts';
import { type Compactness, CompactSwitch } from './Compact.tsx';
import { Emoji } from './Emoji.tsx';
import { useMayChange } from './mayChange.ts';
import { Sheet } from './Sheet.tsx';
import { Sort } from './Sort.tsx';
import { Cue, type Hiding, isAll, Types } from './Types.tsx';
import { Way } from './Way.tsx';

interface Props extends Compactness, Hiding {
  items: Item[];
  routines: Routine[];
  clock: Clock;
  /** What to find something by. */
  words: string;
  onWords: (words: string) => void;
  /** How many of the hidden there are, and how many of those need someone. */
  unseen: { count: number; needing: number; topics: string[] };
  isShown: (thing: Item | Routine) => boolean;
  onTopic: ComponentProps<typeof Sort>['onTopic'];
  /** Who has taken it on, if anyone has. */
  whose: (thing: Item | Routine) => string | undefined;
  /** The one last opened from here. */
  at?: string;
  onPick: (item: Item) => void;
  onPickRoutine: (routine: Routine) => void;
  onHistory: () => void;
  onLookBack: () => void;
  onClose: () => void;
}

/** What Orbit keeps track of, including what needs nothing now. What a Routine uses is under it. */
export function ItemsSheet({
  items,
  routines,
  clock,
  onPick,
  onPickRoutine,
  showing,
  onShow,
  isShown,
  onTopic,
  whose,
  unseen,
  words,
  onWords,
  at,
  compact,
  onCompact,
  onHistory,
  onLookBack,
  onClose,
}: Props) {
  const mayChange = useMayChange();
  // Back from one of them, carry on from there.
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (at) list.current?.querySelector<HTMLElement>(`[data-id="${at}"]`)?.focus();
  }, [at]);

  const because = new Map<string, string | undefined>();
  for (const thing of [...items, ...routines]) {
    const match = found(thing, words, topicOf(thing, { items, routines }));
    if (match) because.set(thing.id, match.because);
  }
  const shows = (thing: Item | Routine) => because.has(thing.id) && isShown(thing);
  const seen = routines.filter(shows);
  const bought = items.filter(shows);
  const finding = words.trim() !== '';
  const count = seen.length + bought.length;
  const pairs = seen.map((routine) => ({ routine, uses: onlyFor(routine, bought, routines) }));
  const paired = new Set(pairs.flatMap(({ uses }) => uses.map(({ id }) => id)));

  const row = (item: Item, under = false) => (
    <button
      key={item.id}
      data-id={item.id}
      className={under ? 'fact under' : 'fact'}
      type="button"
      onClick={() => onPick(item)}
    >
      <strong>
        <Emoji of={item.emoji} />
        {item.name}
      </strong>
      <Cue type={typeOf(item)} name={typeName(item)} whose={whose(item)} />
      <span className="stands">{sentence(standing(item, clock.today))}</span>
      {because.get(item.id) && <span className="because">{because.get(item.id)}</span>}
    </button>
  );

  return (
    <Sheet
      title="Everything"
      aside={<CompactSwitch compact={compact} onCompact={onCompact} />}
      onClose={onClose}
    >
      <div className="field finding">
        <input
          type="search"
          aria-label="Find by name or note"
          placeholder="Find by name or note"
          autoComplete="off"
          enterKeyHint="search"
          maxLength={60}
          value={words}
          onChange={(event) => onWords(event.currentTarget.value)}
          // The keyboard covers what was found.
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        />
      </div>
      <Types showing={showing} onShow={onShow} {...unseen} />
      <p className="found" role="status">
        {finding && foundWords(count, because.size - count)}
      </p>
      {/* Not while someone is looking for something. */}
      {mayChange && !finding && isAll(showing) && (
        <Sort all={{ items, routines }} onTopic={onTopic} />
      )}
      <div className={compact ? 'things compact' : 'things'} ref={list}>
        {bought.filter(({ id }) => !paired.has(id)).map((item) => row(item))}
        {pairs.map(({ routine, uses }) => (
          <Fragment key={routine.id}>
            <button
              data-id={routine.id}
              className="fact"
              type="button"
              onClick={() => onPickRoutine(routine)}
            >
              <strong>
                <Emoji of={routine.emoji} />
                {routine.name}
              </strong>
              <Cue type="repeats" name={typeName(routine)} whose={whose(routine)} />
              <span className="stands">{sentence(routineStanding(routine, clock))}</span>
              {because.get(routine.id) && (
                <span className="because">{because.get(routine.id)}</span>
              )}
            </button>
            {uses.map((item) => row(item, true))}
          </Fragment>
        ))}
      </div>
      <Way onGo={onHistory}>What has happened</Way>
      <Way onGo={onLookBack}>Looking back</Way>
    </Sheet>
  );
}

/** What was found may be of a type that is hidden. */
function foundWords(count: number, hidden: number): string {
  const here = count === 0 ? 'Nothing found' : `${count} found`;
  return hidden > 0 ? `${here}, and ${hidden} more in what is hidden.` : `${here}.`;
}
