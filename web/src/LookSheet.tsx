import type { ReactNode } from 'react';
import { Note } from './Note.tsx';
import { Sheet } from './Sheet.tsx';
import { Way } from './Way.tsx';

interface Props {
  name: string;
  /** Its card, as on home. */
  children: ReactNode;
  /** Only if the card leaves it out. */
  note?: string | null;
  onHistory: () => void;
  onClose: () => void;
}

/** One Item or Routine, for someone who can use it but not change it. */
export function LookSheet({ name, children, note, onHistory, onClose }: Props) {
  return (
    <Sheet title={name} onClose={onClose}>
      {children}
      <Note name={name} note={note} />
      <Way onGo={onHistory}>What has happened</Way>
    </Sheet>
  );
}
