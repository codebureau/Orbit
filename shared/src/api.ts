/** What the server and the phone app say to each other. */

import type { Count, Use } from './counting.ts';
import type { DueDay } from './nextDue.ts';
import type { Facts, Past } from './past.ts';
import type { Routine } from './routines.ts';

export interface Person {
  id: string;
  name: string;
}

export interface Household {
  id: string;
  name: string;
  timeZone: string;
  /**
   * Whether this Person can add, edit and remove things, not only use them. Missing from an Orbit from
   * before it was asked, when everyone could.
   */
  canChange?: boolean;
  /**
   * Whether this Person gets the Last-day nudge for what is Assigned to someone else. Missing if nobody
   * else is here.
   */
  hearsOthers?: boolean;
  /** Whether they are told when someone else gives them something, and deals with something. As above. */
  hearsGiven?: boolean;
  hearsDealt?: boolean;
}

export type Session =
  | { state: 'new' }
  | { state: 'signed_out' }
  | {
      state: 'signed_in';
      person: Person;
      households: Household[];
      backup?: BackupState;
      version?: string;
    };

export interface BackupState {
  /** When Orbit was last backed up. */
  at: string | null;
  /** So long ago that something must be wrong. */
  late: boolean;
  /** The newest one also kept somewhere other than the server, once copies are made by themselves. */
  copy?: { at: string; late: boolean };
}

export interface DeviceCode {
  code: string;
  expiresAt: string;
}

/** Who is in a Household, and who has been invited but hasn't joined yet. */
export interface People {
  people: (Person & {
    canInvite: boolean;
    canChange: boolean;
    /** False if only what is Shared with them. */
    seesAll: boolean;
    /** The Topics Shared with them. Empty for whoever doesn't see everything themselves. */
    topics: string[];
    /** False if they used an invitation, but their phone never heard that it worked. */
    opened: boolean;
  })[];
  invited: { id: string; name: string; expiresAt: string; canChange: boolean; seesAll: boolean }[];
}

/** The code is only ever told to whoever asked for it. */
export interface Invitation {
  id: string;
  name: string;
  code: string;
  expiresAt: string;
}

/** Somewhere a Person is signed in. */
export interface Device {
  id: string;
  /** Such as "Chrome on Android". Null if it hasn't been used since names were kept. */
  name: string | null;
  addedAt: string;
  lastUsedAt: string | null;
  notified: boolean;
  /** The device asking. */
  current: boolean;
}

export interface ApiError {
  error: string;
  /** With "slow_down": seconds before another code can be tried. */
  waitSeconds?: number;
  /** With "name_used": whose name, if it was one of several. */
  name?: string;
}

/** What something due is to cost, and who it is with, before it is done. */
export type Says = Pick<Facts, 'supplier' | 'price'>;

