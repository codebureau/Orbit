import { useState } from 'react';
import type { BackupState, Household } from '../../shared/src/api.ts';
import { explain, setHearsOthers } from './api.ts';
import { Backup } from './Backup.tsx';
import { Choices } from './Choices.tsx';
import { Sheet } from './Sheet.tsx';
import { load, save } from './saved.ts';

const THEMES = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'device', label: 'Same as this device' },
] as const;
type Theme = (typeof THEMES)[number]['value'];

const OTHERS = [
  { value: 'yes', label: 'Tell me' },
  { value: 'no', label: 'Don’t tell me' },
] as const;

interface Props {
  personId: string;
  household?: Household;
  /** So what was just chosen shows. */
  onChanged: () => Promise<void>;
  backup?: BackupState;
  /** The release the server is running. */
  version?: string;
  onClose: () => void;
}

/** How Orbit is, rather than who is signed in: see "Settings" in docs/design.md. */
export function SettingsSheet({ personId, household, onChanged, backup, version, onClose }: Props) {
  const [problem, setProblem] = useState('');
  const [theme, setTheme] = useState<Theme>(
    () => THEMES.find(({ value }) => value === load('theme'))?.value ?? 'device',
  );

  function choose(next: Theme) {
    setTheme(next);
    save('theme', next === 'device' ? undefined : next);
    // web/public/theme.js does the rest.
    dispatchEvent(new CustomEvent('orbit-theme', { detail: next }));
  }

  async function hear(value: boolean) {
    if (!household) return;
    setProblem('');
    try {
      await setHearsOthers({ personId, householdId: household.id }, value);
      await onChanged();
    } catch (error) {
      setProblem(explain(error));
    }
  }

  return (
    <Sheet title="Settings" onClose={onClose}>
      <Choices
        label="Light or dark, on this device"
        options={THEMES}
        chosen={theme}
        onChoose={choose}
      />
      {/* Missing if nobody else is here. */}
      {household?.hearsOthers !== undefined && (
        <>
          <Choices
            label="When someone else is doing something and its last day comes, on all your devices"
            options={OTHERS}
            chosen={household.hearsOthers ? 'yes' : 'no'}
            onChoose={(value) => hear(value === 'yes')}
          />
          <p className="problem" role="alert">
            {problem}
          </p>
        </>
      )}
      {backup && <Backup {...backup} wrong={false} />}
      {version && <p className="version">Orbit {version}</p>}
    </Sheet>
  );
}
