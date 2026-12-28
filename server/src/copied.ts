// Tells Orbit a backup has been copied to another computer, or that copies have been stopped.
// Run on the server by `deploy backup`: node server/src/copied.ts <backup> [by-hand] | stopped
import { copiesExpected, noteCopied } from './backups.ts';
import { readConfig } from './config.ts';

const [name = '', how] = process.argv.slice(2);
const { dataDir } = readConfig(process.env);
if (how !== 'by-hand' || copiesExpected(dataDir)) {
  noteCopied(dataDir, name === 'stopped' ? null : name, new Date());
}
