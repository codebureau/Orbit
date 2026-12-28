import { useCallback, useEffect, useState } from 'react';
import { explain, testPush } from './api.ts';
import { pushBlocked, pushIsOn, turnOffPush, turnOnPush } from './push.ts';

/** Notifications for this device: on or off, with a way to try them. */
export function Notifications({ personId }: { personId: string }) {
  const [blocked, setBlocked] = useState(pushBlocked);
  const [on, setOn] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');

  const look = useCallback(() => {
    setSaid('');
    pushIsOn(personId).then(setOn, (error) => setSaid(explain(error)));
  }, [personId]);
  useEffect(() => {
    if (!blocked) look();
  }, [blocked, look]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setSaid('');
    try {
      await work();
    } catch (error) {
      setSaid(explain(error));
    }
    setBusy(false);
  }

  const turnOn = () =>
    run(async () => {
      if (await turnOnPush(personId)) setOn(true);
      else if (pushBlocked()) setBlocked(pushBlocked());
      else setSaid('Your browser needs you to allow them first. Turn on to be asked again.');
    });
  const turnOff = () =>
    run(async () => {
      await turnOffPush(personId);
      setOn(false);
    });
  const test = () =>
    run(async () => {
      const { seconds } = await testPush(personId);
      setSaid(`Lock your phone now. A test will arrive in about ${seconds} seconds.`);
    });

  return (
    <section className="panel" aria-labelledby="notifications-title">
      <h3 id="notifications-title">Notifications on this device</h3>
      {blocked === 'unsupported' && (
        <p>Not available here. Open Orbit over HTTPS, or install it on your phone.</p>
      )}
      {blocked === 'refused' && (
        <p>Your browser is blocking them. Allow notifications for Orbit in its site settings.</p>
      )}
      {!blocked && on === false && (
        <>
          <p>
            A summary at 8am when something needs you, a nudge at 6pm on the last day to act, and
            any time you choose for a Routine.
          </p>
          <button className="chip" type="button" disabled={busy} onClick={turnOn}>
            Turn on
          </button>
        </>
      )}
      {!blocked && on && (
        <>
          <p>
            On: a summary at 8am when something needs you, a nudge at 6pm on the last day, and any
            time you choose for a Routine.
          </p>
          <div className="row">
            <button className="chip" type="button" disabled={busy} onClick={test}>
              Send a test
            </button>
            <button className="quiet" type="button" disabled={busy} onClick={turnOff}>
              Turn off
            </button>
          </div>
        </>
      )}
      <p role="status">{said}</p>
      {!blocked && on === undefined && said && (
        <button className="chip" type="button" onClick={look}>
          Try again
        </button>
      )}
    </section>
  );
}
