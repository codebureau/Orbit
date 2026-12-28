import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ApiError, PushState } from '../../shared/src/api.ts';
import { body, text } from './auth.ts';
import type { Db } from './db.ts';
import { isPushService, pushKeys, type Send } from './push.ts';
import { forgetPhone, isGone, remindLater } from './reminders.ts';

export const TEST_DELAY_MS = 10_000;

/** The phone's keys are always these lengths, in base64url. */
const key = (length: number) => ({ type: 'string', pattern: `^[\\w-]{${length}}={0,2}$` });

interface Options {
  db: Db;
  now: () => Date;
  send: Send;
}

/** Turning notifications on and off for the device asking, trying them, and putting one off. */
export function registerPush(app: FastifyInstance, { db, now, send }: Options): void {
  const mine = (request: FastifyRequest) =>
    db.prepare('SELECT * FROM push_device WHERE device_id = ?').get(request.deviceId);

  app.get('/api/push', async (request): Promise<PushState> => {
    const endpoint = mine(request)?.endpoint;
    return {
      publicKey: pushKeys(db).publicKey,
      endpoint: endpoint === undefined ? null : String(endpoint),
    };
  });

  app.put<{ Body: { endpoint: string; p256dh: string; auth: string } }>(
    '/api/push',
    { schema: body({ endpoint: text(2000), p256dh: key(87), auth: key(22) }) },
    (request, reply) => {
      const { endpoint, p256dh, auth } = request.body;
      if (!isPushService(endpoint)) {
        return reply.code(400).send({ error: 'unknown_push_service' } satisfies ApiError);
      }
      // Also replaces the same phone's earlier sign-in, which may have been someone else's.
      db.prepare(
        `INSERT OR REPLACE INTO push_device (device_id, endpoint, p256dh, auth, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(request.deviceId, endpoint, p256dh, auth, now().toISOString());
      reply.code(204).send();
    },
  );

  app.delete('/api/push', (request, reply) => {
    db.prepare('DELETE FROM push_device WHERE device_id = ?').run(request.deviceId);
    reply.code(204).send();
  });

  /** Waits a little, so there is time to lock the phone. */
  app.post('/api/push/test', (request, reply) => {
    const row = mine(request);
    if (!row) return reply.code(409).send({ error: 'notifications_off' } satisfies ApiError);
    const endpoint = String(row.endpoint);
    const to = { endpoint, keys: { p256dh: String(row.p256dh), auth: String(row.auth) } };
    const push = { title: 'Orbit can reach this phone', body: 'This was a test.', tag: 'test' };
    const { deviceId } = request;
    setTimeout(async () => {
      if (!mine(request)) return; // Turned off or removed since.
      if ((await send(to, push, 60)) === 'gone') forgetPhone(db, deviceId, endpoint);
    }, TEST_DELAY_MS).unref();
    reply.code(202).send({ seconds: TEST_DELAY_MS / 1000 });
  });

  app.post<{ Params: { reminderId: string } }>(
    '/api/reminders/:reminderId/later',
    (request, reply) => {
      const found = remindLater(db, request.person?.id ?? '', request.params.reminderId, now());
      if (found === undefined) {
        return reply.code(404).send({ error: 'not_found' } satisfies ApiError);
      }
      if (!found) return reply.code(409).send({ error: 'too_late' } satisfies ApiError);
      reply.code(204).send();
    },
  );

  /** It was dealt with or dismissed on this device. */
  app.post<{ Params: { reminderId: string } }>(
    '/api/reminders/:reminderId/gone',
    (request, reply) => {
      isGone(db, request.params.reminderId, request.deviceId ?? '', now());
      reply.code(204).send();
    },
  );
}
