import type { FastifyInstance } from 'fastify';
import type { ApiError, Device } from '../../shared/src/api.ts';
import { type Db, transaction } from './db.ts';
import { forgetDevicesOf } from './leavers.ts';

const BROWSERS: [RegExp, string][] = [
  // Most also call themselves Chrome or Safari, so those come last.
  [/Edg(A|iOS)?\//, 'Edge'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/OPR\//, 'Opera'],
  [/(Firefox|FxiOS)\//, 'Firefox'],
  [/(Chrome|CriOS)\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/CrOS/, 'Chromebook'],
  [/Mac OS X/, 'Mac'],
  [/Linux/, 'Linux'],
];

/** What a person would call the device, such as "Chrome on Android". Undefined if it can't be told. */
export function deviceName(userAgent = ''): string | undefined {
  const find = (names: [RegExp, string][]) => names.find(([is]) => is.test(userAgent))?.[1];
  const [browser, system] = [find(BROWSERS), find(SYSTEMS)];
  return browser && system ? `${browser} on ${system}` : (browser ?? system);
}

const NOTE_EVERY_MS = 60 * 60 * 1000;

/** Notes that a device is being used, at most once an hour so that reading rarely writes. */
export function noteUse(db: Db, deviceId: string, userAgent: string | undefined, now: Date): void {
  const recently = new Date(now.getTime() - NOTE_EVERY_MS).toISOString();
  try {
    const noted = db
      .prepare(
        `UPDATE device SET last_used_at = ?1, name = coalesce(?2, name)
     WHERE id = ?3 AND (last_used_at IS NULL OR last_used_at <= ?4 OR last_used_at > ?1
       OR name IS NOT coalesce(?2, name))`,
      )
      .run(now.toISOString(), deviceName(userAgent) ?? null, deviceId, recently);
    const row =
      noted.changes > 0 && db.prepare('SELECT person_id FROM device WHERE id = ?').get(deviceId);
    if (row) forgetDevicesOf(db, String(row.person_id));
  } catch (error) {
    // Not worth stopping someone from seeing what they came for.
    console.warn(`A device's use was not noted: ${(error as Error).message}`);
  }
}

function devicesOf(db: Db, personId: string, current: string): Device[] {
  return db
    .prepare(
      `SELECT device.*, push_device.device_id IS NOT NULL AS notified
       FROM device LEFT JOIN push_device ON push_device.device_id = device.id
       WHERE person_id = ?
       ORDER BY device.id = ? DESC, coalesce(last_used_at, device.created_at) DESC`,
    )
    .all(personId, current)
    .map((row) => ({
      id: String(row.id),
      name: row.name === null ? null : String(row.name),
      addedAt: String(row.created_at),
      lastUsedAt: row.last_used_at === null ? null : String(row.last_used_at),
      notified: row.notified === 1,
      current: row.id === current,
    }));
}

/** Signs a device out and stops its notifications. The caller is already in a transaction. */
export function signOut(db: Db, deviceId: string): void {
  // It may have asked for a code to sign in again with. One asked for elsewhere still works.
  for (const table of ['device_code', 'invitation', 'reminder_device', 'push_device']) {
    db.prepare(`DELETE FROM ${table} WHERE device_id = ?`).run(deviceId);
  }
  db.prepare('DELETE FROM device WHERE id = ?').run(deviceId);
}

/** False if it isn't this Person's. */
function removeDevice(db: Db, personId: string, deviceId: string): boolean {
  return transaction(db, () => {
    const own = db.prepare('SELECT 1 FROM device WHERE id = ? AND person_id = ?');
    if (!own.get(deviceId, personId)) return false;
    // It may be lost, so it can't bring them back to somewhere they have left either.
    db.prepare(
      'DELETE FROM leaver_device WHERE token_hash = (SELECT token_hash FROM device WHERE id = ?)',
    ).run(deviceId);
    signOut(db, deviceId);
    return true;
  });
}

/** Seeing which devices are signed in as you, and removing one. */
export function registerDevices(app: FastifyInstance, { db }: { db: Db }): void {
  app.get('/api/devices', async ({ person, deviceId }) =>
    devicesOf(db, person?.id ?? '', deviceId),
  );

  app.delete<{ Params: { deviceId: string } }>('/api/devices/:deviceId', (request, reply) => {
    const { person, deviceId: current } = request;
    const personId = person?.id ?? '';
    if (request.params.deviceId === current) {
      return reply.code(409).send({ error: 'this_device' } satisfies ApiError);
    }
    if (!removeDevice(db, personId, request.params.deviceId)) {
      return reply.code(404).send({ error: 'not_found' } satisfies ApiError);
    }
    reply.send(devicesOf(db, personId, current));
  });
}
