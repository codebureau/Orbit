import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type RouteOptions } from 'fastify';
import type { BackupState } from '../../shared/src/api.ts';
import { registerAuth } from './auth.ts';
import { registerBought } from './bought.ts';
import type { Db } from './db.ts';
import { registerDevices } from './devices.ts';
import { registerFixes } from './fixes.ts';
import { registerHistory } from './history.ts';
import { registerItems } from './items.ts';
import { registerJoining } from './joining.ts';
import { registerJustMe } from './justMe.ts';
import { registerOrders } from './orders.ts';
import { registerPhotos } from './photos.ts';
import type { Send } from './push.ts';
import { registerPush } from './pushRoutes.ts';
import { registerRoutines } from './routines.ts';
import { registerSetup } from './setup.ts';

export interface AppOptions {
  /** Hears of each address as it is added, so a test can check every one. */
  onRoute?: (route: RouteOptions) => void;
  db: Db;
  staticDir?: string;
  /** What /health says is running. */
  version?: string;
  commit?: string;
  logger?: boolean;
  now?: () => Date;
  /** Without one, no notification leaves the server. */
  send?: Send;
  /** Needed to create the first Person. Without one, setup is refused. */
  setupCode?: string;
  /** Missing for an instance that keeps nothing. */
  backup?: () => BackupState;
}

const CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const { db } = options;
  const app = Fastify({
    logger: options.logger ?? false,
    // Refuse a wrong type rather than turning, say, null into 0.
    ajv: { customOptions: { coerceTypes: false } },
  });

  app.addHook('onSend', async (request, reply) => {
    reply.header('Content-Security-Policy', CSP);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    const said = reply.hasHeader('Cache-Control');
    if (request.url.startsWith('/api/') && !said) reply.header('Cache-Control', 'no-store');
  });

  app.get('/health', async () => {
    db.prepare('SELECT 1').get();
    return { status: 'ok', version: options.version ?? 'dev', commit: options.commit ?? '' };
  });

  const now = options.now ?? (() => new Date());
  if (options.onRoute) app.addHook('onRoute', options.onRoute);
  const { setupCode, backup, version } = options;
  registerAuth(app, { db, now, setupCode, backup, version });
  registerDevices(app, { db });
  registerJoining(app, { db, now });
  registerItems(app, { db, now });
  registerOrders(app, { db, now });
  registerSetup(app, { db, now });
  registerPhotos(app, { db, now });
  registerRoutines(app, { db, now });
  registerFixes(app, { db, now });
  registerJustMe(app, { db, now });
  registerHistory(app, { db, now });
  registerBought(app, { db, now });
  registerPush(app, { db, now, send: options.send ?? (async () => 'failed') });

  const root = options.staticDir ? resolve(options.staticDir) : undefined;
  if (root && existsSync(root)) {
    await app.register(fastifyStatic, {
      root,
      cacheControl: false,
      setHeaders(reply, path) {
        // Built assets have a hash in their name, so they never change. Everything else must be
        // rechecked, or a phone could stay on an old version.
        const hashed = /[\\/]assets[\\/]/.test(path);
        reply.header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const wantsPage = request.method === 'GET' && request.headers.accept?.includes('text/html');
    if (root && existsSync(root) && wantsPage && !request.url.startsWith('/api/')) {
      return reply.sendFile('index.html');
    }
    return reply.code(404).send({ error: 'not_found' });
  });

  return app;
}
