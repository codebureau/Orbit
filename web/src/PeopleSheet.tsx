import { useCallback, useEffect, useState } from 'react';
import type { Household, People, Person } from '../../shared/src/api.ts';
import {
  type Asking,
  cancelInvitation,
  explain,
  listPeople,
  Refused,
  removePerson,
  setCanChange,
  setCanInvite,
} from './api.ts';
import { Choices } from './Choices.tsx';
import { DOES, InviteSheet } from './InviteSheet.tsx';
import { until } from './invitation.ts';
import { Sheet } from './Sheet.tsx';

interface Props {
  person: Person;
  household: Household;
  onLeft: () => void;
  /** What this Person can do themselves may have changed. */
  onChanged: () => void;
  onClose: () => void;
}

const YES_NO = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
] as const;

const isSignedOut = (error: unknown) =>
  error instanceof Refused && error.reason.error === 'signed_out';

/** Who is in the Household, inviting someone, and leaving. */
export function PeopleSheet({ person, household, onLeft, onChanged, onClose }: Props) {
  const [known, setKnown] = useState<People>();
  /** The name of someone who needs a new code, or '' for someone new. */
  const [inviting, setInviting] = useState<string>();
  /** Whose settings are open. */
  const [open, setOpen] = useState<string>();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [said, setSaid] = useState('');

  const asking: Asking = { personId: person.id, householdId: household.id };
  const { personId, householdId } = asking;
  const look = useCallback(async () => {
    try {
      setKnown(await listPeople({ personId, householdId }));
      setProblem('');
    } catch (error) {
      if (isSignedOut(error)) onLeft();
      setProblem(explain(error));
    }
  }, [personId, householdId, onLeft]);
  useEffect(() => {
    look();
  }, [look]);
  // Someone may have joined while this was open on the other phone.
  useEffect(() => {
    const seen = () => document.visibilityState === 'visible' && look();
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, [look]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setProblem('');
    setSaid('');
    try {
      await work();
    } catch (error) {
      // They have left, though the answer to that was lost, or someone removed them.
      if (isSignedOut(error)) onLeft();
      setProblem(explain(error));
    }
    setBusy(false);
  }

  const remove = ({ id, name }: Person) =>
    run(async () => {
      const left = await removePerson(asking, id);
      if (!left) return onLeft();
      setKnown(left);
      setOpen(undefined);
      setSure(false);
      setSaid(`${name} has been removed, and their devices are signed out.`);
    });

  const you = known?.people.find(({ id }) => id === person.id);

  if (inviting !== undefined) {
    return (
      <InviteSheet
        asking={asking}
        household={household}
        again={inviting || undefined}
        onClose={() => {
          setInviting(undefined);
          look();
        }}
      />
    );
  }

  return (
    <Sheet title={`People in ${household.name}`} onClose={onClose}>
      {known?.people.map((one) => {
        const self = one.id === person.id;
        const opened = open === one.id;
        return (
          <section className="panel" key={one.id} aria-label={one.name}>
            <div className="device">
              <div>
                <strong>{one.name}</strong>
                <p>
                  {[
                    self && 'You',
                    !one.canChange && 'Uses things, but can’t change them',
                    one.canInvite && 'Can invite people',
                    !one.opened && 'Hasn’t opened Orbit yet',
                  ]
                    .filter(Boolean)
                    .join('. ')}
                </p>
              </div>
              {(self || you?.canInvite) && (
                <button
                  className="quiet"
                  type="button"
                  aria-expanded={opened}
                  aria-label={self ? 'Change yours' : `Change ${one.name}’s`}
                  onClick={() => {
                    setOpen(opened ? undefined : one.id);
                    setSure(false);
                    setProblem('');
                  }}
                >
                  Change
                </button>
              )}
            </div>
            {opened && (
              <>
                {!self && !one.opened && (
                  <button className="chip" type="button" onClick={() => setInviting(one.name)}>
                    New code
                  </button>
                )}
                {you?.canInvite && (
                  <Choices
                    {...DOES}
                    label={self ? 'What can you do?' : `What can ${one.name} do?`}
                    chosen={one.canChange ? 'change' : 'use'}
                    onChoose={(value) =>
                      run(async () => {
                        setKnown(await setCanChange(asking, one.id, value === 'change'));
                        if (self) onChanged();
                      })
                    }
                  />
                )}
                {you?.canInvite && (
                  <Choices
                    label="Can invite and remove people"
                    options={YES_NO}
                    chosen={one.canInvite ? 'yes' : 'no'}
                    onChoose={(value) =>
                      run(async () => setKnown(await setCanInvite(asking, one.id, value === 'yes')))
                    }
                  />
                )}
                {/* Asks first, because it can't be undone: they would have to be invited again. */}
                {sure ? (
                  <>
                    <p>
                      {self ? 'You' : one.name} won’t see {household.name} any more. What{' '}
                      {self ? 'you' : 'they'} recorded stays.
                    </p>
                    <div className="row">
                      <button
                        className="chip"
                        type="button"
                        disabled={busy}
                        onClick={() => remove(one)}
                      >
                        {self ? 'Leave' : `Remove ${one.name}`}
                      </button>
                      <button className="quiet" type="button" onClick={() => setSure(false)}>
                        {self ? 'Stay' : 'Keep them'}
                      </button>
                    </div>
                  </>
                ) : (
                  <button className="quiet" type="button" onClick={() => setSure(true)}>
                    {self ? `Leave ${household.name}` : `Remove from ${household.name}`}
                  </button>
                )}
              </>
            )}
          </section>
        );
      })}
      {known?.invited.map((one) => (
        <section className="panel" key={one.id} aria-label={`${one.name}, invited`}>
          <div>
            <strong>{one.name}</strong>
            <p>
              Invited, until {until(one.expiresAt)}
              {!one.canChange && '. Will use things, but can’t change them'}
            </p>
          </div>
          {you?.canInvite && (
            <div className="row">
              <button
                className="chip"
                type="button"
                disabled={busy}
                onClick={() => setInviting(one.name)}
                aria-label={`New code for ${one.name}`}
              >
                New code
              </button>
              <button
                className="quiet"
                type="button"
                disabled={busy}
                aria-label={`Cancel ${one.name}’s invitation`}
                onClick={() => run(async () => setKnown(await cancelInvitation(asking, one.id)))}
              >
                Cancel
              </button>
            </div>
          )}
        </section>
      ))}
      <p role="status">{said}</p>
      <p className="problem" role="alert">
        {problem}
      </p>
      {!known && problem && (
        <button className="chip" type="button" onClick={look}>
          Try again
        </button>
      )}
      {you?.canInvite && (
        <button className="primary" type="button" onClick={() => setInviting('')}>
          Invite someone
        </button>
      )}
    </Sheet>
  );
}
