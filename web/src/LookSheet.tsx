import type { ReactNode } from 'react';
import type { Item } from '../../shared/src/api.ts';
import { Choices } from './Choices.tsx';
import { CountAsk, type Counting } from './counting.tsx';
import { Note } from './Note.tsx';
import { LEFT_LABEL, leftChoices, NONE_LEFT } from './questions.ts';
import { Sheet } from './Sheet.tsx';
import { Way } from './Way.tsx';

interface Props {
  name: string;
  /** Its card, as on home. */
  children: ReactNode;
  /** Why something they had just tried here was refused. */
  problem?: string;
  /** Only if the card leaves it out. */
  note?: string | null;
  onHistory: () => void;
  onClose: () => void;
}

/** One Item or Routine, for someone who can use it but not change it. */
export function LookSheet({ name, children, problem, note, onHistory, onClose }: Props) {
  return (
    <Sheet title={name} onClose={onClose}>
      <p className="problem" role="alert">
        {problem}
      </p>
      {children}
      <Note name={name} note={note} />
      <Way onGo={onHistory}>What has happened</Way>
    </Sheet>
  );
}

export type Left =
  Extract<Counting, { kind: 'count' }> | { kind: 'left'; checkId: string; days: number };

/** How much there is of something nobody has said is Running low, where its size or number is known. */
export function LeftAsk({ item, onSay }: { item: Item; onSay: (change: Left) => void }) {
  if (item.uses?.length) return <CountAsk item={item} onCount={onSay} />;
  if (!item.orderLasts) return null;
  return (
    <Choices
      label={LEFT_LABEL}
      options={[...leftChoices(item.orderLasts), NONE_LEFT]}
      onChoose={(days) => onSay({ kind: 'left', checkId: crypto.randomUUID(), days })}
    />
  );
}
