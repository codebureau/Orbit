import type { FormEvent } from 'react';

interface TimeProps {
  label: string;
  chosen?: string | null;
  onChoose: (time: string) => void;
}

/** A question answered with a time, using the phone's own clock. */
export function TimeAsk({ label, chosen, onChoose }: TimeProps) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const time = String(new FormData(event.currentTarget).get('time') ?? '').slice(0, 5);
    if (time) onChoose(time);
  }
  return (
    <form className="day" onSubmit={submit}>
      <label className="field">
        {label}
        <input
          name="time"
          type="time"
          required
          defaultValue={chosen && chosen !== 'never' ? chosen : ''}
        />
      </label>
      <button className="chip" type="submit">
        Save
      </button>
    </form>
  );
}
