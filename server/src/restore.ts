// Puts a backup back. Orbit must be stopped. Use: npm run deploy restore <tag> <backup>
import { restoreBackup } from './backups.ts';
import { readConfig } from './config.ts';

const name = process.argv[2] ?? '';
try {
  restoreBackup(readConfig(process.env).dataDir, name);
  console.log(`Restored ${name}`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
