import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type {
  ApiError,
  BackupState,
  DeviceCode,
  Household,
  Person,
  Session,
} from '../../shared/src/api.ts';
import { GuessLimit, hashCode, sameHash } from './codes.ts';
import type { Db } from './db.ts';
import { noteUse } from './devices.ts';
import { givesTaken, type Made } from './newIds.ts';
import {
  acceptInvitation,
  createDeviceCode,
  householdsOf,
  isSetUp,
  redeemDeviceCode,
  setUp,
  signedIn,
} from './people.ts';
import { idsIn, usedShared, whoSees } from './seen.ts';
import { sightOf } from './sight.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in Person. Always present on an API route that isn't marked public. */
    person: Person | null;
    deviceToken: string;
    deviceId: string;
    /** The Household in the address, already checked to be one of the Person's. */
    household: Household | null;
  }
  interface FastifyContextConfig {
    public?: boolean;
    /** Someone who can use things, but not change them, may do this too. Its handler says to what. */
    use?: boolean;
    /** It decides who sees something, so it needs someone who can change things even for their own. */
    shares?: boolean;
    /** It changes how much was used, so the same goes if that was of something others see. */
    counts?: boolean;
    /** Which of what is sent is the id of something new, and what that is. */
    makes?: Record<string, Made>;
  }
}

export interface AuthOptions {
  db: Db;
  now: () => Date;
  setupCode?: string;
  backup?: () => BackupState;
  /** The release running. */
  version?: string;
}

/**
 * For a route's config. Any other that isn't a GET is refused to someone who can't change things, unless it
 * is about something only they see.
 */
export const USE = { use: true } as const;

const COOKIE = 'orbit_device';
const COOKIE_SECONDS = 400 * 24 * 60 * 60; // The longest browsers allow; renewed whenever Orbit opens.

/** Every device cookie sent: another app on the same host can add one with the same name. */
function readTokens(request: FastifyRequest): string[] {
  const tokens: string[] = [];
  for (const part of request.headers.cookie?.split(';') ?? []) {
    const [name, value] = part.trim().split('=');
    if (name === COOKIE && value) tokens.push(value);
  }
  return tokens;
}

/** Whether Orbit's own page sent this. Older or plain-HTTP browsers only say where they came from. */
function fromOwnPage({ headers }: FastifyRequest): boolean {
  const site = headers['sec-fetch-site'];
  if (site !== undefined) return site === 'same-origin';
  if (headers.origin === undefined) return true; // Not a browser.
  return URL.parse(headers.origin)?.host === headers.host;
}

function saveToken(request: FastifyRequest, reply: FastifyReply, token: string): void {
  const secure = request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  reply.header(
    'Set-Cookie',
    `${COOKIE}=${token}; Path=/; Max-Age=${COOKIE_SECONDS}; HttpOnly; SameSite=Strict${secure}`,
  );
}

function validTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const text = (maxLength: number) => ({
  type: 'string',
  minLength: 1,
  maxLength,
  pattern: '\\S',
});
export const body = (properties: Record<string, object>) => ({
  body: { type: 'object', required: Object.keys(properties), properties },
});

/** For what is in the address, where that is the id of something new: anything else could be a word in use. */
export const address = (properties: Record<string, object>) => ({
  params: { type: 'object', properties },
});

/** For something new, which can be only for whoever adds it. */
export const adding = (
  properties: Record<string, object>,
  optional: Record<string, object> = {},
) => {
  const { body: plain } = body(properties);
  return {
    body: { ...plain, properties: { ...properties, ...optional, justMe: { type: 'boolean' } } },
  };
};

/** A Household as one Person sees it, without what someone else marked Just me. */
export interface Seen extends Household {
  /** The Person's id. */
  viewer: string;
}

/** Who is acting, and in which Household, on a route with :householdId in its address. */
export function acting(request: FastifyRequest): { person: Person; household: Seen } {
  const { person, household } = request;
  if (!person || !household) throw new Error('This route needs :householdId in its address');
  return { person, household: { ...household, viewer: person.id } };
}

/**
 * Sign-in, and the rules every other API route gets without asking: a route needs a signed-in Person
 * unless it is marked public, one with :householdId only opens for that Person's own Households, and
 * one that changes something there needs a Person who can change things, unless it is marked `use` or only
 * they see it. What someone else marked Just me isn't there at all.
 */
