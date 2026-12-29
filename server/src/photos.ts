import type { FastifyInstance } from 'fastify';
import type { ApiError } from '../../shared/src/api.ts';
import { PHOTO_BYTES, PHOTO_TEXT } from '../../shared/src/photos.ts';
import { acting } from './auth.ts';
import { ago, changesTo, id, orJustAfter } from './changes.ts';
import { type Db, transaction } from './db.ts';

/** Long enough to undo, even from a phone that was offline for a while. */
const UNUSED_MS = 7 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** Every JPEG starts with these. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);

function read(data: string): Buffer | undefined {
  const bytes = Buffer.from(data, 'base64');
  const right = bytes.length <= PHOTO_BYTES && bytes.subarray(0, JPEG.length).equals(JPEG);
  return right ? bytes : undefined;
}

/** The photo of an Item. The latest one anyone chose counts. */
export function registerPhotos(
  app: FastifyInstance,
  { db, now }: { db: Db; now: () => Date },
): void {
  const base = '/api/households/:householdId';
  const { answer, before, meaning } = changesTo(db, now);

  /** Null takes it away. Without `data` it is one sent before, to undo. */
  app.put<{
    Params: { itemId: string };
    Body: { id: string | null; data?: string; ago: number };
  }>(
    `${base}/items/:itemId/photo`,
    {
      schema: {
        body: {
          type: 'object',
          required: ['id', 'ago'],
          properties: {
            id: { ...id, type: ['string', 'null'] },
            data: { type: 'string', maxLength: PHOTO_TEXT },
            ago,
          },
        },
      },
    },
    (request, reply) => {
      const { person, household } = acting(request);
      const { id: photoId, data } = request.body;
      const itemId = meaning(request, request.params.itemId);
      const at = before(request.body.ago);
      const bytes = data === undefined ? undefined : read(data);
      if (data !== undefined && !bytes) {
        return reply.code(400).send({ error: 'not_a_photo' } satisfies ApiError);
      }
      const found = transaction(db, () => {
        const item = db
          .prepare('SELECT 1 FROM item WHERE id = ? AND household_id = ? AND removed_at IS NULL')
          .get(itemId, household.id);
        if (!item) return false;
        if (photoId !== null) {
          const known = db.prepare('SELECT item_id FROM photo WHERE id = ?').get(photoId);
          if (known ? known.item_id !== itemId : !bytes) return false;
          if (!known && bytes) {
            db.prepare('INSERT INTO photo (id, item_id, bytes) VALUES (?, ?, ?)').run(
              photoId,
              itemId,
              bytes,
            );
          }
        }
        db.prepare(
          `UPDATE item SET photo_id = ?, photo_set_by = ?,
             photo_set_at = max(coalesce(photo_set_at, ''), ?)
           WHERE id = ? AND (photo_set_at IS NULL OR photo_set_at <= ?)`,
        ).run(photoId, person.id, at.toISOString(), itemId, orJustAfter(at));
        db.prepare(
          `UPDATE photo SET unused_at = CASE
             WHEN id = (SELECT photo_id FROM item WHERE id = ?1) THEN NULL
             ELSE coalesce(unused_at, ?2) END
           WHERE item_id = ?1`,
        ).run(itemId, now().toISOString());
        return true;
      });
      return answer(request, reply, found);
    },
  );

  app.get<{ Params: { photoId: string } }>(`${base}/photos/:photoId`, (request, reply) => {
    const row = db
      .prepare(
        `SELECT bytes FROM photo JOIN item ON item.id = item_id
         WHERE photo.id = ? AND household_id = ?`,
      )
      .get(request.params.photoId, acting(request).household.id);
    if (!row) return reply.code(404).send({ error: 'not_found' } satisfies ApiError);
    // It never changes, and the phone keeping it is what shows it with no connection.
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    return reply.type('image/jpeg').send(Buffer.from(row.bytes as Uint8Array));
  });
}

/** Forgets those replaced or taken away long enough ago that nobody will undo it. */
export const forgetPhotos = (db: Db, now: Date) =>
  db
    .prepare('DELETE FROM photo WHERE unused_at < ?')
    .run(new Date(now.getTime() - UNUSED_MS).toISOString());

export function startForgetting(db: Db, clock: () => Date): () => void {
  const check = () => {
    try {
      forgetPhotos(db, clock());
    } catch (error) {
      console.error('Old photos were not forgotten, and will be tried again:', error);
    }
  };
  check();
  const timer = setInterval(check, HOUR_MS);
  return () => clearInterval(timer);
}
