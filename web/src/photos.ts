import { PHOTO_BYTES } from '../../shared/src/photos.ts';

const JPEG = 'data:image/jpeg;base64,';
/** Tried in turn until one is small enough: the longest side, then how closely it is copied. */
const SIDES = [1280, 1024, 768, 512];
const QUALITIES = [0.8, 0.65, 0.5];

/**
 * A small copy to keep, as base64. Drawing it again also leaves behind where and when it was taken.
 * Undefined if it isn't a picture this phone can read.
 */
export async function shrink(file: Blob): Promise<string | undefined> {
  const picture = await createImageBitmap(file).catch(() => undefined);
  if (!picture) return undefined;
  try {
    const canvas = document.createElement('canvas');
    const pen = canvas.getContext('2d');
    if (!pen) return undefined;
    for (const side of SIDES) {
      const scale = Math.min(1, side / Math.max(picture.width, picture.height));
      canvas.width = Math.max(1, Math.round(picture.width * scale));
      canvas.height = Math.max(1, Math.round(picture.height * scale));
      // Behind anything see-through, which would come out black.
      pen.fillStyle = '#fff';
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.imageSmoothingQuality = 'high';
      pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
      for (const quality of QUALITIES) {
        const url = canvas.toDataURL('image/jpeg', quality);
        if (!url.startsWith(JPEG)) return undefined;
        const data = url.slice(JPEG.length);
        if ((data.length / 4) * 3 <= PHOTO_BYTES) return data;
      }
    }
    return undefined;
  } finally {
    picture.close();
  }
}

/** Those added here, so each shows before it is sent and doesn't have to be fetched back. */
const added = new Map<string, string>();

export const keepPhoto = (id: string, data: string) => added.set(id, JPEG + data);

/** Where to show one from. The phone keeps each it has fetched, so it shows with no connection too. */
export const photoAt = (householdId: string, id: string) =>
  added.get(id) ?? `/api/households/${householdId}/photos/${id}`;

const fetched = new Set<string>();

/** Gets each one now, so it is there in a shop with no signal. */
export function fetchAhead(addresses: string[]): void {
  for (const address of addresses) {
    if (address.startsWith('data:') || fetched.has(address)) continue;
    fetched.add(address);
    const image = new Image();
    image.onerror = () => fetched.delete(address);
    image.src = address;
  }
}
