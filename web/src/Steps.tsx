import {
  type FormEvent,
  Fragment,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { sentence } from '../../shared/src/runningLow.ts';
import { Glyph } from './Glyph.tsx';
import { Sheet } from './Sheet.tsx';
import { useStay } from './stay.ts';
import { Way } from './Way.tsx';

/** Something that can be said about an Item or a Routine. `known` is missing until it has been. */
export interface Step {
  id: string;
  fact: string;
  /** What it is about, where `fact` needs an answer after it to make sense. */
  about?: string;
  /** As it would be in the middle of a sentence. */
  known?: string;
  /** Always there to add, and never asked for. */
  quiet?: boolean;
  /** What is known, as a sentence, if `fact` then `known` isn't one. Empty if it isn't worth saying. */
  says?: string;
  /** What could be added, if not `about`, as in "You can add a Note". */
  adds?: string;
  /** Shows what is known, instead of words. */
  picture?: ReactNode;
  ask: ReactNode;
  /** What tapping it says at once while nothing is known, rather than asking something. */
  offer?: { words: string; onSay: () => void };
}

/** Those that belong together, under a name. */
export interface Group {
  title: string;
  steps: Step[];
}

interface Props {
  title: string;
  /** What Orbit will do with the answers so far. */
  plan: string;
  /** Only this one, from somewhere it can be seen. Answering it, or leaving it, goes back there. */
  only?: string;
  /** The one to begin with. The rest follow as usual. */
  first?: string;
  /**
   * `answered` is to be called with each answer, so the next question can follow. They are asked in the
   * order of `ask`, which needn't be the order they are shown in.
   */
  steps: (answered: () => void) => { groups: Group[]; ask: Step[] };
  onHistory: () => void;
  /** Answers with what is wrong with the name, if anything. */
  onRename: (name: string) => string | undefined;
  /** What the server wouldn't accept. */
  problem?: string;
  onRemove: () => void;
  onClose: () => void;
}

/**
 * Setting something up, one question at a time. Each answer is kept as it is given, so it can be left
 * at any point, and what it means shows at the top.
 */
export function Steps({
  title,
  plan,
  only,
  first,
  steps: stepsFor,
  onHistory,
  onRename,
  problem,
  onRemove,
  onClose,
}: Props) {
  const [skipped, setSkipped] = useState<string[]>([]);
  const [changing, setChanging] = useState(only ?? first);
  /** Groups someone opened or closed. The rest are closed, but for the one with the question. */
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  /** The only group to ask about, while someone is looking round it. Empty for none. */
  const [within, setWithin] = useState<string>();
  /** Where the last answer went, so it can still be seen once nothing is left to ask. */
  const [last, setLast] = useState<string>();
  const top = useRef<HTMLParagraphElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const stay = useStay();
  /** Whether the question was opened by its line, which is still there to carry on from. */
  const byHand = useRef(false);

  function answered() {
    if (only) return onClose();
    // Something put right is left showing. Otherwise the next question follows, wherever it is.
    moveOn(changing && step?.known ? groupOf(step) : undefined);
  }
  function moveOn(staying?: string) {
    byHand.current = false;
    setLast(groupOf(step));
    setChosen(staying ? { ...chosen, [staying]: true } : {});
    setWithin(staying);
    setChanging(undefined);
  }
  const { groups: given, ask } = stepsFor(answered);
  const naming: Step = {
    id: 'name',
    fact: 'Called',
    known: title,
    says: '',
    ask: (
      <NameAsk
        name={title}
        onName={(name) => {
          const problem = onRename(name);
          if (!problem) answered();
          return problem;
        }}
      />
    ),
  };
  const groups = given.map((group, at) =>
    at === 0 ? { ...group, steps: [naming, ...group.steps] } : group,
  );
  const steps = groups.flatMap((group) => group.steps);
  const groupOf = (one?: Step) =>
    groups.find((group) => one && group.steps.some(({ id }) => id === one.id))?.title;
  const step: Step | undefined =
    steps.find(({ id }) => id === changing) ??
    ask.find(
      (one) =>
        !one.known &&
        !one.quiet &&
        !skipped.includes(one.id) &&
        (within === undefined || within === groupOf(one)),
    );
  const isOpen = (title: string) => chosen[title] ?? title === (groupOf(step) ?? last);
  const asking = step && (only || isOpen(groupOf(step) ?? '')) ? step : undefined;

  // The button just used has gone, so carry on from the next question, or the top when done.
  const at = asking?.id;
  const was = useRef(at);
  useEffect(() => {
    const next = question.current ?? top.current;
    if (was.current !== at && !byHand.current) {
      next?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: 'start' });
    }
    was.current = at;
    byHand.current = false;
  }, [at]);

  return (
    <Sheet title={title} onClose={onClose}>
      {!only && (
        <p ref={top} role="status" tabIndex={-1}>
          {plan}
        </p>
      )}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {only && step && (
        <div className="panel" ref={question} tabIndex={-1}>
          {step.ask}
          <button className="quiet" type="button" onClick={onClose}>
            Leave it as it is
          </button>
        </div>
      )}
      {!only &&
        groups.map((group) => (
          <Folded
            key={group.title}
            group={group}
            open={isOpen(group.title)}
            onToggle={(button) => {
              stay(button);
              byHand.current = true;
              setChosen({ ...chosen, [group.title]: !isOpen(group.title) });
              // The question already showing stays where it is.
              if (asking || isOpen(group.title)) return;
              setChanging(undefined);
              setWithin(group.title);
            }}
          >
            {group.steps.map((one) => (
              <Fragment key={one.id}>
                <button
                  className="fact"
                  type="button"
                  aria-expanded={one.offer && !one.known ? undefined : one.id === at}
                  onClick={({ currentTarget }) => {
                    stay(currentTarget);
                    if (one.offer && !one.known) {
                      setChosen({ ...chosen, [group.title]: true });
                      return one.offer.onSay();
                    }
                    byHand.current = true;
                    // Kept open, though the question may have been all that opened it.
                    setChosen({ ...chosen, [group.title]: true });
                    setWithin(one.id === at ? '' : group.title);
                    setChanging(one.id === at ? undefined : one.id);
                  }}
                >
                  <span>{one.known ? one.fact : (one.about ?? one.fact)}</span>
                  {one.picture ||
                    (one.known ? (
                      <strong>{sentence(one.known)}</strong>
                    ) : (
                      <span className={one.offer && 'offer'}>{one.offer?.words ?? 'Add'}</span>
                    ))}
                </button>
                {one.id === at && (
                  <div className="asked" ref={question} tabIndex={-1}>
                    {one.ask}
                    <button
                      className="quiet"
                      type="button"
                      onClick={() => {
                        moveOn(changing ? group.title : undefined);
                        setSkipped([...skipped, one.id]);
                      }}
                    >
                      {changing ? 'Leave it as it is' : 'Skip'}
                    </button>
                  </div>
                )}
              </Fragment>
            ))}
          </Folded>
        ))}
      {!only && (
        <>
          <Way onGo={onHistory}>What has happened</Way>
          <button className="quiet" type="button" onClick={onRemove}>
            Remove
          </button>
        </>
      )}
    </Sheet>
  );
}

