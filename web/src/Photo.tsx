import { type ChangeEvent, useRef, useState } from 'react';
import { shrink } from './photos.ts';
import { Sheet } from './Sheet.tsx';
import type { Step } from './Steps.tsx';

/** Small, beside a name. A tap shows all of it. Nothing at all if this phone hasn't got it. */
export function Photo({ name, src, onSee }: { name: string; src: string; onSee: () => void }) {
  const [missing, setMissing] = useState(false);
  if (missing) return null;
  return (
    <button className="photo" type="button" aria-label={`Photo: ${name}`} onClick={onSee}>
      <img src={src} alt="" onError={() => setMissing(true)} />
    </button>
  );
}

function Whole({ name, src }: { name: string; src: string }) {
  const [missing, setMissing] = useState(false);
  if (missing) return <p>This phone hasn’t got the photo yet. It needs a connection.</p>;
  return (
    <img className="whole" src={src} alt={`Photo: ${name}`} onError={() => setMissing(true)} />
  );
}

export function PhotoSheet({
  name,
  src,
  onChange,
  onClose,
}: {
  name: string;
  src: string;
  onChange: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet title={name} onClose={onClose}>
      <Whole name={name} src={src} />
      <button className="quiet" type="button" onClick={onChange}>
        Change the photo
      </button>
    </Sheet>
  );
}

interface AskProps {
  name: string;
  /** The one it has. */
  src?: string;
  /** A small copy, or null to take away the one it has. */
  onPhoto: (data: string | null) => void;
}

/** Always there to add, and never asked for. */
export const photoStep = (props: AskProps): Step => ({
  id: 'photo',
  fact: 'Photo',
  known: props.src ? 'Change' : 'Add',
  picture: props.src && <img src={props.src} alt="Change" />,
  ask: <PhotoAsk {...props} />,
});

function PhotoAsk({ name, src, onPhoto }: AskProps) {
  const [state, setState] = useState<'working' | 'failed'>();
  const camera = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  // Anything else would only offer the same files twice.
  const [hasCamera] = useState(() => matchMedia('(pointer: coarse)').matches);

  async function picked({ currentTarget: input }: ChangeEvent<HTMLInputElement>) {
    const [file] = input.files ?? [];
    if (!file) return;
    setState('working');
    const data = await shrink(file).catch(() => undefined);
    // So the same one can be tried again.
    input.value = '';
    // Left meanwhile, so it is no longer wanted.
    if (!input.isConnected) return;
    setState(data ? undefined : 'failed');
    if (data) onPhoto(data);
  }

  const working = state === 'working';
  return (
    <div className="add">
      <p className="ask">
        {src ? 'Use a different photo?' : 'What does it look like?'}
        <span className="hint">
          Such as the label, to find the right one in a shop. Only a small copy is kept, without
          where it was taken.
        </span>
      </p>
      {src && <Whole key={src} name={name} src={src} />}
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="Take a photo"
        hidden
        onChange={picked}
      />
      <input
        ref={files}
        type="file"
        accept="image/*"
        aria-label="Choose a photo"
        hidden
        onChange={picked}
      />
      <p className="problem" role="alert">
        {state === 'failed' && 'That can’t be used as a photo. Try another.'}
      </p>
      <div className="row">
        {hasCamera && (
          <button
            className="primary"
            type="button"
            disabled={working}
            onClick={() => camera.current?.click()}
          >
            Take a photo
          </button>
        )}
        <button
          className={hasCamera ? 'chip' : 'primary'}
          type="button"
          disabled={working}
          onClick={() => files.current?.click()}
        >
          Choose one
        </button>
        {src && (
          <button className="quiet" type="button" onClick={() => onPhoto(null)}>
            Take it away
          </button>
        )}
      </div>
    </div>
  );
}
