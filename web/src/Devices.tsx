import { useEffect, useState } from 'react';
import type { Device } from '../../shared/src/api.ts';
import { dayName, todayIn } from '../../shared/src/dates.ts';
import { explain, listDevices, removeDevice } from './api.ts';

const nameOf = (device: Device) => device.name ?? 'Another device';

function about(device: Device): string {
  if (device.current) return 'This device';
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const day = (at: string) => dayName(todayIn(zone, new Date(at)), todayIn(zone, new Date()));
  const used = device.lastUsedAt
    ? `Last used ${day(device.lastUsedAt)}`
    : `Added ${day(device.addedAt)}`;
  return device.notified ? `${used}. Gets notifications` : used;
}

/** Everything signed in as this Person, so one that is lost or no longer used can be removed. */
export function Devices() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [asking, setAsking] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');

  useEffect(() => {
    listDevices().then(setDevices, (error) => setSaid(explain(error)));
  }, []);

  async function remove(device: Device) {
    setBusy(true);
    try {
      setDevices(await removeDevice(device.id));
      setSaid(`${nameOf(device)} is signed out.`);
    } catch (error) {
      setSaid(explain(error));
    }
    setAsking(undefined);
    setBusy(false);
  }

  return (
    <section className="panel" aria-labelledby="devices-title">
      <h3 id="devices-title">Your devices</h3>
      {devices.map((device) => (
        <div className="device" key={device.id}>
          <div>
            <strong>{nameOf(device)}</strong>
            <p>{about(device)}</p>
          </div>
          {!device.current && asking !== device.id && (
            <button
              className="quiet"
              type="button"
              aria-label={`Remove ${nameOf(device)}`}
              onClick={() => setAsking(device.id)}
            >
              Remove
            </button>
          )}
          {/* Asks first, because only the device itself can undo it. */}
          {asking === device.id && (
            <div className="row">
              <button className="chip" type="button" disabled={busy} onClick={() => remove(device)}>
                Sign it out
              </button>
              <button className="quiet" type="button" onClick={() => setAsking(undefined)}>
                Keep it
              </button>
            </div>
          )}
        </div>
      ))}
      <p role="status">{said}</p>
    </section>
  );
}
