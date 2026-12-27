import type { ApiError, DeviceCode, Session } from '../../shared/src/api.ts';

/** A request the server answered with a reason. A lost connection is any other kind of error. */
export class Refused extends Error {
  readonly reason: ApiError;
  constructor(reason: ApiError) {
    super(reason.error);
    this.reason = reason;
  }
}

async function call<T>(url: string, method = 'GET', body?: object): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return undefined as T;
  const result = await response.json();
  if (!response.ok) throw new Refused(result);
  return result;
}

export const getSession = () => call<Session>('/api/session');
export const newDeviceCode = () => call<DeviceCode>('/api/device-codes', 'POST');
export const signIn = (code: string) => call<void>('/api/devices', 'POST', { code });
export const setUp = (details: { code: string; personName: string; householdName: string }) =>
  call<void>('/api/setup', 'POST', {
    ...details,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });

export function explain(error: unknown): string {
  if (!(error instanceof Refused)) return "Can't reach Orbit. Check your connection and try again.";
  const { error: reason, waitSeconds } = error.reason;
  if (reason === 'wrong_code') return "That code didn't work. Check it, or get a new one.";
  if (reason === 'slow_down') return `Too many tries. Wait ${waitSeconds} seconds, then try again.`;
  if (reason === 'already_set_up') return 'Orbit is already set up. Reload to sign in.';
  if (reason === 'signed_out') return 'This device is signed out. Reload to sign in.';
  return 'Something went wrong. Try again.';
}
