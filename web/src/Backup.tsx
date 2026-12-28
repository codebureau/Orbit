import type { BackupState } from '../../shared/src/api.ts';
import { dayName, daysFrom, todayIn } from '../../shared/src/dates.ts';

/** Whether what has been recorded is safe. On the home screen only when it may not be. */
export function Backup({ at, late }: BackupState) {
  if (!at) return <p className="backup">Orbit has never been backed up. Check its server.</p>;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = todayIn(zone, new Date());
  const day = todayIn(zone, new Date(at));
  // Dates are shown without a year.
  const when = daysFrom(day, today) > 180 ? 'over six months ago' : dayName(day, today);
  return (
    <p className="backup">
      {late ? `Orbit was last backed up ${when}. Check its server.` : `Backed up ${when}.`}
    </p>
  );
}
