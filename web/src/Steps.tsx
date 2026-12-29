import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Sheet } from './Sheet.tsx';
import { Way } from './Way.tsx';

/** Something that can be said about an Item or a Routine. `known` is missing until it has been. */
export interface Step {
  id: string;
  fact: string;
  /** What it is about, where `fact` needs an answer after it to make sense. */
  about?: string;
  known?: string;
  /** Shows what is known, instead of words. */
  picture?: ReactNode;
  ask: ReactNode;
}

interface Props {
  title: string;
  /** What Orbit will do with the answers so far. */
  plan: string;
  /** Only this one, from somewhere it can be seen. Answering it, or leaving it, goes back there. */
  only?: string;
  /** The one to begin with. The rest follow as usual. */
  first?: string;
  /** `answered` is to be called with each answer, so the next question can follow. */
  steps: (answered: () => void) => Step[];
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
  const top = useRef<HTMLParagraphElement>(null);
  const question = useRef<HTMLDivElement>(null);

  const steps: Step[] = [
    ...stepsFor(only ? onClose : () => setChanging(undefined)),
    {
      id: 'name',
      fact: 'Called',
      known: title,
      ask: (
        <NameAsk
          name={title}
          onName={(name) => {
            const problem = onRename(name);
            if (!problem) setChanging(undefined);
            return problem;
          }}
        />
      ),
    },
  ];
  const step =
    steps.find(({ id }) => id === changing) ??
    steps.find(({ id, known }) => !known && !skipped.includes(id));

  /** Still to be asked, so nobody has to go through the rest to find one. */
  const rest = steps.filter(({ id, known }) => id !== step?.id && !known && !skipped.includes(id));

  // The button just used has gone, so carry on from the next question, or the top when done.
  const at = step?.id;
  const was = useRef(at);
  useEffect(() => {
    const next = question.current ?? top.current;
    if (was.current !== at) {
      next?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: 'start' });
    }
    was.current = at;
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
      {step && (
        <div className="panel" key={step.id} ref={question} tabIndex={-1}>
          {step.ask}
          <button
            className="quiet"
            type="button"
            onClick={() => {
              if (only) return onClose();
              setChanging(undefined);
              if (!changing) setSkipped([...skipped, step.id]);
            }}
          >
            {changing ? 'Leave it as it is' : 'Skip'}
          </button>
        </div>
      )}
      {!only && rest.length > 0 && (
        <fieldset className="choices">
          <legend>You can also say</legend>
          <div className="row">
            {rest.map(({ id, fact, about = fact }) => (
              <button key={id} className="chip" type="button" onClick={() => setChanging(id)}>
                {about}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {steps
        .filter(({ id, known }) => !only && id !== at && (known || skipped.includes(id)))
        .map(({ id, fact, known, picture }) => (
          <button key={id} className="fact" type="button" onClick={() => setChanging(id)}>
            <span>{fact}</span>
            {picture || <strong>{known ?? 'Not said yet'}</strong>}
          </button>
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
