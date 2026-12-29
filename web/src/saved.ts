/** Small things kept on this phone. If storage is unavailable, Orbit still works while open. */
const PREFIX = 'orbit:1:';

export function load<T>(key: string): T | undefined {
  try {
    const text = localStorage.getItem(PREFIX + key);
    return text === null ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** False if it could not be kept. */
export function save(key: string, value: unknown): boolean {
  try {
    if (value === undefined) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/**
 * Forgets what the server said, once nobody is signed in here. What was done here and never sent stays:
 * it is that Person's own, and is sent if they sign in again.
 */
export function forgetEverything(): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(`${PREFIX}items:`)) continue;
      const name = key.slice(PREFIX.length);
      const waiting = load<{ waiting?: unknown[] }>(name)?.waiting ?? [];
      save(name, waiting.length > 0 ? { waiting } : undefined);
    }
  } catch {
    // Nothing could be kept, so there is nothing to forget.
  }
}

/** Calls back when another tab changes `key`. */
export function watch(key: string, changed: () => void): () => void {
  const heard = (event: StorageEvent) => event.key === PREFIX + key && changed();
  addEventListener('storage', heard);
  return () => removeEventListener('storage', heard);
}
