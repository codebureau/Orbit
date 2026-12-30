import type { Everything, Household, Item, Person } from '../../shared/src/api.ts';
import { applyTo, type Change } from '../../shared/src/changes.ts';
import { WAITING_TEXT } from '../../shared/src/photos.ts';
import type { Routine } from '../../shared/src/routines.ts';
import {
  type Asking,
  CANNOT_CHANGE,
  explain,
  getEverything,
  Refused,
  sendChange,
  Trouble,
} from './api.ts';
import { load, save, watch } from './saved.ts';

interface Saved {
  /** What the server last said. */
  items?: Item[];
  /** Missing if it was kept by an Orbit from before Routines. */
  routines?: Routine[];
  people?: Person[];
  /** Done here but not yet confirmed by the server, oldest first. */
  waiting: Change[];
}

export interface View {
  /** What the server last said, with everything waiting already applied. */
  items?: Item[];
  routines: Routine[];
  people?: Person[];
  waiting: Change[];
  /** Why the phone and server may differ: no answer, or an answer that something is wrong. */
  problem?: 'unreachable' | 'trouble';
}

type Unsent<C = Change> = C extends Change ? Omit<C, 'id' | 'at'> : never;

/** The Item or Routine, or for a correction perhaps something recorded about one. */
const aboutOf = (change: Unsent) =>
  'fixId' in change ? change.about : 'itemId' in change ? change.itemId : change.routineId;

const RETRY_MS = 15_000;
/** Long enough that ordinary slowness never shows as a problem. */
const SLOW_MS = 3_000;
const SLOW_PHOTO_MS = 20_000;
const photoText = (change: Change) => (change.kind === 'photo' ? (change.data?.length ?? 0) : 0);

/** Why each thing was refused, and the names of those it was refused for. */
type Dropped = Map<string, Set<string>>;
const MOST_NAMED = 3;

/** One message for all of it, because each replaces the last. */
export function droppedWords(dropped: Dropped): string {
  return [...dropped]
    .map(([why, those]) => {
      const names = [...those].filter(Boolean);
      if (names.length === 0) return why;
      const more = names.length - MOST_NAMED;
      const said = more > 0 ? [...names.slice(0, MOST_NAMED), `${more} more`] : names;
      return `${[said.slice(0, -1).join(', '), said.at(-1)].filter(Boolean).join(' and ')}: ${why}`;
    })
    .join(' ');
}

/**
 * One Household's Items on this phone. Every change is kept here first, then sent in order. Each
 * can safely be sent twice, so one stays until the server is known to have it.
 */
export class Store {
  onRefused: (message: string, change: Change) => void = () => {};
  onSignedOut: () => void = () => {};
  /** What this Person can do is no longer what this phone thought. */
  onCannotChange: () => void = () => {};
  readonly #household: Household;
  /** Kept apart for each Person, so nobody's changes are ever sent as someone else's. */
  readonly #key: string;
  readonly #listeners = new Set<() => void>();
  #saved: Saved;
  #view: View;
  #problem: View['problem'];
  /** The phone could not keep the latest, so its copy is older than this one. */
  #unkept = false;
  readonly #asking: Asking;
  /** Nobody is looking any more, perhaps because they are signed out, so nothing may be kept. */
  #stopped = false;
  #running?: Promise<void>;
  /** What was never added, because this Person can't. Whatever else was done to it goes too. */
  readonly #neverAdded = new Map<string, string>();

  constructor(person: Person, household: Household) {
    this.#household = household;
    this.#key = `items:${person.id}:${household.id}`;
    this.#asking = { personId: person.id, householdId: household.id };
    this.#saved = this.#load() ?? { waiting: [] };
    this.#view = this.#look();
  }

  readonly view = (): View => this.#view;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Keeps the phone and server in step until the returned function is called. */
  start(): () => void {
    this.#stopped = false;
    const sync = () => this.sync();
    const seen = () => document.visibilityState === 'visible' && this.sync();
    const retry = setInterval(() => this.#problem && this.sync(), RETRY_MS);
    const unwatch = watch(this.#key, () => {
      this.#read();
      this.#tell();
    });
    addEventListener('online', sync);
    addEventListener('offline', sync);
    document.addEventListener('visibilitychange', seen);
    this.sync();
    return () => {
      this.#stopped = true;
      clearInterval(retry);
      unwatch();
      removeEventListener('online', sync);
      removeEventListener('offline', sync);
      document.removeEventListener('visibilitychange', seen);
    };
  }