const list = (words: string[]) =>
  [words.slice(0, -1).join(', '), words.at(-1)].filter(Boolean).join(' and ');
const lower = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

/** What is known, and what could be, in a few words. */
function summary({ steps }: Group): string {
  const known = steps
    .map(({ fact, known, says }) => known && (says ?? `${fact} ${known}`))
    .filter(Boolean)
    .map((words) => `${words}.`);
  const adds = steps
    .filter((one) => !one.known)
    .map(({ fact, about = fact, adds = lower(about) }) => adds);
  return [...known, ...(adds.length > 0 ? [`You can add ${list(adds)}.`] : [])].join(' ');
}

/** A group, which says what is in it until it is opened. */
function Folded({
  group,
  open,
  onToggle,
  children,
}: {
  group: Group;
  open: boolean;
  onToggle: (button: HTMLElement) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="group" aria-labelledby={id}>
      <h3 className="group-head">
        <button
          className="group-top"
          type="button"
          aria-expanded={open}
          aria-labelledby={id}
          aria-describedby={`${id}-says`}
          onClick={({ currentTarget }) => onToggle(currentTarget)}
        >
          <span className="group-name" id={id}>
            {group.title}
          </span>
          <Glyph of="open" />
          {!open && (
            <span className="group-says" id={`${id}-says`}>
              {summary(group)}
            </span>
          )}
        </button>
      </h3>
      {open && <div className="group-in">{children}</div>}
    </section>
  );
}

function NameAsk({ name, onName }: { name: string; onName: (name: string) => string | undefined }) {
  const [problem, setProblem] = useState<string>();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(onName(String(new FormData(event.currentTarget).get('name') ?? '')));
  }
  return (
    <form className="add" onSubmit={submit}>
      <label className="field">
        What should it be called?
        <input name="name" required maxLength={60} autoComplete="off" defaultValue={name} />
      </label>
      <p className="problem" role="alert">
        {problem}
      </p>
      <button className="primary" type="submit">
        Save
      </button>
    </form>
  );
}
