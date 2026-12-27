import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

// No 0/O, 1/I/L or U/V, which are easily misread when copied from one screen to another.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTWXYZ';

/** A code for a person to type, such as "K7QM-29XD". About 38 bits, so guessing must be slowed. */
export function newCode(): string {
  const letters = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

/** Ignores case, spaces and dashes, so a code can be typed however is easiest. */
export function hashCode(code: string): string {
  return sha256(code.toUpperCase().replace(/[^A-Z0-9]/g, ''));
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function sameHash(a: string, b: string): boolean {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

const FREE_TRIES = 5;
const LONGEST_WAIT_SECONDS = 10;
const FORGET_AFTER_SECONDS = 10 * 60;

/**
 * Slows down guessing. It counts wrong codes from everyone together, because behind the HTTPS front
 * end all requests come from the same address. That means someone guessing non-stop also delays the
 * right code, so the wait is kept short: with this many possible codes, 10 seconds is ample. Old
 * mistakes are forgotten, so typos don't add up over months.
 */
export class GuessLimit {
  #wrong = 0;
  #openAt = 0;
  #lastWrong = 0;

  /** Seconds to wait before another code may be tried; 0 means now. */
  wait(now: Date): number {
    return Math.max(0, Math.ceil((this.#openAt - now.getTime()) / 1000));
  }

  wrong(now: Date): void {
    if (now.getTime() - this.#lastWrong >= FORGET_AFTER_SECONDS * 1000) this.#wrong = 0;
    this.#lastWrong = now.getTime();
    this.#wrong += 1;
    if (this.#wrong < FREE_TRIES) return;
    const seconds = Math.min(LONGEST_WAIT_SECONDS, 2 ** (this.#wrong - FREE_TRIES));
    this.#openAt = now.getTime() + seconds * 1000;
  }

  right(): void {
    this.#wrong = 0;
    this.#openAt = 0;
  }
}
