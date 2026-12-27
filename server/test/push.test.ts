import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { type Db, openDb } from '../src/db.ts';
import { webSender } from '../src/push.ts';

const { sendNotification } = vi.hoisted(() => ({ sendNotification: vi.fn() }));
vi.mock('web-push', async (original) => ({ ...(await original()), sendNotification }));

let db: Db;
beforeEach(() => {
  db = openDb(':memory:');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  db.close();
  vi.restoreAllMocks();
});

const phone = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/a',
  keys: { p256dh: 'k', auth: 'a' },
};
const push = { title: 'Tea: order today', body: 'Runs out about Sunday.', tag: 'summary home' };

test('a message is urgent, so a sleeping phone shows it, and is dropped once too old', async () => {
  sendNotification.mockResolvedValue({});
  expect(await webSender(db, 'https://example.com')(phone, push, 90.4)).toBe('sent');
  const [to, payload, options] = sendNotification.mock.lastCall ?? [];
  expect(to).toBe(phone);
  expect(JSON.parse(payload)).toEqual(push);
  expect(options).toMatchObject({ TTL: 90, urgency: 'high', timeout: 10_000 });
  expect(options.vapidDetails.subject).toBe('https://example.com');
});

test.each([
  [410, 'gone'],
  [404, 'gone'],
  [400, 'refused'],
  [413, 'refused'],
  [429, 'failed'],
  [503, 'failed'],
  [undefined, 'failed'], // No connection.
])('an answer of %s means %s', async (statusCode, outcome) => {
  sendNotification.mockRejectedValue(Object.assign(new Error('No'), { statusCode }));
  expect(await webSender(db, 'https://example.com')(phone, push, 60)).toBe(outcome);
});
