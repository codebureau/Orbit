import { type FormEvent, useCallback, useEffect, useState } from 'react';
import type { Household, Invitation } from '../../shared/src/api.ts';
import { type Asking, explain, invite } from './api.ts';
import { Choices } from './Choices.tsx';
import { invitationLink, until } from './invitation.ts';
import { QrCode } from './QrCode.tsx';
import { Sheet } from './Sheet.tsx';

interface Props {
  asking: Asking;
  household: Household;
  /** Someone already invited, who needs a new code. */
  again?: string;
  onClose: () => void;
}

/** What someone can do in a Household. */
export const DOES = {
  hint: 'Using things is saying they are running low, ordered, here or done. Changing them is adding, editing and removing.',
  options: [
    { value: 'change', label: 'Use and change things' },
    { value: 'use', label: 'Only use things' },
  ],
} as const;

/** What someone sees in a Household. */
export const SEES = {
  hint: 'What is shared is what you share with them, by itself or with its Topic, and what is theirs to do.',
  options: [
    { value: 'all', label: 'Everything' },
    { value: 'some', label: 'Only what’s shared' },
  ],
} as const;

/** Inviting one person: who it is, what they see and can do, then a code for their phone. */
export function InviteSheet({ asking, household, again, onClose }: Props) {
  const [made, setMade] = useState<Invitation>();
  const [does, setDoes] = useState<'use' | 'change'>('change');
  const [sees, setSees] = useState<'all' | 'some'>('all');
  const [busy, setBusy] = useState(again !== undefined);
  const [problem, setProblem] = useState('');
  const [said, setSaid] = useState('');
  const { personId, householdId } = asking;

  const ask = useCallback(
    async (name: string, may?: { canChange: boolean; seesAll: boolean }) => {
      setBusy(true);
      setProblem('');
      try {
        setMade(await invite({ personId, householdId }, name, may));
      } catch (error) {
        setProblem(explain(error));
      }
      setBusy(false);
    },
    [personId, householdId],
  );
  useEffect(() => {
    if (again) ask(again);
  }, [again, ask]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    if (name) ask(name, { canChange: does === 'change', seesAll: sees === 'all' });
  }

  async function send({ name, code }: Invitation) {
    const url = invitationLink(code);
    const text = `${name}, join ${household.name} in Orbit`;
    try {
      if (navigator.share) return await navigator.share({ text, url });
      await navigator.clipboard.writeText(url);
      setSaid('Copied. Send it to them however you like.');
    } catch (error) {
      // They changed their mind.
      if ((error as Error).name === 'AbortError') return;
      setSaid('That didn’t work here. Tell them the code instead.');
    }
  }

  return (
    <Sheet title={made ? `${made.name}’s invitation` : 'Invite someone'} onClose={onClose}>
      {made ? (
        <>
          <p>
            {made.name}’s phone needs to be on your VPN first, such as Tailscale. Then scan this
            with its camera.
          </p>
          <div className="new-code">
            <QrCode text={invitationLink(made.code)} label={`Invitation for ${made.name}`} />
            <p>Or open Orbit there and type</p>
            <strong className="code">{made.code}</strong>
            <p>Works once, until {until(made.expiresAt)}.</p>
          </div>
          <button className="primary" type="button" onClick={() => send(made)}>
            Send it
          </button>
          <p role="status">{said}</p>
        </>
      ) : (
        <form className="add" onSubmit={submit}>
          <label className="field">
            What are they called?
            <input
              name="name"
              required
              maxLength={60}
              defaultValue={again}
              autoComplete="off"
              autoCapitalize="words"
              data-first={again ? undefined : ''}
            />
          </label>
          <Choices {...SEES} label="What do they see?" chosen={sees} onChoose={setSees} />
          <Choices {...DOES} label="What can they do?" chosen={does} onChoose={setDoes} />
          <p className="hint">
            They get their own reminders. Nobody sees what someone else marked Just me. You can
            change these later.
          </p>
          <p className="problem" role="alert">
            {problem}
          </p>
          <button className="primary" type="submit" disabled={busy}>
            Invite
          </button>
        </form>
      )}
    </Sheet>
  );
}
