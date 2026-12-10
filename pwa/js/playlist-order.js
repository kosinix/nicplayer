// Copy of desktop/src/main/playlists/playlist-order.js (the PWA is deployed on its
// own, so it cannot import from the desktop folder). Keep the two in step.
// Pure functions that compute a playlist's new list of track IDs.
// They never change the array they are given; each returns a new array.
// The playlist service then saves the result with replaceTrackIds().

/**
 * Appends trackIdsToAdd to currentTrackIds, skipping songs that are already in
 * the playlist (and repeats inside trackIdsToAdd itself).
 * Returns { trackIds, addedCount, skippedCount }.
 */
export function appendWithoutDuplicates(currentTrackIds, trackIdsToAdd) {
  const result = [...currentTrackIds];
  const alreadyPresent = new Set(currentTrackIds);
  let addedCount = 0;
  let skippedCount = 0;

  for (const trackId of trackIdsToAdd) {
    if (alreadyPresent.has(trackId)) {
      skippedCount += 1;
      continue;
    }
    result.push(trackId);
    alreadyPresent.add(trackId);
    addedCount += 1;
  }

  return { trackIds: result, addedCount, skippedCount };
}

/** Removes the item at index. Returns null when the index is out of range. */
export function removeAtIndex(trackIds, index) {
  const indexIsValid = Number.isInteger(index) && index >= 0 && index < trackIds.length;
  if (!indexIsValid) {
    return null;
  }
  const result = [...trackIds];
  result.splice(index, 1);
  return result;
}

/**
 * Moves the item at fromIndex so that it ends up at toIndex.
 * Returns null when either index is out of range.
 */
export function moveItem(trackIds, fromIndex, toIndex) {
  const fromIsValid = Number.isInteger(fromIndex) && fromIndex >= 0 && fromIndex < trackIds.length;
  if (!fromIsValid) {
    return null;
  }
  const toIsValid = Number.isInteger(toIndex) && toIndex >= 0 && toIndex < trackIds.length;
  if (!toIsValid) {
    return null;
  }
  const result = [...trackIds];
  const [movedTrackId] = result.splice(fromIndex, 1);
  result.splice(toIndex, 0, movedTrackId);
  return result;
}
