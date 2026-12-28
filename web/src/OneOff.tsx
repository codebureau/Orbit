import { addDays } from '../../shared/src/dates.ts';
import { Choices } from './Choices.tsx';
import { DayAsk } from './DayAsk.tsx';

interface Props {
  today: string;
  /** A day, or "any". */
  chosen: string | null;
  onChoose: (by: string) => void;
}

/** When a one-off needs doing by. Any day at all is as good an answer as a date. */
export function ByAsk({ today, chosen, onChoose }: Props) {
  return (
    <>
      <Choices
        label="When does it need doing by?"
        options={[
          { value: 'any', label: 'When I have time' },
          { value: addDays(today, 7), label: 'In a week' },
          { value: addDays(today, 30), label: 'In a month' },
        ]}
        chosen={chosen}
        onChoose={onChoose}
      />
      <DayAsk
        label="Or by this day"
        from={today}
        chosen={chosen === 'any' ? null : chosen}
        onChoose={onChoose}
      />
    </>
  );
}
