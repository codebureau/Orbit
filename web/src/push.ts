import { getPush, removePush, savePush } from './api.ts';

/**
 * Why this device can't have notifications, if it can't. They need the installed or built app over
 * HTTPS, and on an iPhone Orbit must be on the Home Screen.
 */
export function pushBlocked(): 'unsupported' | 'refused' | undefined {
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission === 'denied' ? 'refused' : undefined;
}

async function current(): Promise<PushSubscription | null> {
  const worker = await navigator.serviceWorker.getRegistration();
  return worker ? worker.pushManager.getSubscription() : null;
}

function save(personId: string, subscription: PushSubscription): Promise<void> {
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error('An incomplete subscription');
  return savePush(personId, { endpoint, p256dh: keys.p256dh, auth: keys.auth });
}

/** The server's key changes if its database is lost, and one made for the old key no longer works. */
function isFor(subscription: PushSubscription, publicKey: string): boolean {
  const key = new Uint8Array(subscription.options.applicationServerKey ?? new ArrayBuffer());
  const text = btoa(String.fromCharCode(...key));
  return text.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '') === publicKey;
}

export async function pushIsOn(personId: string): Promise<boolean> {
  const subscription = await current();
  if (!subscription) return false;
  const { endpoint, publicKey } = await getPush(personId);
  return endpoint === subscription.endpoint && isFor(subscription, publicKey);
}

async function subscribe(personId: string, publicKey: string): Promise<void> {
  const worker = await navigator.serviceWorker.ready;
  await (await worker.pushManager.getSubscription())?.unsubscribe();
  await save(
    personId,
    await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey }),
  );
}

/** Must be called from a tap, because the browser asks for permission. False if refused. */
export async function turnOnPush(personId: string): Promise<boolean> {
  if ((await Notification.requestPermission()) !== 'granted') return false;
  await subscribe(personId, (await getPush(personId)).publicKey);
  return true;
}

/** If the server can't be told, it finds out the next time it sends. */
export async function turnOffPush(personId: string): Promise<void> {
  await (await current())?.unsubscribe();
  await removePush(personId).catch(() => undefined);
}

/** The browser can change a device's address by itself, so check each time Orbit opens. */
export async function keepPush(personId: string): Promise<void> {
  if (pushBlocked()) return;
  const subscription = await current();
  if (!subscription) return;
  const { endpoint, publicKey } = await getPush(personId);
  if (!isFor(subscription, publicKey)) await subscribe(personId, publicKey);
  else if (endpoint !== subscription.endpoint) await save(personId, subscription);
}
