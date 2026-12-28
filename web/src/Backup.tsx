import type { BackupState } from '../../shared/src/api.ts';
import { dayName, daysFrom, todayIn } from '../../shared/src/dates.ts';

function when(at: string): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = todayIn(zone, new Date());
  const day = todayIn(zone, new Date(at));
  // Dates are shown without a year.
  return daysFrom(day, today) > 180 ? 'over six months ago' : dayName(day, today);
}

/** Whether what has been recorded is safe. Only what may not be is `wrong`, which home says. */
export function Backup({ at, late, copy, wrong }: BackupState & { wrong: boolean }) {
  const said = [
    late === wrong &&
      (!at
        ? 'Orbit can’t find a backup. Check its server.'
        : late
          ? `Orbit was last backed up ${when(at)}. Check its server.`
          : `Backed up ${when(at)}.`),
    copy?.late === wrong &&
      (copy.late
        ? `The newest backup kept off the server was made ${when(copy.at)}. Check the computer that copies them.`
        : `Newest copy off the server: ${when(copy.at)}.`),
  ].filter(Boolean);
  return said.length > 0 && <p className="backup">{said.join(' ')}</p>;
}
