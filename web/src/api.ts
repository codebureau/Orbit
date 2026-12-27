import type { ApiError, DeviceCode, Item, Session } from '../../shared/src/api.ts';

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

/** Everything that can be done to a Household's Items. Each answers with all of them as they now are. */
export function itemsApi(householdId: string) {
  const at = (path: string) => `/api/households/${householdId}${path}`;
  const change = (method: string, path: string, body?: object) =>
    call<Item[]>(at(path), method, body);
  return {
    list: () => call<Item[]>(at('/items')),
    add: (id: string, name: string, lowId: string) => change('POST', '/items', { id, name, lowId }),
    setLead: (id: string, days: number) => change('PUT', `/items/${id}/lead-time`, { days }),
    report: (id: string, lowId: string) =>
      change('POST', `/items/${id}/running-low`, { id: lowId }),
    setLasts: (lowId: string, days: number) =>
      change('PUT', `/running-low/${lowId}/lasts`, { days }),
    undoReport: (lowId: string) => change('DELETE', `/running-low/${lowId}`),
    gotIt: (lowId: string) => change('PUT', `/running-low/${lowId}/got-it`),
    undoGotIt: (lowId: string) => change('DELETE', `/running-low/${lowId}/got-it`),
  };
}

export function explain(error: unknown): string {
  if (!(error instanceof Refused)) return "Can't reach Orbit. Check your connection and try again.";
  const { error: reason, waitSeconds } = error.reason;
  if (reason === 'wrong_code') return "That code didn't work. Check it, or get a new one.";
  if (reason === 'slow_down') return `Too many tries. Wait ${waitSeconds} seconds, then try again.`;
  if (reason === 'already_set_up') return 'Orbit is already set up. Reload to sign in.';
  if (reason === 'signed_out') return 'This device is signed out. Reload to sign in.';
  if (reason === 'not_found') return 'That changed on another device. This is the latest.';
  if (reason === 'no_name') return 'That needs a name.';
  return 'Something went wrong. Try again.';
}
