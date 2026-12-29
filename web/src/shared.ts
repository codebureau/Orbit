/** Where sw.js leaves what another app shared, only until it is read. */
const CACHE = 'orbit-shared';
const KEY = '/shared';

/** Nobody will be asked about it now, so it mustn't stay on the phone. */
export const dropShared = () => globalThis.caches?.delete(CACHE).catch(() => false);

/** What was shared to open Orbit, once. */
export async function takeShared(): Promise<string | undefined> {
  if (!new URLSearchParams(location.search).has('shared')) {
    // Left from when nobody was signed in.
    dropShared();
    return undefined;
  }
  // So reloading doesn't ask about it again.
  history.replaceState(null, '', '/');
  try {
    const cache = await caches.open(CACHE);
    const text = await (await cache.match(KEY))?.text();
    await caches.delete(CACHE);
    return text?.trim() || undefined;
  } catch {
    return undefined;
  }
}
