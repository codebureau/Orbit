import { buildApp } from './app.ts';
import { readConfig } from './config.ts';
import { openDb } from './db.ts';

const config = readConfig(process.env);
const db = openDb(config.dataDir);
const app = await buildApp({ db, staticDir: config.staticDir, logger: true });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    db.close();
    process.exit(0);
  });
}

await app.listen({ host: config.host, port: config.port });
