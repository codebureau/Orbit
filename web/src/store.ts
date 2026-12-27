import type { Household, Item, Person } from '../../shared/src/api.ts';
import { applyChange, type Change } from '../../shared/src/changes.ts';
import { explain, listItems, Refused, sendChange } from './api.ts';
import { load, save, watch } from './saved.ts';

interface Saved {
  /** What the server last said. */
  items?: Item[];
  /** Done here but not yet confirmed by the server, oldest first. */
  waiting: Change[];
}

export interface View {
  /** What the server last said, with everything waiting already applied. */
  items?: Item[];
  waiting: Change[];
  /** The last attempt to reach the server failed. */
  offline: boolean;
}

type Unsent<C = Change> = C extends Change ? Omit<C, 'id' | 'at'> : never;

const RETRY_MS = 15_000;

/**
 * One Household's Items on this phone. Every change is kept here first, then sent in order. Each
 * can safely be sent twice, so one stays until the server is known to have it.
 */
export class Store {
  onRefused: (message: string) => void = () => {};
  onSignedOut: () => void = () => {};
  readonly #household: Household;
  /** Kept apart for each Person, so nobody's changes are ever sent as someone else's. */
  readonly #key: string;
  readonly #listeners = new Set<() => void>();
  #saved: Saved;
  #view: View;
  #offline = false;
  #running?: Promise<void>;

  constructor(person: Person, household: Household) {
    this.#household = household;
    this.#key = `items:${person.id}:${household.id}`;
    this.#saved = load(this.#key) ?? { waiting: [] };
    this.#view = this.#look();
  }

  readonly view = (): View => this.#view;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Keeps the phone and server in step until the returned function is called. */
  start(): () => void {
    const sync = () => this.sync();
    const seen = () => document.visibilityState === 'visible' && this.sync();
    const retry = setInterval(() => this.#offline && this.sync(), RETRY_MS);
    const unwatch = watch(this.#key, () => {
      this.#read();
      this.#tell();
    });
    addEventListener('online', sync);
    document.addEventListener('visibilitychange', seen);
    this.sync();
    return () => {
      clearInterval(retry);
      unwatch();
      removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', seen);
    };
  }

  do(change: Unsent): void {
    this.#read();
    const kept = { ...change, id: crypto.randomUUID(), at: Date.now() } as Change;
    this.#write({ ...this.#saved, waiting: [...this.#saved.waiting, kept] });
    this.sync();
  }

  /** Sends everything waiting, then fetches the latest. */
  sync(): Promise<void> {
    this.#running ??= this.#locked(() => this.#sync()).finally(() => {
      this.#running = undefined;
      // Something may have been done just as this finished.
      if (!this.#offline && this.#saved.waiting.length > 0) this.sync();
    });
    return this.#running;
  }

  async #sync(): Promise<void> {
    let latest = false;
    while (true) {
      this.#read();
      const [next] = this.#saved.waiting;
      if (!next && latest) break;
      let items: Item[] | undefined;
      try {
        items = next
          ? await sendChange(this.#household.id, next)
          : await listItems(this.#household.id);
        latest = true;
      } catch (error) {
        const refused = error instanceof Refused;
        this.#offline = true;
        if (refused && error.reason.error === 'signed_out') {
          this.onSignedOut();
          break;
        }
        if (!refused || !next) break;
        // It can never succeed, usually because someone else got there first.
        latest = false;
        this.onRefused(explain(error));
      }
      this.#offline = false;
      this.#read();
      this.#write({
        items: items ?? this.#saved.items,
        waiting: this.#saved.waiting.filter((change) => change.id !== next?.id),
      });
    }
    this.#tell();
  }

  /** One tab sends at a time. */
  #locked(work: () => Promise<void>): Promise<void> {
    return navigator.locks ? navigator.locks.request(`orbit:${this.#key}`, work) : work();
  }

  /** Another tab may have changed it. */
  #read(): void {
    this.#saved = load(this.#key) ?? this.#saved;
  }

  #write(saved: Saved): void {
    this.#saved = saved;
    // If it can't be kept, drop the old copy, or it would be read back over this one.
    if (!save(this.#key, saved)) save(this.#key, undefined);
    this.#tell();
  }

  #tell(): void {
    this.#view = this.#look();
    for (const listener of this.#listeners) listener();
  }

  #look(): View {
    const { items, waiting } = this.#saved;
    return {
      items:
        items && waiting.reduce((all, c) => applyChange(all, c, this.#household.timeZone), items),
      waiting,
      offline: this.#offline,
    };
  }
}
