// Backs up the database. Run on the server: node server/src/backup.ts
// Exit code 3 means the backup is fine, but the database is too new for this release.
import { readable, takeBackup } from './backups.ts';
import { readConfig } from './config.ts';

const { dataDir } = readConfig(process.env);
const made = takeBackup(dataDir, new Date());
console.log(made ? `Backed up to ${made.name}` : 'Nothing to back up yet');
if (made?.tooNew) {
  console.log(`This release can't read the database. Newest backup it can: ${readable(dataDir)}`);
  process.exitCode = 3;
}
