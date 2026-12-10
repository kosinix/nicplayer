// Decisions made by "Sync now" that do not need the browser: which song files to
// delete, and how to cut long lists into the batches the computer accepts.
// Pure functions, tested in tests/pwa/sync-plan.test.js.

import { isDeletedOnComputer } from './library-records.js';

// Limits of the desktop's LAN API (desktop/src/main/lan/phone-changes.js).
export const MAX_EVENTS_PER_REQUEST = 1000;
export const MAX_PLAYLISTS_PER_REQUEST = 500;

/** True when the phone still has any file of the song (MP3, art, or a half download). */
function hasAnyFileOnPhone(record) {
  if (record.savedSha256 !== null) {
    return true;
  }
  if (record.savedArt === true) {
    return true;
  }
  return record.partialSha256 !== null && record.partialSha256 !== undefined;
}

/**
 * Which songs' files to delete because the computer deleted them.
 *
 * @param {object[]} records
 * @param {object} options
 * @param {boolean} options.removeDeletedSongs       the "Remove songs deleted on the computer" setting
 * @param {string|null} options.currentlyPlayingId  the song loaded in the player; its file stays
 *                                                  until a later sync so the music never stops mid-song
 * @returns {{ idsToDelete: string[], idsPostponed: string[] }}
 */
export function planDeletions(records, { removeDeletedSongs, currentlyPlayingId }) {
  const idsToDelete = [];
  const idsPostponed = [];
  if (!removeDeletedSongs) {
    return { idsToDelete, idsPostponed };
  }

  for (const record of records) {
    if (!isDeletedOnComputer(record)) {
      continue;
    }
    if (!hasAnyFileOnPhone(record)) {
      continue;
    }
    if (record.id === currentlyPlayingId) {
      idsPostponed.push(record.id);
      continue;
    }
    idsToDelete.push(record.id);
  }
  return { idsToDelete, idsPostponed };
}

/** Cuts a list into pieces of at most `batchSize` items, in order. */
export function splitIntoBatches(items, batchSize) {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error(`The batch size must be a whole number of at least 1 (got ${batchSize}).`);
  }
  const batches = [];
  for (let start = 0; start < items.length; start += batchSize) {
    batches.push(items.slice(start, start + batchSize));
  }
  return batches;
}
