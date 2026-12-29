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

/** Which Person's, and what they did here that was never sent. */
function keptItems(): { key: string; personId: string; waiting: unknown[] }[] {
  try {
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(`${PREFIX}items:`))
      .map((full) => {
        const key = full.slice(PREFIX.length);
        const waiting = load<{ waiting?: unknown[] }>(key)?.waiting ?? [];
        return { key, personId: key.split(':')[1] ?? '', waiting };
      });
  } catch {
    return [];
  }
}

/**
 * Forgets what someone who is no longer signed in here never sent, and says how much. Someone removed and
 * invited again is a new Person, so it could never be sent as theirs.
 */
export function forgetOthers(personId: string): number {
  const others = keptItems().filter((one) => one.personId !== personId);
  for (const { key } of others) save(key, undefined);
  return others.reduce((sum, { waiting }) => sum + waiting.length, 0);
}

/**
 * Forgets what the server said, once nobody is signed in here. What was done here and never sent stays:
 * it is that Person's own, and is sent if they sign in again.
 */
export function forgetEverything(): void {
  for (const { key, waiting } of keptItems()) {
    save(key, waiting.length > 0 ? { waiting } : undefined);
  }
}

/** Calls back when another tab changes `key`. */
export function watch(key: string, changed: () => void): () => void {
  const heard = (event: StorageEvent) => event.key === PREFIX + key && changed();
  addEventListener('storage', heard);
  return () => removeEventListener('storage', heard);
}
