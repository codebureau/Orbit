import type { Yours } from '../../shared/src/history.ts';
import type { Db } from './db.ts';

type Row = Record<string, unknown>;

/** Whether someone else has said something more about it, which would go with it. */
export function isAddedTo(db: Db, personId: string, what: 'low' | 'order', row: Row): boolean {
  const byOther = (column: string) => row[column] !== null && row[column] !== personId;
  // Someone who got it without knowing of the report added nothing to it.
  if (what === 'low') {
    return (row.unaware_got === null && byOther('got_by')) || byOther('lasts_set_by');
  }
  const fact = db
    .prepare('SELECT 1 FROM order_fact WHERE order_id = ? AND value IS NOT NULL AND set_by <> ?')
    .get(String(row.id), personId);
  return byOther('arrived_by') || byOther('expected_set_by') || fact !== undefined;
}

/** Whether someone else had done the same thing, and still says so. */
export const isJoint = (db: Db, recordId: string): boolean =>
  db.prepare('SELECT 1 FROM same_as WHERE real_id = ? AND withdrawn = 0').get(recordId) !==
  undefined;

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
  const alone = (kind: 'low' | 'order') =>
    !isJoint(db, String(row.id)) && !isAddedTo(db, personId, kind, row);
  switch (what) {
    case 'low':
      return by('reported_by') && alone('low') ? ['it'] : [];
    case 'left':
      return by('said_by') ? ['it'] : [];
    case 'order': {
      const whole = by('ordered_by') && alone('order');
      return [
        ...(whole ? (['it'] as const) : []),
        ...(by('ordered_by') ? (['ordered'] as const) : []),
        ...(by('arrived_by') ? (['arrived'] as const) : []),
      ];
    }
  }
}