  /** False if it is a photo the phone has no room to keep until it is sent. Nothing has changed then. */
  do(change: Unsent): boolean {
    this.#read();
    const { items = [], routines } = this.#look();
    const about = aboutOf(change);
    // Marking it may be refused, and then what was said of it next must not be said to everyone.
    const hidden =
      change.kind !== 'justMe' && [...items, ...routines].find(({ id }) => id === about)?.justMe;
    const own = { id: crypto.randomUUID(), at: Date.now(), ...(hidden && { private: true }) };
    const kept = { ...change, ...own } as Change;
    const before = this.#saved;
    const waiting = [...before.waiting, kept];
    const room = waiting.reduce((sum, one) => sum + photoText(one), 0) <= WAITING_TEXT;
    if (photoText(kept) > 0 && (!room || !save(this.#key, { ...before, waiting }))) return false;
    this.#write({ ...before, waiting });
    this.sync();
    return true;
  }

  /** Sends everything waiting, then fetches the latest. */
  sync(): Promise<void> {
    this.#running ??= this.#locked(() => this.#sync()).finally(() => {
      this.#running = undefined;
      // Something may have been done just as this finished.
      if (!this.#problem && this.#saved.waiting.length > 0) this.sync();
    });
    return this.#running;
  }

  async #sync(): Promise<void> {
    let latest = false;
    const dropped: Dropped = new Map();
    while (true) {
      this.#read();
      const [next] = this.#saved.waiting;
      if (!next && latest) break;
      let answer: Everything | undefined;
      const slow = setTimeout(
        () => {
          this.#problem ??= 'unreachable';
          this.#tell();
        },
        next && photoText(next) > 0 ? SLOW_PHOTO_MS : SLOW_MS,
      );
      try {
        answer = next ? await sendChange(this.#asking, next) : await getEverything(this.#asking);
        latest = true;
      } catch (error) {
        const refused = error instanceof Refused;
        this.#problem = refused || error instanceof Trouble ? 'trouble' : 'unreachable';
        if (refused && error.reason.error === 'signed_out') {
          this.onSignedOut();
          break;
        }
        if (!refused || !error.final || !next) break;
        // It can never succeed, usually because someone else got there first.
        latest = false;
        if (error.reason.error === 'cannot_change') this.onCannotChange();
        const about = aboutOf(next);
        const { items = [], routines } = this.#view;
        const adds = next.kind === 'add' || next.kind === 'track' || next.kind === 'addRoutine';
        const never = this.#neverAdded.get(about);
        const name = never ?? [...items, ...routines].find(({ id }) => id === about)?.name;
        const cannot = error.reason.error === 'cannot_change';
        if (adds && cannot) this.#neverAdded.set(about, next.name);
        const why = never === undefined ? explain(error) : CANNOT_CHANGE;
        dropped.set(why, new Set(dropped.get(why)).add(name ?? ''));
        this.onRefused(droppedWords(dropped), next);
      } finally {
        clearTimeout(slow);
      }
      this.#problem = undefined;
      this.#read();
      this.#write({
        items: this.#saved.items,
        routines: this.#saved.routines,
        people: this.#saved.people,
        ...answer,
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
    if (!this.#unkept) this.#saved = this.#load() ?? this.#saved;
  }

  #load(): Saved | undefined {
    const saved = load<Saved>(this.#key);
    const list = (value: unknown) => Array.isArray(value) && value.every(Boolean);
    const usable = list(saved?.waiting) && list(saved?.items ?? []);
    return usable ? saved : undefined;
  }

  #write(saved: Saved): void {
    this.#saved = saved;
    // If it can't be kept, the older copy is still better than none if the app is closed.
    if (!this.#stopped) this.#unkept = !save(this.#key, saved);
    this.#tell();
  }

  #tell(): void {
    this.#view = this.#look();
    for (const listener of this.#listeners) listener();
  }

  #look(): View {
    const { items, routines = [], people, waiting } = this.#saved;
    const { timeZone } = this.#household;
    return {
      ...(items
        ? waiting.reduce<Everything>((all, c) => applyTo(all, c, timeZone), {
            items,
            routines,
            people,
          })
        : { items, routines }),
      people,
      waiting,
      problem: this.#problem,
    };
  }
}
