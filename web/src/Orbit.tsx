/** Orbit's logo, with its moon going round. Shown once at a time, wherever it fits best. */
export function Orbit({ small = false }: { small?: boolean }) {
  return (
    <svg
      className={small ? 'mark' : 'calm-orbit'}
      viewBox={small ? '6 6 108 108' : '0 0 120 120'}
      aria-hidden="true"
    >
      <circle className="ring" cx="60" cy="60" r="44" />
      <circle className="planet" cx="60" cy="60" r="16" />
      <circle className="moon" cx="60" cy="16" r="7" />
    </svg>
  );
}

/** Only seen if it takes a moment, so opening Orbit doesn't flicker. */
export function Loading() {
  return (
    <div className="calm loading">
      <Orbit />
    </div>
  );
}
