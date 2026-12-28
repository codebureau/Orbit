export interface Compactness {
  compact: boolean;
  onCompact: (compact: boolean) => void;
}

/** Less space for each thing, for going through many. Kept on this device. */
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