export function registerAuth(
  app: FastifyInstance,
  { db, now, setupCode, backup, version }: AuthOptions,
): void {
  const guesses = new GuessLimit();

  app.decorateRequest('person', null);
  app.decorateRequest('deviceToken', '');
  app.decorateRequest('deviceId', '');
  app.decorateRequest('household', null);

  app.addHook('onRequest', async (request, reply) => {
    if (request.is404 || !request.routeOptions.url?.startsWith('/api/')) return;

    // Another site, or another app on the same server, must not be able to act as this device.
    if (request.method !== 'GET' && !fromOwnPage(request)) {
      return reply.code(403).send({ error: 'wrong_site' } satisfies ApiError);
    }

    for (const token of readTokens(request)) {
      const found = signedIn(db, token);
      if (!found) continue;
      request.person = found.person;
      request.deviceId = found.deviceId;
      request.deviceToken = token;
      noteUse(db, found.deviceId, request.headers['user-agent'], now());
      break;
    }
    if (request.routeOptions.config.public) return;
    const { person } = request;
    // A tab left open from before someone else signed in must not act as them.
    const expected = request.headers['orbit-person'];
    const other = expected !== undefined && expected !== person?.id;
    if (!person || other) return reply.code(401).send({ error: 'signed_out' } satisfies ApiError);

    const { householdId } = request.params as { householdId?: string };
    if (householdId === undefined) return;
    request.household = householdsOf(db, person.id).find((h) => h.id === householdId) ?? null;
    // The same answer whether it doesn't exist or isn't theirs.
    if (!request.household) return reply.code(404).send({ error: 'not_found' } satisfies ApiError);
  });

  // What was sent may have taken a while to arrive, and they may have been removed since it began.
  app.addHook('preHandler', async (request, reply) => {
    const { person, household, deviceToken } = request;
    if (!person || request.routeOptions.config.public) return;
    if (!signedIn(db, deviceToken)) {
      return reply.code(401).send({ error: 'signed_out' } satisfies ApiError);
    }
    if (!household) return;
    request.household = householdsOf(db, person.id).find(({ id }) => id === household.id) ?? null;
    if (!request.household) return reply.code(404).send({ error: 'not_found' } satisfies ApiError);
    const looking = request.method === 'GET' || request.method === 'HEAD';
    const { use, shares, counts, makes } = request.routeOptions.config;
    const seers = whoSees(db, idsIn([request.params, request.query, request.body]));
    const onlyThey = (seen: typeof seers) =>
      seen.length > 0 && seen.every(({ onlyFor }) => onlyFor === person.id);
    // What is changed is in the address. Anything else sent could name one of theirs while adding another.
    if (
      !looking &&
      !shares &&
      onlyThey(seers) &&
      (use || onlyThey(whoSees(db, idsIn(request.params)))) &&
      !(counts && usedShared(db, idsIn(request.params)))
    ) {
      request.household = { ...request.household, canChange: true };
    }
    if (!looking && !use && !request.household.canChange) {
      return reply.code(403).send({ error: 'cannot_change' } satisfies ApiError);
    }
    // The same answer as if there were no such thing.
    const sees = sightOf(db, household.id, person.id, now());
    if (seers.some(({ id, onlyFor }) => (onlyFor ? onlyFor !== person.id : !sees(id)))) {
      return reply.code(404).send({ error: 'not_found' } satisfies ApiError);
    }
    if (makes && givesTaken(db, makes, request.body, request.params)) {
      return reply.code(400).send({ error: 'id_used' } satisfies ApiError);
    }
    // Said when the phone showed it as Just me, so it isn't to be said to everyone.
    if (
      request.headers['orbit-just-me'] !== undefined &&
      seers.some(({ onlyFor }) => onlyFor === null)
    ) {
      return reply.code(400).send({ error: 'seen_by_all' } satisfies ApiError);
    }
  });

  /** Checks a typed code, unless there have been too many wrong ones. Sends the reply if it fails. */
  function tryCode<T>(reply: FastifyReply, check: () => T | undefined): T | undefined {
    const waitSeconds = guesses.wait(now());
    if (waitSeconds > 0) {
      reply.code(429).header('Retry-After', waitSeconds);
      reply.send({ error: 'slow_down', waitSeconds } satisfies ApiError);
      return undefined;
    }
    const result = check();
    if (result === undefined) {
      guesses.wrong(now());
      reply.code(403).send({ error: 'wrong_code' } satisfies ApiError);
    } else {
      guesses.right();
    }
    return result;
  }

  app.get('/api/session', { config: { public: true } }, async (request, reply) => {
    const { person } = request;
    if (person) {
      saveToken(request, reply, request.deviceToken);
      const households = householdsOf(db, person.id);
      return {
        state: 'signed_in',
        person,
        households,
        backup: backup?.(),
        version,
      } satisfies Session;
    }
    return { state: isSetUp(db) ? 'signed_out' : 'new' } satisfies Session;
  });

  app.post<{
    Body: { code: string; personName: string; householdName: string; timeZone: string };
  }>(
    '/api/setup',
    {
      config: { public: true },
      schema: body({
        code: text(40),
        personName: text(60),
        householdName: text(60),
        timeZone: text(60),
      }),
    },
    (request, reply) => {
      const { code, timeZone } = request.body;
      if (isSetUp(db)) return reply.code(409).send({ error: 'already_set_up' } satisfies ApiError);
      if (!validTimeZone(timeZone)) {
        return reply.code(400).send({ error: 'unknown_time_zone' } satisfies ApiError);
      }
      const right = tryCode(
        reply,
        () => (setupCode && sameHash(hashCode(code), hashCode(setupCode))) || undefined,
      );
      if (!right) return;
      const token = setUp(
        db,
        {
          personName: request.body.personName.trim(),
          householdName: request.body.householdName.trim(),
          timeZone,
        },
        now(),
      );
      if (!token) return reply.code(409).send({ error: 'already_set_up' } satisfies ApiError);
      saveToken(request, reply, token);
      reply.code(204).send();
    },
  );

  app.post('/api/device-codes', async (request): Promise<DeviceCode> => {
    if (!request.person) throw new Error('unreachable: this route needs a Person');
    return createDeviceCode(db, request.person.id, now(), request.deviceId);
  });

  app.post<{ Body: { code: string } }>(
    '/api/devices',
    { config: { public: true }, schema: body({ code: text(40) }) },
    (request, reply) => {
      const token = tryCode(reply, () => {
        const { code } = request.body;
        const tokens = readTokens(request);
        return (
          redeemDeviceCode(db, code, now(), tokens) ?? acceptInvitation(db, code, now(), tokens)
        );
      });
      if (!token) return;
      saveToken(request, reply, token);
      reply.code(204).send();
    },
  );

  app.get('/api/households/:householdId', async (request) => request.household);
}
