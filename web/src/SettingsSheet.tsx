import { useState } from 'react';
import type { BackupState } from '../../shared/src/api.ts';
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

interface Props {
  backup?: BackupState;
  /** The release the server is running. */
  version?: string;
  onClose: () => void;
}

/** How Orbit is, rather than who is signed in: see "Settings" in docs/design.md. */
export function SettingsSheet({ backup, version, onClose }: Props) {
  const [theme, setTheme] = useState<Theme>(
    () => THEMES.find(({ value }) => value === load('theme'))?.value ?? 'device',
  );

  function choose(next: Theme) {
    setTheme(next);
    save('theme', next === 'device' ? undefined : next);
    // web/public/theme.js does the rest.
    dispatchEvent(new CustomEvent('orbit-theme', { detail: next }));
  }

  return (
    <Sheet title="Settings" onClose={onClose}>
      <Choices
        label="Light or dark, on this device"
        options={THEMES}
        chosen={theme}
        onChoose={choose}
      />
      {backup && <Backup {...backup} wrong={false} />}
      {version && <p className="version">Orbit {version}</p>}
    </Sheet>
  );
}
