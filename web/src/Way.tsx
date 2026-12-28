import type { ReactNode } from 'react';
import { Glyph } from './Glyph.tsx';

interface Props {
  children: ReactNode;
  /** What is there, in a few words. */
  hint?: string;
  onGo: () => void;
}

/** The way to somewhere else, rather than something to do here. */
export function Way({ children, hint, onGo }: Props) {
  return (
    <button className="way" type="button" onClick={onGo}>
      {children}
      {hint && <span>{hint}</span>}
      <Glyph of="go" />
    </button>
  );
}