export interface Item {
  id: string;
  name: string;
  /** Days from acting to having it. 0 is bought locally; null means nobody has said yet. */
  leadDays: number | null;
  /** What one tap on Running low assumes. */
  usualDays: number;
  /** Something bought, or a service: something that needs doing. */
  kind: 'buy' | 'service' | null;
  /** About how many days a usual order lasts, or passes between one service and the next. Like every answer below, null until someone says. */
  orderLasts: number | null;
  /** How long those that have already come really lasted, if that was less than was said. See `readLasted`. */
  lastedFrom?: string | null;
  /** What is bought, such as "15 kg bag", and how many at a time. */
  pack: string | null;
  packs: number | null;
  /** Which product is usually bought, in someone's own words. Missing until someone says. */
  product?: string | null;
  /** Those it was that no order in `past` says, latest first. Missing if there are none. */
  products?: { name: string; code?: string }[];
  /** What was usual before something else took its place: its barcode, then its name. Either may be missing. */
  usedTo?: string | null;
  /**
   * For something a Routine uses: what one is called, such as "tablet", how many of them are in what is
   * bought, and what takes from it. Missing if this phone last heard from an older Orbit.
   */
  unit?: string | null;
  holds?: number | null;
  uses?: Use[];
  /**
   * What Supply is estimated from: on that day there were `left` days' worth, plus `orders` just
   * arrived. Null if nothing has ever been recorded. `count` is instead how many there were, once
   * known, and is what counts for something a Routine uses. `due` is which one was done, for a service
   * that keeps its day.
   */
  supply: {
    on: string;
    left: number;
    orders: number;
    /** How much that order was, in hundredths of the usual. Missing if it was the usual. */
    share?: number;
    /** About how many days the usual was to last then, where it wasn't that. It can change since. */
    usually?: number;
    count?: Count;
    due?: DueDay;
  } | null;
  low: {
    id: string;
    noticedOn: string;
    lastsDays: number;
    neededOn?: string;
    /** What a reminder email said of it this time, with the day it is due. Missing if nobody has said. */
    says?: Says;
  } | null;
  /**
   * Someone said it can't be ordered until that day. Nothing about when it is Needed by changes. `unsure`:
   * they don't know, so that is only when to ask again. Missing once it has been got. While it is On its
   * way it says nothing. `by`: who said so.
   */
  heldUp?: {
    id: string;
    until: string;
    unsure?: true;
    why?: string;
    by?: Person;
    /** The report it is about. It ends with that. Missing if nobody had noticed. */
    lowId?: string;
  };
  /**
   * Someone said that there is none left, and since when. Missing once it has been got, or some was left after
   * all. `id` is of what was said, to take it back.
   */
  ranOut?: { id: string; on: string };
  /** Set while it is On its way. */
  order:
    | ({
        id: string;
        orderedOn: string;
        /** The day given for it, such as an appointment. Without one, the Lead time is used. */
        expectedOn: string | null;
      } & Facts)
    | null;
  /** How long before Act by to bring it up, in days. A week if nobody has said. */
  soon?: number | null;
  /** When someone last settled that. Only what has arrived since says whether it is right. */
  soonAsked?: string | null;
  /** Someone said it isn't for anything done on set days, so that isn't asked or offered again. */
  regular?: 'no' | null;
  /** The usual delivery time someone chose not to allow for. */
  leadKept?: number | null;
  /** 1 for a service that needs doing only once. Missing for anything else. */
  oneOff?: 1 | null;
  /** The day a one-off needs doing by, or "any" if any day will do. Missing until someone says. */
  by?: string | null;
  /**
   * What the next of a service is counted from: when it was last "done", or the day it was "due", which it then
   * keeps to. Missing until someone says, which is when it was done.
   */
  nextFrom?: 'done' | 'due' | null;
  /** Anything else worth knowing, in someone's own words. Missing if there is nothing. */
  note?: string | null;
  /** What it is to do with, such as Pets. '' if someone said nothing in particular; missing until someone says. */
  topic?: string | null;
  /** One emoji to pick it out by, shown before its name. Missing if it has none. */
  emoji?: string | null;
  /** The id of the Person it is Assigned to. Missing if that is nobody. */
  assigned?: string | null;
  /** The same, just until it is next got: '' if that is anyone. Missing if it is as usual. */
  assignedOnce?: string | null;
  /** Someone said nobody else is to get its Last-day nudge while it is Assigned. */
  othersToo?: 'no' | null;
  /** Only this Person sees it. Missing if everyone does. */
  justMe?: true;
  /** Someone else here has recorded something about it, so it can't be kept from them now. */
  others?: true;
  /**
   * Of those who see only what is Shared with them, the ids of who sees it, for whatever reason, and who it
   * is Shared with alone. Missing if everyone sees everything, and for someone who doesn't.
   */
  seenBy?: string[];
  sharedWith?: string[];
  /** The number under the barcode of what is usually bought. Missing if nobody has scanned it. */
  barcode?: string | null;
  /** The id of a photo of it. Missing if there is none. */
  photo?: string | null;
  /** The last few that arrived, newest first. Missing if there are none. */
  past?: Past[];
  /** Where to go back to, from an order older than any in `past`. Missing if one of those says. */
  shop?: Pick<Facts, 'supplier' | 'link'>;
}

/** Everything a Household keeps track of. */
export interface Everything {
  items: Item[];
  routines: Routine[];
  /**
   * Who is in the Household. Missing if this phone last heard from an older Orbit. `seesSome`: only what is
   * Shared with them.
   */
  people?: (Person & { seesSome?: true })[];
}

export interface PushState {
  publicKey: string;
  /** Where this device's notifications go, or null if they are off. */
  endpoint: string | null;
}
