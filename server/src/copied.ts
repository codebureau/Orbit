// Tells Orbit a backup has been copied to another computer, or that copies have been stopped.
// Run on the server by `deploy backup`: node server/src/copied.ts <backup> | stopped
import { noteCopied } from './backups.ts';
import { readConfig } from './config.ts';

const [name = ''] = process.argv.slice(2);
noteCopied(readConfig(process.env).dataDir, name === 'stopped' ? null : name);
