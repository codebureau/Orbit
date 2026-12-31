import { useState } from 'react';
import type { BackupState, Household } from '../../shared/src/api.ts';
import { explain, setHears } from './api.ts';
import { Backup } from './Backup.tsx';
import { Choices } from './Choices.tsx';
import { useCompact } from './Compact.tsx';
import { Sheet } from './Sheet.tsx';
import { load, save } from './saved.ts';

const THEMES = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'device', label: 'Same as this device' },
] as const;
const ROOM = [
  { value: 'roomy', label: 'Roomy' },
  { value: 'compact', label: 'Compact' },
] as const;
type Theme = (typeof THEMES)[number]['value'];

/** What there is to be told of other people: the switch, and what it was. */
const ABOUT_OTHERS = [
  { what: 'given', now: 'hearsGiven', label: 'Gives me something to do' },
  { what: 'dealt', now: 'hearsDealt', label: 'Deals with what needed me' },
  { what: 'others', now: 'hearsOthers', label: 'Leaves something to its last day' },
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
  const { compact, onCompact } = useCompact();
  const [theme, setTheme] = useState<Theme>(
    () => THEMES.find(({ value }) => value === load('theme'))?.value ?? 'device',
  );

  function choose(next: Theme) {
    setTheme(next);
    save('theme', next === 'device' ? undefined : next);
    // web/public/theme.js does the rest.
    dispatchEvent(new CustomEvent('orbit-theme', { detail: next }));
  }

  async function hear(what: (typeof ABOUT_OTHERS)[number]['what'], value: boolean) {
    if (!household) return;
    setProblem('');
    try {
      await setHears({ personId, householdId: household.id }, what, value);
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
      <Choices
        label="How much to fit in, on this device"
        options={ROOM}
        chosen={compact ? 'compact' : 'roomy'}
        onChoose={(room) => onCompact(room === 'compact')}
      />
      {/* Missing if nobody else is here. */}
      {household?.hearsOthers !== undefined && (
        <>
          <fieldset className="choices several">
            <legend>Tell me, on all my devices, when someone else</legend>
            <div className="row">
              {ABOUT_OTHERS.map(({ what, now, label }) => (
                <button
                  key={what}
                  className="chip"
                  type="button"
                  aria-pressed={household[now]}
                  onClick={() => hear(what, !household[now])}
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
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
