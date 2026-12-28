import { useState } from 'react';
import type { BackupState, DeviceCode, Household, Person } from '../../shared/src/api.ts';
import { explain, newDeviceCode } from './api.ts';
import { Backup } from './Backup.tsx';
import { Choices } from './Choices.tsx';
import { Devices } from './Devices.tsx';
import { Notifications } from './Notifications.tsx';
import { Sheet } from './Sheet.tsx';

interface Props {
  person: Person;
  households: Household[];
  current?: Household;
  backup?: BackupState;
  /** The release the server is running. */
  version?: string;
  onChoose: (householdId: string) => void;
  onClose: () => void;
}

/** Slides up from the bottom: who is signed in here, and their devices. */
export function PersonSheet({
  person,
  households,
  current,
  backup,
  version,
  onChoose,
  onClose,
}: Props) {
  const [added, setAdded] = useState<DeviceCode>();
  const [problem, setProblem] = useState('');

  async function addDevice() {
    setProblem('');
    try {
      setAdded(await newDeviceCode(person.id));
    } catch (error) {
      setProblem(explain(error));
    }
  }

  const until =
    added &&
    new Date(added.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return (
    <Sheet title={person.name} onClose={onClose}>
      {households.length > 1 ? (
        <Choices
          label="Showing"
          options={households.map((h) => ({ value: h.id, label: h.name }))}
          chosen={current?.id}
          onChoose={onChoose}
        />
      ) : (
        <p>{current?.name}</p>
      )}
      <Notifications personId={person.id} />
      <Devices personId={person.id} />
      {backup && !backup.late && <Backup {...backup} />}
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
      {version && <p className="version">Orbit {version}</p>}
    </Sheet>
  );
}
