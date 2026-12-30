import { generateVAPIDKeys, type Subscription, sendNotification } from 'web-push';
import type { Db } from './db.ts';

export type { Subscription };

/** What a phone is sent. The service worker shows it (web/public/sw.js). */
export interface Push {
  title: string;
  body: string;
  /** A notification replaces an earlier one with the same tag, without sounding again. */
  tag: string;
  /** Set if it can be put off. */
  reminderId?: string;
  /**
   * Set if Ordered can be tapped on it: what the phone sends, and whose phone it was sent to. The id
   * is made here so that trying again after a lost answer records one order.
   */
  order?: { url: string; id: string; personId: string; label: string };
  /** The same for Done: the day a Routine's is for, or the day a One-off's was sent. */
  done?: { url: string; id: string; on?: string; since?: string; personId: string };
  /** Only takes the place of one that no longer matters: silent, and not shown if that one is gone. */
  over?: true;
  /** There is nothing to do about it, so it makes no sound. */
  silent?: true;
}

/**
 * `gone`: the phone has turned notifications off. `refused`: this message will never be accepted.
 * `failed`: worth trying again.
 */
export type Outcome = 'sent' | 'gone' | 'refused' | 'failed';
export type Send = (to: Subscription, push: Push, keepSeconds: number) => Promise<Outcome>;

/**
 * Only the browser makers' own push services. The address comes from the phone, and the server must
 * not be made to call anything else.
 */
const SERVICES =
  /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[\w-]+\.push\.apple\.com|[\w-]+\.notify\.windows\.com)\//;

export const isPushService = (endpoint: string) => SERVICES.test(endpoint);

/** This server's identity to the push services, made once. */
export function pushKeys(db: Db): { publicKey: string; privateKey: string } {
  const row = db.prepare('SELECT public_key, private_key FROM push_key').get();
  if (row) return { publicKey: String(row.public_key), privateKey: String(row.private_key) };
  const made = generateVAPIDKeys();
  db.prepare('INSERT INTO push_key (id, public_key, private_key) VALUES (1, ?, ?)').run(
    made.publicKey,
    made.privateKey,
  );
  return made;
}

/** Sends through the phone's push service, which cannot read the message. */
export function webSender(db: Db, contact: string): Send {
  const vapidDetails = { subject: contact, ...pushKeys(db) };
  return async (to, push, keepSeconds) => {
    try {
      await sendNotification(to, JSON.stringify(push), {
        vapidDetails,
        TTL: Math.max(0, Math.round(keepSeconds)),
        urgency: 'high', // Otherwise a sleeping phone may not show it for hours.
        timeout: 10_000,
      });
      return 'sent';
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      console.warn(`A notification was not accepted: ${status ?? (error as Error).message}`);
      if (status === 404 || status === 410) return 'gone';
      const passing = status === undefined || status === 408 || status === 429 || status >= 500;
      return passing ? 'failed' : 'refused';
    }
  };
}
