/**
 * The most a photo may take, in bytes. Every backup holds every photo, and dozens of backups are kept, so
 * this is what keeps them small (ADR-0009).
 */
export const PHOTO_BYTES = 100_000;
/** The same, written as text to be sent. */
export const PHOTO_TEXT = Math.ceil(PHOTO_BYTES / 3) * 4;
/**
 * The most text all the photos waiting on a phone may take: at least 14. Some browsers keep little more
 * than this in all, and anything else recorded with no connection needs room too.
 */
export const WAITING_TEXT = 2_000_000;
