/** Where sw.js leaves what another app shared, only until it is read. */
const CACHE = 'orbit-shared';
const KEY = '/shared';

/** What was shared to open Orbit, once. */
export async function takeShared(): Promise<string | undefined> {
  if (!new URLSearchParams(location.search).has('shared')) return undefined;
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
