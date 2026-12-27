import { useEffect, useRef, useState } from 'react';
import type { DeviceCode, Household, Person } from '../../shared/src/api.ts';
import { explain, newDeviceCode } from './api.ts';

interface Props {
  person: Person;
  households: Household[];
  onClose: () => void;
}

/** Slides up from the bottom: who is signed in here, and how to add another device. */
export function PersonSheet({ person, households, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [added, setAdded] = useState<DeviceCode>();
  const [problem, setProblem] = useState('');

  useEffect(() => dialog.current?.showModal(), []);

  async function addDevice() {
    setProblem('');
    try {
      setAdded(await newDeviceCode());
    } catch (error) {
      setProblem(explain(error));
    }
  }

  const until =
    added &&
    new Date(added.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return (
    <dialog ref={dialog} className="sheet" aria-labelledby="sheet-title" onClose={onClose}>
      <h2 id="sheet-title">{person.name}</h2>
      <p>{households.map((household) => household.name).join(', ')}</p>
      {added && (
        <div className="new-code" role="status">
          <p>Open Orbit on the other device and type this code.</p>
          <strong className="code">{added.code}</strong>
          <p>Works once, until {until}.</p>
        </div>
      )}
      <p className="problem" role="alert">
        {problem}
      </p>
      <button className="primary" type="button" onClick={addDevice}>
        {added ? 'Get a new code' : 'Add a device'}
      </button>
      <button className="quiet" type="button" onClick={() => dialog.current?.close()}>
        Close
      </button>
    </dialog>
  );
}
