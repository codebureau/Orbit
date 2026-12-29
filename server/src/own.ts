import type { Yours } from '../../shared/src/history.ts';
import type { Db } from './db.ts';

type Row = Record<string, unknown>;

/**
 * Which parts of a record this Person made themselves. Someone who can use things but not change them
 * can put right only those. `it` is the whole of it: nobody else has said or added to it.
 */
export function yoursOf(
  db: Db,
  personId: string,
  what: 'low' | 'order' | 'left',
  row: Row,
): Yours[] {
  const by = (column: string) => row[column] === personId;
  const nobodyElse = (column: string) => row[column] === null || by(column);
  const alone = () =>
    !db.prepare('SELECT 1 FROM same_as WHERE real_id = ? AND withdrawn = 0').get(String(row.id));
  switch (what) {
    case 'low':
      return by('reported_by') && nobodyElse('got_by') && alone() ? ['it'] : [];
    case 'left':
      return by('said_by') ? ['it'] : [];
    case 'order': {
      const whole = by('ordered_by') && nobodyElse('arrived_by') && alone();
      return [
        ...(whole ? (['it'] as const) : []),
        ...(by('ordered_by') ? (['ordered'] as const) : []),
        ...(by('arrived_by') ? (['arrived'] as const) : []),
      ];
    }
  }
}
