// Album art for <img> elements: object URLs made from the JPGs in OPFS.
//
// One URL per song, made the first time it is needed and reused after that (a
// library shows the same art in several places). forgetArtUrl() revokes it when
// the song's files are removed or replaced.

import { readArtFile } from './track-files.js';

const artUrlPromiseByTrackId = new Map();

/** Resolves to an object URL, or null when the song has no saved art. */
export function getArtUrl(record) {
  if (!record.savedArt) {
    return Promise.resolve(null);
  }

  const cachedPromise = artUrlPromiseByTrackId.get(record.id);
  if (cachedPromise !== undefined) {
    return cachedPromise;
  }

  const urlPromise = readArtFile(record.id).then((file) => {
    if (file === null) {
      return null;
    }
    return URL.createObjectURL(file);
  });
  artUrlPromiseByTrackId.set(record.id, urlPromise);
  return urlPromise;
}

export async function forgetArtUrl(trackId) {
  const cachedPromise = artUrlPromiseByTrackId.get(trackId);
  if (cachedPromise === undefined) {
    return;
  }
  artUrlPromiseByTrackId.delete(trackId);
  const url = await cachedPromise;
  if (url !== null) {
    URL.revokeObjectURL(url);
  }
}

/**
 * The art as a data: URL plus its pixel size, for the lock screen (Media Session).
 * A data: URL is used there rather than an object URL because Android draws the
 * lock-screen artwork outside the page, where blob: URLs may not resolve.
 * Resolves to null when there is no art.
 */
export async function getArtworkForMediaSession(record) {
  if (!record.savedArt) {
    return null;
  }
  const file = await readArtFile(record.id);
  if (file === null) {
    return null;
  }

  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(reader.result));
    reader.addEventListener('error', () => reject(reader.error));
    reader.readAsDataURL(file);
  });

  let sizes = '';
  try {
    const bitmap = await createImageBitmap(file);
    sizes = `${bitmap.width}x${bitmap.height}`;
    bitmap.close();
  } catch {
    // Unreadable image: the URL is still given, without a size.
  }
  return { src: dataUrl, sizes, type: 'image/jpeg' };
}
