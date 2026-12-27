import type { ApiError, DeviceCode, Item, Session } from '../../shared/src/api.ts';
import type { Change } from '../../shared/src/changes.ts';

const GIVE_UP_MS = 10_000;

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
    signal: AbortSignal.timeout(GIVE_UP_MS),
  });
  // The server, or what stands in front of it, is having trouble. The same request may work later.
  if (response.status >= 500) throw new Error(`The server answered ${response.status}`);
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

const items = (householdId: string, path: string, method?: string, body?: object) =>
  call<Item[]>(`/api/households/${householdId}${path}`, method, body);

export const listItems = (householdId: string) => items(householdId, '/items');

/** Sends one change. Answers with all the Household's Items as they now are. */
export function sendChange(householdId: string, change: Change): Promise<Item[]> {
  const send = (method: string, path: string, body?: object) =>
    items(householdId, path, method, body);
  const ago = Math.max(0, Math.floor((Date.now() - change.at) / 1000));
  const { itemId } = change;
  switch (change.kind) {
    case 'add':
      return send('POST', '/items', { id: itemId, name: change.name, lowId: change.lowId, ago });
    case 'report':
      return send('POST', `/items/${itemId}/running-low`, { id: change.lowId, ago });
    case 'lead':
      return send('PUT', `/items/${itemId}/lead-time`, { days: change.days });
    case 'lasts':
      return send('PUT', `/running-low/${change.lowId}/lasts`, { days: change.days });
    case 'gotIt':
      return send('PUT', `/running-low/${change.lowId}/got-it`, { ago });
    case 'undoGotIt':
      return send('DELETE', `/running-low/${change.lowId}/got-it`);
    case 'undoReport':
      return send('DELETE', `/running-low/${change.lowId}`);
  }
}

export const UNREACHABLE = "Can't reach Orbit. Check your connection and try again.";

export function explain(error: unknown): string {
  if (!(error instanceof Refused)) return UNREACHABLE;
  const { error: reason, waitSeconds } = error.reason;
  if (reason === 'wrong_code') return "That code didn't work. Check it, or get a new one.";
  if (reason === 'slow_down') return `Too many tries. Wait ${waitSeconds} seconds, then try again.`;
  if (reason === 'already_set_up') return 'Orbit is already set up. Reload to sign in.';
  if (reason === 'signed_out') return 'This device is signed out. Reload to sign in.';
  if (reason === 'not_found') return 'That changed on another device. This is the latest.';
  if (reason === 'no_name') return 'That needs a name.';
  return 'Something went wrong. Try again.';
}
