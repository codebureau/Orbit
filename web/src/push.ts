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

function save(subscription: PushSubscription): Promise<void> {
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error('An incomplete subscription');
  return savePush({ endpoint, p256dh: keys.p256dh, auth: keys.auth });
}

export async function pushIsOn(): Promise<boolean> {
  const subscription = await current();
  return subscription !== null && (await getPush()).endpoint === subscription.endpoint;
}

/** Must be called from a tap, because the browser asks for permission. False if refused. */
export async function turnOnPush(): Promise<boolean> {
  if ((await Notification.requestPermission()) !== 'granted') return false;
  const { publicKey } = await getPush();
  const worker = await navigator.serviceWorker.ready;
  // One made for another server's key can't be reused.
  await (await worker.pushManager.getSubscription())?.unsubscribe();
  await save(
    await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey }),
  );
  return true;
}

export async function turnOffPush(): Promise<void> {
  await removePush();
  await (await current())?.unsubscribe();
}

/** The browser can change a device's address by itself, so tell the server each time Orbit opens. */
export async function keepPush(): Promise<void> {
  if (pushBlocked()) return;
  const subscription = await current();
  if (subscription && (await getPush()).endpoint !== subscription.endpoint)
    await save(subscription);
}
