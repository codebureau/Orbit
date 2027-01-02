import type {
  ApiError,
  Device,
  DeviceCode,
  Everything,
  Invitation,
  People,
  PushState,
  Session,
} from '../../shared/src/api.ts';
import type { CameRound } from '../../shared/src/cameRound.ts';
import type { Change, RoutineChange } from '../../shared/src/changes.ts';
import type { History } from '../../shared/src/history.ts';
import type { Bought } from '../../shared/src/lookingBack.ts';

const GIVE_UP_MS = 10_000;
/** One that never got through would hold up everything after it. */
const GIVE_UP_PHOTO_MS = 90_000;

/** The server answered, but could not do it just now. */
export class Trouble extends Error {}

/** A request the server answered with a reason. A lost connection is any other kind of error. */
export class Refused extends Error {
  readonly reason: ApiError;
  /** Sending the same thing again can never work. */
  readonly final: boolean;
  constructor(reason: ApiError, status: number) {
    super(reason.error);
    this.reason = reason;
    this.final = status === 400 || status === 404 || reason.error === 'cannot_change';
  }
}

async function call<T>(
  url: string,
  method = 'GET',
  body?: object,
  personId?: string,
  giveUp = GIVE_UP_MS,
  justMe?: true,
): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(personId && { 'Orbit-Person': personId, 'Orbit-Answer': 'everything' }),
      ...(justMe && { 'Orbit-Just-Me': 'yes' }),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(giveUp),
  });
  // The server, or what stands in front of it, is having trouble. The same request may work later.
  if (response.status >= 500) throw new Trouble(`The server answered ${response.status}`);
  if (response.status === 204) return undefined as T;
  const result = await response.json();
  if (!response.ok) throw new Refused(result, response.status);
  return result;
}

export const getSession = () => call<Session>('/api/session');

// These say whose page is asking. The server refuses if someone else has since signed in here.
export const newDeviceCode = (personId: string) =>
  call<DeviceCode>('/api/device-codes', 'POST', undefined, personId);
export const listDevices = (personId: string) =>
  call<Device[]>('/api/devices', 'GET', undefined, personId);
export const removeDevice = (personId: string, id: string) =>
  call<Device[]>(`/api/devices/${id}`, 'DELETE', undefined, personId);
export const getPush = (personId: string) =>
  call<PushState>('/api/push', 'GET', undefined, personId);
export const savePush = (
  personId: string,
  to: { endpoint: string; p256dh: string; auth: string },
) => call<void>('/api/push', 'PUT', to, personId);
export const removePush = (personId: string) =>
  call<void>('/api/push', 'DELETE', undefined, personId);
export const testPush = (personId: string) =>
  call<{ seconds: number }>('/api/push/test', 'POST', undefined, personId);

export const signIn = (code: string) => call<void>('/api/devices', 'POST', { code });
export const setUp = (details: { code: string; personName: string; householdName: string }) =>
  call<void>('/api/setup', 'POST', {
    ...details,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });

/** Whose Items, and who is asking. The server refuses if someone else has since signed in here. */
export interface Asking {
  personId: string;
  householdId: string;
  /** The server refuses if everyone sees what this is about. */
  justMe?: true;
}

async function ask(asking: Asking, path: string, method?: string, body?: object, giveUp?: number) {
  const url = `/api/households/${asking.householdId}${path}`;
  const answer = await call<Everything | Everything['items']>(
    url,
    method,
    body,
    asking.personId,
    giveUp,
    asking.justMe,
  );
  // A server from before Routines answers with only the Items.
  return Array.isArray(answer) ? { items: answer, routines: [] } : answer;
}

/** The most recent, about one Item or Routine or, without `of`, everything. */
export const getHistory = (asking: Asking, of: string | undefined, most: number) =>
  call<History>(
    `/api/households/${asking.householdId}/history?most=${most}${of ? `&of=${of}` : ''}`,
    'GET',
    undefined,
    asking.personId,
  );

/** All that has been bought or done, and what it cost if anyone has said. */
export const getBought = ({ personId, householdId }: Asking) =>
  call<Bought[]>(`/api/households/${householdId}/bought`, 'GET', undefined, personId);
