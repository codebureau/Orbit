interface Props<T> {
  label: string;
  options: readonly { value: T; label: string }[];
  chosen?: T | null;
  onChoose: (value: T) => void;
}

/** A question answered with one tap. */
export function Choices<T extends string | number | null>({
  label,
  options,
  chosen,
  onChoose,
}: Props<T>) {
  return (
    <fieldset className="choices">
      <legend>{label}</legend>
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
