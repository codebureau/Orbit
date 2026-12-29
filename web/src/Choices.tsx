import { useId } from 'react';

interface Props<T> {
  label: string;
  /** Why it is worth answering. */
  hint?: string;
  options: readonly { value: T; label: string }[];
  chosen?: T | null;
  onChoose: (value: T) => void;
}

/** A question answered with one tap. */
export function Choices<T extends string | number | null>({
  label,
  hint,
  options,
  chosen,
  onChoose,
}: Props<T>) {
  const why = useId();
  return (
    <fieldset className="choices" aria-describedby={hint && why}>
      <legend>{label}</legend>
      {hint && (
        <p className="hint" id={why}>
          {hint}
        </p>
      )}
      <div className="row">
        {options.map((option) => (
          <button
            key={String(option.value)}
            className="chip"
            type="button"
            aria-pressed={chosen === undefined ? undefined : option.value === chosen}
            onClick={() => onChoose(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