/** Every day each Routine came round, and whether anyone said it was done. */
export const getCameRound = ({ personId, householdId }: Asking) =>
  call<CameRound[]>(`/api/households/${householdId}/came-round`, 'GET', undefined, personId);

const people = <T>(
  { personId, householdId }: Asking,
  path: string,
  method?: string,
  body?: object,
) => call<T>(`/api/households/${householdId}${path}`, method, body, personId);

export const listPeople = (asking: Asking) => people<People>(asking, '/people');
/** Asking again for the same name replaces the code, and keeps what they can do unless told. */
export const invite = (
  asking: Asking,
  name: string,
  may?: { canChange: boolean; seesAll: boolean },
) => people<Invitation>(asking, '/invitations', 'POST', { name, ...may });
export const cancelInvitation = (asking: Asking, id: string) =>
  people<People>(asking, `/invitations/${id}`, 'DELETE');
export const setCanInvite = (asking: Asking, id: string, value: boolean) =>
  people<People>(asking, `/people/${id}/can-invite`, 'PUT', { value });
export const setCanChange = (asking: Asking, id: string, value: boolean) =>
  people<People>(asking, `/people/${id}/can-change`, 'PUT', { value });
/** Whether they see everything, or only what is Shared with them. */
export const setSeesAll = (asking: Asking, id: string, value: boolean) =>
  people<People>(asking, `/people/${id}/sees-all`, 'PUT', { value });
export const shareTopic = (asking: Asking, id: string, topic: string, value: boolean) =>
  people<People>(asking, `/people/${id}/topics`, 'PUT', { topic, value });
/** What to be told about other people: see `Household`. */
export const setHears = (asking: Asking, what: 'others' | 'given' | 'dealt', value: boolean) =>
  people<{ value: boolean }>(asking, `/hears-${what}`, 'PUT', { value });
/** Nothing is answered to someone who has just left. They can first share what only they saw. */
export const removePerson = (asking: Asking, id: string, share: string[] = []) =>
  people<People | undefined>(
    asking,
    `/people/${id}`,
    'DELETE',
    share.length > 0 ? { share } : undefined,
  );

export const getEverything = (asking: Asking) => ask(asking, '/items');

const YEAR_SECONDS = 365 * 24 * 60 * 60;

/** Seconds since then. An impossible answer means the phone's clock has been put right, so: now. */
function since(at: number): number {
  const seconds = Math.floor((Date.now() - at) / 1000);
  return seconds >= 0 && seconds <= YEAR_SECONDS ? seconds : 0;
}

type Sending = (method: string, path: string, body?: object) => Promise<Everything>;

function sendRoutineChange(send: Sending, change: RoutineChange, ago: number) {
  const routine = `/routines/${change.routineId}`;
  switch (change.kind) {
    case 'addRoutine':
      return send('POST', '/routines', {
        id: change.routineId,
        name: change.name,
        justMe: change.justMe,
        insteadOf: change.insteadOf,
        ago,
      });
    case 'setPart': {
      const { id, ...part } = change.part;
      return send('PUT', `${routine}/parts/${id}`, { version: change.version, ...part, ago });
    }
    case 'removePart':
      return send('DELETE', `${routine}/parts/${change.partId}`, { ago });
    case 'setPortion': {
      const { id, ...portion } = change.portion;
      return send('PUT', `${routine}/portions/${id}`, { version: change.version, ...portion, ago });
    }
    case 'removePortion':
      return send('DELETE', `${routine}/portions/${change.portionId}`, { ago });
    case 'remind':
      return send('PUT', `${routine}/reminder`, { ...change.remind, ago });
    case 'cutOff':
      return send('PUT', `${routine}/cut-off`, { value: change.value, ago });
    case 'note':
    case 'topic':
    case 'emoji':
    case 'assigned':
      return send('PUT', `${routine}/${change.kind}`, {
        value: change.value,
        ifNone: change.ifNone,
        ago,
      });
    case 'tellAll':
      return send('PUT', `${routine}/tell-all`, { value: change.value, ago });
    case 'turn':
      return send('PUT', `${routine}/assigned/${change.on}`, { value: change.value, ago });
    case 'once': {
      const { on, ...instead } = change.once;
      return send('PUT', `${routine}/once/${on}`, { ...instead, ago });
    }
    case 'done':
      return send('POST', `${routine}/done`, { id: change.doneId, on: change.on, ago });
    case 'undoDone':
      return send('DELETE', `/routine-done/${change.doneId}`, { ago });
    case 'removeRoutine':
      return send('PUT', `${routine}/removed`, { ago });
    case 'undoRemoveRoutine':
      return send('DELETE', `${routine}/removed`);
  }
}

