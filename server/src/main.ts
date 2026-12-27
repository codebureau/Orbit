import { buildApp } from './app.ts';
import { newCode } from './codes.ts';
import { readConfig } from './config.ts';
import { openDb } from './db.ts';
import { isSetUp } from './people.ts';

const config = readConfig(process.env);
const db = openDb(config.dataDir);
const setupCode = isSetUp(db) ? undefined : (config.setupCode ?? newCode());
const app = await buildApp({ db, staticDir: config.staticDir, logger: true, setupCode });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    db.close();
    process.exit(0);
  });
}

await app.listen({ host: config.host, port: config.port });
if (setupCode) console.log(`\nOrbit is ready to set up. Setup code: ${setupCode}\n`);
