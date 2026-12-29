import type { FormEvent } from 'react';
import { LONGEST_ORDER_DAYS } from '../../shared/src/answers.ts';
import { addDays } from '../../shared/src/dates.ts';

interface Props {
  label: string;
  /** The earliest day that makes sense. */
  from: string;
  /** The latest, if it is in the past. */
  to?: string;
  chosen?: string | null;
  /** It replaces the button just tapped to ask for it. */
  focus?: boolean;
  onChoose: (day: string) => void;
}

/** A question answered with a day, using the phone's own calendar. */
export function DayAsk({ label, from, to, chosen, focus, onChoose }: Props) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const day = String(new FormData(event.currentTarget).get('day') ?? '');
    if (day) onChoose(day);
  }

  return (
    <form className="day" onSubmit={submit}>
      <label className="field">
        {label}
        <input
          name="day"
          type="date"
          required
          // biome-ignore lint/a11y/noAutofocus: only where it replaces what had it
          autoFocus={focus}
          min={from}
          max={to ?? addDays(from, LONGEST_ORDER_DAYS)}
          defaultValue={chosen && chosen >= from ? chosen : ''}
        />
      </label>
      <button className="chip" type="submit">
        Save
      </button>
    </form>
  );
}
