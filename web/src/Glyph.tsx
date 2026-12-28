/** The whole set. Each always means the same thing: see "Glyphs" in docs/design.md before adding one. */
const PATHS = {
  close: 'M6 6l12 12M18 6L6 18',
  edit: 'M4 20l1-4.5L16 4.5a2.1 2.1 0 0 1 3 3L8.5 19 4 20zM14 6.5l3 3',
  /** More of this, here. It turns over once open. */
  open: 'M6 9.5l6 6 6-6',
  /** Goes somewhere. */
  go: 'M9.5 6l6 6-6 6',
};

/** Never the only thing that says what a button does: the button has a name too. */
export function Glyph({ of }: { of: keyof typeof PATHS }) {
  return (
    <svg className={`glyph ${of}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[of]} />
    </svg>
  );
}
