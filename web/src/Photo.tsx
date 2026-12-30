import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import { shrink } from './photos.ts';
import { Sheet } from './Sheet.tsx';
import type { Step } from './Steps.tsx';

const AGAIN_MS = 5000;

/** What a picture needs so that, if it can't be loaded now, it is tried until it can. */
function useTrying() {
  const [missing, setMissing] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!missing) return;
    const again = () => setTries((count) => count + 1);
    const timer = setInterval(again, AGAIN_MS);
    addEventListener('online', again);
    return () => {
      clearInterval(timer);
      removeEventListener('online', again);
    };
  }, [missing]);
  const image = {
    hidden: missing,
    onLoad: () => setMissing(false),
    onError: () => setMissing(true),
  };
  return { missing, tries, image };
}

/** Small, beside a name. A tap shows all of it. Nothing at all while this phone hasn't got it. */
export function Photo({ name, src, onSee }: { name: string; src: string; onSee: () => void }) {
  const { missing, tries, image } = useTrying();
  return (
    <button
      className="photo"
      type="button"
      hidden={missing}
      aria-label={`Photo: ${name}`}
      onClick={onSee}
    >
      <img key={tries} src={src} alt="" {...image} />
    </button>
  );
}

function Small({ src }: { src: string }) {
  const { missing, tries, image } = useTrying();
  return (
    <>
      {missing && <strong>Change</strong>}
      <img key={tries} src={src} alt="Change" {...image} />
    </>
  );
}

function Whole({ name, src }: { name: string; src: string }) {
  const { missing, tries, image } = useTrying();
  return (
    <>
      {missing && <p>This phone hasn’t got the photo yet. It needs a connection.</p>}
      <img key={tries} className="whole" src={src} alt={`Photo: ${name}`} {...image} />
    </>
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
  /** Missing for someone who can't change it. */
  onChange?: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet title={name} onClose={onClose}>
      <Whole key={src} name={name} src={src} />
      {onChange && (
        <button className="quiet" type="button" onClick={onChange}>
          Change the photo
        </button>
      )}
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
  known: props.src ? 'change' : undefined,
  quiet: true,
  says: 'It has a Photo',
  adds: 'a Photo',
  picture: props.src && <Small key={props.src} src={props.src} />,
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
      <p role="status">{working && 'Making a small copy…'}</p>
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
