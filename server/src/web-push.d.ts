/** The parts of web-push that Orbit uses. The package has no types of its own. */
declare module 'web-push' {
  export interface Subscription {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }
  export interface Options {
    vapidDetails: { subject: string; publicKey: string; privateKey: string };
    TTL: number;
    urgency: 'very-low' | 'low' | 'normal' | 'high';
    timeout: number;
  }
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string };
  /** Rejects with an error that has the push service's `statusCode`. */
  export function sendNotification(
    to: Subscription,
    payload: string,
    options: Options,
  ): Promise<unknown>;
}
