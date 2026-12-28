import { useCallback, useEffect, useRef, useState } from 'react';
import type { Device } from '../../shared/src/api.ts';
import { dayName, daysFrom, todayIn } from '../../shared/src/dates.ts';
import { explain, listDevices, removeDevice } from './api.ts';

const nameOf = (device: Device) => device.name ?? 'Another device';

function lastSeen({ lastUsedAt, addedAt }: Device): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = todayIn(zone, new Date());
  const day = todayIn(zone, new Date(lastUsedAt ?? addedAt));
  // Dates are shown without a year.
  const when = daysFrom(day, today) > 180 ? 'over six months ago' : dayName(day, today);
  return `${lastUsedAt ? 'Last used' : 'Added'} ${when}`;
}

/** For a button that appears where the one just tapped was, so the keyboard isn't left nowhere. */
const focus = (element: HTMLElement | null) => element?.focus();

/** Everything signed in as this Person, so one that is lost or no longer used can be removed. */
export function Devices({ personId }: { personId: string }) {
  const [devices, setDevices] = useState<Device[]>();
  const [asking, setAsking] = useState<string>();
  const [kept, setKept] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const title = useRef<HTMLHeadingElement>(null);

  const look = useCallback(async () => {
    try {
      setDevices(await listDevices(personId));
      setSaid('');
    } catch (error) {
      setSaid(explain(error));
    }
  }, [personId]);
  useEffect(() => {
    look();
  }, [look]);

  async function remove(device: Device) {
    setBusy(true);
    try {
      let left: Device[];
      try {
        left = await removeDevice(personId, device.id);
      } catch (error) {
        // It may have worked with the answer lost, or been removed from somewhere else.
        left = await listDevices(personId);
        if (left.some(({ id }) => id === device.id)) throw error;
      }
      setDevices(left);
      setSaid(`${nameOf(device)} is signed out.`);
    } catch (error) {
      setSaid(explain(error));
    }
    setAsking(undefined);
    setBusy(false);
    title.current?.focus();
  }

  return (
    <section className="panel" aria-labelledby="devices-title">
      <h3 id="devices-title" ref={title} tabIndex={-1}>
        Your devices
      </h3>
      {devices?.map((device) => {
        const which = `${nameOf(device)}, ${lastSeen(device).toLowerCase()}`;
        return (
          <div className="device" key={device.id}>
            <div>
              <strong>{nameOf(device)}</strong>
              <p>
                {device.current ? 'This device' : lastSeen(device)}
                {device.notified && !device.current && '. Gets notifications'}
              </p>
            </div>
            {!device.current && asking !== device.id && (
              <button
                className="quiet"
                type="button"
                aria-label={`Remove ${which}`}
                ref={kept === device.id ? focus : undefined}
                onClick={() => setAsking(device.id)}
              >
                Remove
              </button>
            )}
            {/* Asks first, because only the device itself can undo it. */}
            {asking === device.id && (
              <div className="row">
                <button
                  className="chip"
                  type="button"
                  aria-label={`Sign it out: ${which}`}
                  ref={focus}
                  disabled={busy}
                  onClick={() => remove(device)}
                >
                  Sign it out
                </button>
                <button
                  className="quiet"
                  type="button"
                  aria-label={`Keep it: ${which}`}
                  onClick={() => {
                    setKept(device.id);
                    setAsking(undefined);
                  }}
                >
                  Keep it
                </button>
              </div>
            )}
          </div>
        );
      })}
      <p role="status">{said}</p>
      {!devices && said && (
        <button className="chip" type="button" onClick={look}>
          Try again
        </button>
      )}
    </section>
  );
}
