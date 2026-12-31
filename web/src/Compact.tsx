import { useSyncExternalStore } from 'react';
import { load, save, watch } from './saved.ts';

export interface Compactness {
  compact: boolean;
  onCompact: (compact: boolean) => void;
}

const CHANGED = 'orbit-compact';
const kept = () => load('compact') === true;
/** Still works while Orbit is open if it can't be kept. */
let now = kept();

function listen(changed: () => void) {
  const elsewhere = () => {
    now = kept();
    changed();
  };
  const stop = watch('compact', elsewhere);
  addEventListener(CHANGED, changed);
  return () => {
    stop();
    removeEventListener(CHANGED, changed);
  };
}

/** One choice for home, Everything and What has happened, on this device. */
export function useCompact(): Compactness {
  return {
    compact: useSyncExternalStore(listen, () => now),
    onCompact: (compact) => {
      now = compact;
      save('compact', compact);
      dispatchEvent(new Event(CHANGED));
    },
  };
}

/** Less space for each thing, for going through many. */
export function CompactSwitch({ compact, onCompact }: Compactness) {
  return (
    <button
      className="chip"
      type="button"
      aria-pressed={compact}
      onClick={() => onCompact(!compact)}
    >
      Compact
    </button>
  );
}