/** Sends one change. Answers with everything as it now is. */
export function sendChange(asking: Asking, change: Change): Promise<Everything> {
  const from = { ...asking, justMe: change.private };
  const send: Sending = (method, path, body) => ask(from, path, method, body);
  const ago = since(change.at);
  if ('fixId' in change) {
    const path = `/fixes/${change.fixId}`;
    if (change.kind === 'undoFix') return send('DELETE', path, { ago });
    return send('PUT', path, { about: change.about, fix: change.fix, ago });
  }
  if (change.kind === 'justMe') {
    const about = 'itemId' in change ? `/items/${change.itemId}` : `/routines/${change.routineId}`;
    return send('PUT', `${about}/just-me`, { value: change.value, ago });
  }
  if (change.kind === 'share') {
    const about = 'itemId' in change ? `/items/${change.itemId}` : `/routines/${change.routineId}`;
    return send('PUT', `${about}/shared/${change.personId}`, { value: change.value, ago });
  }
  if ('routineId' in change) return sendRoutineChange(send, change, ago);
  const { itemId } = change;
  switch (change.kind) {
    case 'add':
      return send('POST', '/items', {
        id: itemId,
        name: change.name,
        lowId: change.lowId,
        justMe: change.justMe,
        ago,
      });
    case 'report':
      return send('POST', `/items/${itemId}/running-low`, { id: change.lowId, ago });
    case 'lead':
      return send('PUT', `/items/${itemId}/lead-time`, { days: change.days, ago });
    case 'lasts':
      return send('PUT', `/running-low/${change.lowId}/lasts`, {
        ...(change.on ? { on: change.on, says: change.says } : { days: change.days }),
        ago,
      });
    case 'undoLasts':
      return send('DELETE', `/running-low/${change.lowId}/lasts`, {
        was: change.was,
        ...(change.back && { on: change.back.on, says: change.back.says }),
        ago,
      });
    case 'heldUp':
      return send('POST', `/items/${itemId}/held-up`, {
        id: change.heldId,
        until: change.until,
        unsure: change.unsure,
        lowId: change.lowId,
        ago,
      });
    case 'whyHeldUp':
      return send('PUT', `/held-up/${change.heldId}/why`, { why: change.why, ago });
    case 'undoHeldUp':
      return send('DELETE', `/held-up/${change.heldId}`);
    case 'gotIt':
      return send('PUT', `/running-low/${change.lowId}/got-it`, {
        id: change.orderId,
        knew: change.knew,
        knewOn: change.knewOn,
        dueOn: change.dueOn,
        ago,
      });
    case 'undoGotIt':
      if (change.orderId) return send('DELETE', `/orders/${change.orderId}/got`, { ago });
      return send('DELETE', `/running-low/${change.lowId}/got-it`, { ago });
    case 'undoReport':
      return send('DELETE', `/running-low/${change.lowId}`);
    case 'track':
      return send('POST', '/tracked', {
        id: itemId,
        name: change.name,
        justMe: change.justMe,
        ago,
      });
    case 'answer':
      return send('PUT', `/items/${itemId}/answers/${change.question}`, {
        value: change.value,
        order: change.order,
        ago,
      });
    case 'photo':
      return ask(
        asking,
        `/items/${itemId}/photo`,
        'PUT',
        { id: change.photoId, data: change.data, was: change.was, undo: change.undo, ago },
        GIVE_UP_PHOTO_MS,
      );
    case 'left':
      return send('POST', `/items/${itemId}/supply`, {
        id: change.checkId,
        days: change.days,
        ago,
      });
    case 'count':
      return send('POST', `/items/${itemId}/count`, {
        id: change.checkId,
        halves: change.halves,
        ago,
      });
    case 'remove':
      return send('PUT', `/items/${itemId}/removed`, { ago });
    case 'undoRemove':
      return send('DELETE', `/items/${itemId}/removed`);
    case 'ordered':
      return send('POST', `/items/${itemId}/orders`, {
        id: change.orderId,
        said: change.said,
        ago,
      });
    case 'undoOrdered':
      return send('DELETE', `/orders/${change.orderId}`, { everyone: change.everyone, ago });
    case 'keepOrder':
      return send('PUT', `/orders/${change.orderId}/kept`, { ago });
    case 'fact':
      return send('PUT', `/orders/${change.orderId}/facts/${change.what}`, {
        value: change.value,
        was: change.was,
        ...(change.what === 'supplier' && { link: change.link, wasLink: change.wasLink }),
        ...(change.what === 'product' && { code: change.code, wasCode: change.wasCode }),
        ago,
      });
    case 'expected':
      return send('PUT', `/orders/${change.orderId}/expected`, { on: change.on, ago });
    case 'arrived':
      return send('PUT', `/orders/${change.orderId}/arrived`, {
        daysAgo: change.daysAgo,
        dueOn: change.dueOn,
        ago,
      });
    case 'got':
      return send('POST', `/items/${itemId}/got`, {
        id: change.orderId,
        since: change.since,
        orders: change.orders,
        knew: change.knew,
        knewOn: change.knewOn,
        dueOn: change.dueOn,
        ago,
      });
    case 'undoGot':
      return send('DELETE', `/orders/${change.orderId}/got`, { ago });
    case 'undoArrived':
      return send('DELETE', `/orders/${change.orderId}/arrived`, { ago });
  }
}

