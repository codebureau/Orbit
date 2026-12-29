/**
 * The most a photo may take, in bytes. Every backup holds every photo, and dozens of backups are kept, so
 * this is what keeps them small (ADR-0009).
 */
export const PHOTO_BYTES = 100_000;
/** The same, written as text to be sent. */
export const PHOTO_TEXT = Math.ceil(PHOTO_BYTES / 3) * 4;
