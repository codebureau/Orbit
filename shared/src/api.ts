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
