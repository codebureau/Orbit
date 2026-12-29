/** The whole set. Each always means the same thing: see "Glyphs" in docs/design.md before adding one. */
const PATHS = {
  close: 'M6 6l12 12M18 6L6 18',
  edit: 'M4 20l1-4.5L16 4.5a2.1 2.1 0 0 1 3 3L8.5 19 4 20zM14 6.5l3 3',
  /** More of this, here. It turns over once open. */
  open: 'M6 9.5l6 6 6-6',
  /** Goes somewhere. */
  go: 'M9.5 6l6 6-6 6',
  // What each thing is.
  buy: 'M3 5h3l2 10h10l2-7H6.6M9.5 19.2v.1M17 19.2v.1',
  service: 'M12 11.5a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6zM4.8 20a7.2 7.2 0 0 1 14.4 0',
  once: 'M9 8.5L13 5v14M9 19h8',
  repeats: 'M19 12a7 7 0 1 1-2.2-5.1M17.5 3v4.2h-4.2',
};

/** Never the only thing that says what a button does: the button has a name too. */
export function Glyph({ of }: { of: keyof typeof PATHS }) {
  return (
    <svg className={`glyph ${of}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[of]} />
    </svg>
  );
}
