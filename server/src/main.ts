import { buildApp } from './app.ts';
import { backupState, startBackups } from './backups.ts';
import { newCode } from './codes.ts';
import { readConfig } from './config.ts';
import { openDb } from './db.ts';
import { isSetUp } from './people.ts';
import { startForgetting } from './photos.ts';
import { type Send, webSender } from './push.ts';
import { startReminders } from './reminders.ts';

const config = readConfig(process.env);
const db = openDb(config.dataDir);
const setupCode = isSetUp(db) ? undefined : (config.setupCode ?? newCode());
const send: Send = config.push ? webSender(db, config.pushContact) : async () => 'refused';
const { dataDir, staticDir, version, commit } = config;
// A throwaway instance has nothing to keep.
const kept = dataDir !== ':memory:';
const app = await buildApp({
  db,
  staticDir,
  version,
  commit,
  logger: true,
  setupCode,
  send,
  backup: kept ? () => backupState(dataDir, new Date()) : undefined,
});
const stopBackups = kept ? startBackups(dataDir, () => new Date()) : () => undefined;
const stopForgetting = startForgetting(db, () => new Date());
const stopReminders = startReminders(db, () => new Date(), send);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    stopReminders();
    stopForgetting();
    stopBackups();
    await app.close();
    db.close();
    process.exit(0);
  });
}

await app.listen({ host: config.host, port: config.port });
if (setupCode) console.log(`\nOrbit is ready to set up. Setup code: ${setupCode}\n`);
