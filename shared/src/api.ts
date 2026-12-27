/** What the server and the phone app say to each other. */

export interface Person {
  id: string;
  name: string;
}

export interface Household {
  id: string;
  name: string;
  timeZone: string;
}

export type Session =
  | { state: 'new' }
  | { state: 'signed_out' }
  | { state: 'signed_in'; person: Person; households: Household[] };

export interface DeviceCode {
  code: string;
  expiresAt: string;
}

export interface ApiError {
  error: string;
  /** With "slow_down": seconds before another code can be tried. */
  waitSeconds?: number;
}

export interface Item {
  id: string;
  name: string;
  /** Days from acting to having it. 0 is bought locally; null means nobody has said yet. */
  leadDays: number | null;
  /** What one tap on Running low assumes. */
  usualDays: number;
  low: { id: string; noticedOn: string; lastsDays: number } | null;
}

export interface PushState {
  publicKey: string;
  /** Where this device's notifications go, or null if they are off. */
  endpoint: string | null;
}
