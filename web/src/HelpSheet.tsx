import { useId, useState } from 'react';
import { Glyph } from './Glyph.tsx';
import { helpFor, type Reader } from './help.ts';
import { Sheet } from './Sheet.tsx';
import { useStay } from './stay.ts';

/** What someone might want to do, each opening in place to say how. */
export function HelpSheet({ onClose, ...reader }: Reader & { onClose: () => void }) {
  const [open, setOpen] = useState<string[]>([]);
  const stay = useStay();
  return (
    <Sheet title="How to use Orbit" onClose={onClose}>
      {helpFor(reader).map(({ title, says }) => (
        <Page
          key={title}
          title={title}
          says={says}
          open={open.includes(title)}
          onToggle={(button) => {
            stay(button);
            setOpen(open.includes(title) ? open.filter((one) => one !== title) : [...open, title]);
          }}
        />
      ))}
    </Sheet>
  );
}

interface PageProps {
  title: string;
  says: string[];
  open: boolean;
  onToggle: (button: HTMLElement) => void;
}

function Page({ title, says, open, onToggle }: PageProps) {
  const id = useId();
  return (
    <section className="group" aria-labelledby={id}>
      <h3 className="group-head">
        <button
          className="group-top"
          type="button"
          aria-expanded={open}
          onClick={({ currentTarget }) => onToggle(currentTarget)}
        >
          <span className="group-name" id={id}>
            {title}
          </span>
          <Glyph of="open" />
        </button>
      </h3>
      {open && (
        <div className="help">
          {says.map((one) => (
            <p key={one}>{withNames(one)}</p>
          ))}
        </div>
      )}
    </section>
  );
}

/** What is between stars stands out, as it is what to look for. */
const withNames = (words: string) =>
  words.split('*').map((part, at) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: they never change places
    at % 2 ? <strong key={at}>{part}</strong> : part,
  );
