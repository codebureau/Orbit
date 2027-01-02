import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { Item } from '../../shared/src/api.ts';
import { readBarcode } from '../../shared/src/barcodes.ts';
import { toldApart } from '../../shared/src/pairs.ts';
import { useMayChange } from './mayChange.ts';
import { Sheet } from './Sheet.tsx';
import type { Step } from './Steps.tsx';

/** What a browser that can read barcodes offers. Not all do. */
interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
declare global {
  var BarcodeDetector: { new (options: { formats: string[] }): Detector } | undefined;
}
/** Those on things in shops. */
const FORMATS = ['ean_13', 'ean_8', 'upc_a'];
const LOOK_MS = 150;

const canScan = () => Boolean(globalThis.BarcodeDetector && navigator.mediaDevices?.getUserMedia);

/** Reads what the camera sees until it has been the same twice, so a blur is never believed. */
function useCamera(onCode: (code: string) => void) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(() => !canScan());
  const found = useRef(onCode);
  found.current = onCode;

  useEffect(() => {
    if (failed) return;
    let over = false;
    let stream: MediaStream | undefined;
    const stop = () => {
      over = true;
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
    async function look() {
      const Reader = globalThis.BarcodeDetector;
      const element = video.current;
      if (!Reader || !element) throw new Error('This browser can’t read barcodes');
      const reader = new Reader({ formats: FORMATS });
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 } },
      });
      // Left while the phone was asking whether Orbit may use the camera.
      if (over) return stop();
      element.srcObject = stream;
      await element.play();
      let last: string | undefined;
      while (!over) {
        const seen = await reader.detect(element);
        const code = seen.map(({ rawValue }) => readBarcode(rawValue)).find(Boolean);
        if (over) return;
        if (code && code === last) {
          stop();
          navigator.vibrate?.(60);
          return found.current(code);
        }
        last = code ?? last;
        await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
      }
    }
    look().catch(() => {
      // Closing it interrupts the camera too, which is nothing to mention.
      if (!over) setFailed(true);
      stop();
    });
    return stop;
  }, [failed]);
  return { video, failed };
}

/** Points the camera at a barcode, or takes the number under it. */
export function Scan({ onCode }: { onCode: (code: string) => void }) {
  const { video, failed } = useCamera(onCode);
  const [typing, setTyping] = useState(false);
  const [problem, setProblem] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = readBarcode(new FormData(event.currentTarget).get('barcode'));
    if (!code) return setProblem('That isn’t quite right. Check each number under the bars.');
    onCode(code);
  }

  return (
    <div className="add">
      {!failed && (
        <>
          <p>Hold the barcode in front of the camera.</p>
          <video
            ref={video}
            className="camera"
            muted
            playsInline
            aria-label="What the camera sees"
          />
        </>
      )}
      {failed && canScan() && (
        <p role="status">
          Orbit can’t use the camera. The browser’s settings for this site say why.
        </p>
      )}
      {failed || typing ? (
        <form className="add" onSubmit={submit}>
          <label className="field">
            The number under the bars
            <input name="barcode" inputMode="numeric" required maxLength={20} autoComplete="off" />
          </label>
          <p className="problem" role="alert">
            {problem}
          </p>
          <button className="primary" type="submit">
            Use it
          </button>
        </form>
      ) : (
        <button className="quiet" type="button" onClick={() => setTyping(true)}>
          Type the number instead
        </button>
      )}
    </div>
  );
}

interface SheetProps {
  /** Those that could be what was scanned. */
  items: Item[];
  /** True if it is known. If not, what it is gets asked. */
  onCode: (code: string) => boolean;
  /** What someone says it is: something already here. */
  onPick: (item: Item, code: string) => void;
  /** Or something else. */
  onName: (name: string, code: string) => void;
  onClose: () => void;
}

export function ScanSheet({ items, onCode, onPick, onName, onClose }: SheetProps) {
  const mayChange = useMayChange();
  const [code, setCode] = useState<string>();
  const asking = useRef<HTMLParagraphElement>(null);
  // The camera has gone, so carry on from the question.
  useEffect(() => {
    if (code) asking.current?.focus();
  }, [code]);

  if (!code) {
    return (
      <Sheet title="Scan a barcode" onClose={onClose}>
        <Scan onCode={(read) => onCode(read) || setCode(read)} />
      </Sheet>
    );
  }
  return (
    <Sheet title="What is this?" onClose={onClose}>
      <p ref={asking} tabIndex={-1}>
        {mayChange
          ? 'That barcode is new to Orbit. Say what it is once, and it will know next time.'
          : 'That barcode is new to Orbit. Someone who can change things has to add it, unless it is for something only you see.'}
      </p>
      {items.length > 0 && (
        <div className="row">
          {items.map((item) => (
            <button key={item.id} className="chip" type="button" onClick={() => onPick(item, code)}>
              {toldApart(item)}
            </button>
          ))}
        </div>
      )}
      {mayChange && (
        <form
          className="add"
          onSubmit={(event) => {
            event.preventDefault();
            const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
            if (name) onName(name, code);
          }}
        >
          <label className="field">
            {items.length > 0 ? 'Something else' : 'What is it?'}
            <input name="name" required maxLength={60} autoComplete="off" />
          </label>
          <button className="primary" type="submit">
            Add
          </button>
        </form>
      )}
    </Sheet>
  );
}

interface AskProps {
  barcode?: string | null;
  /** Answers with what is wrong with it, if anything. Null takes it away. */
  onBarcode: (barcode: string | null) => string | undefined;
}

/** Always there to add, and never asked for. */
export const barcodeStep = (props: AskProps): Step => ({
  id: 'barcode',
  fact: 'Barcode',
  known: props.barcode ?? undefined,
  quiet: true,
  says: 'Orbit knows its Barcode',
  adds: 'its Barcode',
  ask: <BarcodeAsk {...props} />,
});

function BarcodeAsk({ barcode, onBarcode }: AskProps) {
  const [problem, setProblem] = useState<string>();
  /** The camera stops at each it reads, so another try starts it again. */
  const [tries, setTries] = useState(0);
  return (
    <>
      <Scan
        key={tries}
        onCode={(code) => {
          const wrong = onBarcode(code);
          setProblem(wrong);
          if (wrong) setTries(tries + 1);
        }}
      />
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {barcode && (
        <button className="quiet" type="button" onClick={() => onBarcode(null)}>
          Take it away
        </button>
      )}
    </>
  );
}