export const CANNOT_CHANGE = 'You can use this, but not change it. Ask someone who can.';
export const UNREACHABLE = "Can't reach Orbit. Check your connection and try again.";

export function explain(error: unknown): string {
  if (!(error instanceof Refused)) return UNREACHABLE;
  const { error: reason, waitSeconds } = error.reason;
  if (reason === 'wrong_code') return "That code didn't work. Check it, or get a new one.";
  if (reason === 'slow_down') return `Too many tries. Wait ${waitSeconds} seconds, then try again.`;
  if (reason === 'already_set_up') return 'Orbit is already set up. Reload to sign in.';
  if (reason === 'signed_out') return 'This device is signed out. Reload to sign in.';
  if (reason === 'not_found') return 'That changed on another device. This is the latest.';
  if (reason === 'notifications_off') return 'Notifications are off. Turn them on again.';
  if (reason === 'name_used') {
    const { name } = error.reason;
    return name
      ? `Everyone already sees something called ${name}, so that one can’t be shared.`
      : 'Something else already has that name.';
  }
  if (reason === 'not_a_date')
    return 'That day doesn’t fit with the rest. Check it, then try again.';
  if (reason === 'newer_since') {
    return 'That stays as it is, because of what has been recorded since.';
  }
  if (reason === 'not_a_photo') return 'That can’t be used as a photo. Try another.';
  if (reason === 'person_here')
    return 'Someone here already has that name. Add an initial, perhaps.';
  if (reason === 'not_allowed') return 'You can’t change who is here. Ask someone who can.';
  if (reason === 'cannot_change') return CANNOT_CHANGE;
  if (reason === 'added_since') return 'Someone else has added to that since, so it stays.';
  if (reason === 'last_inviter') {
    return 'Someone else has to be able to invite people first.';
  }
  if (reason === 'inviter_sees_all') {
    return 'Someone who can invite people sees everything.';
  }
  if (reason === 'others_too') {
    return 'Someone else has recorded something about that, so everyone still sees it.';
  }
  if (reason === 'seen_by_all') {
    return 'Everyone sees that now, so what you said about it since was not sent.';
  }
  if (reason === 'seen_apart') {
    return 'One of those is just for you and the other isn’t, so they can’t go together.';
  }
  if (reason === 'no_name') return 'That needs a name.';
  return 'Something went wrong. Try again.';
}
