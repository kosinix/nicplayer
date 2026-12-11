// The phone's track records: what the computer says (from the manifest) plus
// what this phone has (saved file, liked). Pure functions, no browser APIs, so
// they are tested with node --test (tests/pwa/library-records.test.js).
//
// A record:
//   { id, title, artist, durationSec, sha256, size, hasArt, updatedAt, deletedAt,   <- from the manifest
//     savedSha256, savedArt, savedAt, liked, likedAt, keepOffPhone, partialSha256 } <- this phone's own
//
// likedAt:       when the song was liked on this phone (null when not liked, or liked
//                before this field existed). Orders the Liked Songs playlist.
//
// keepOffPhone:  true after "Remove from this phone" (or "Don't download"): Sync now
//                leaves the song on the computer only, until "Download to phone".
// partialSha256: the sha256 a half-downloaded tracks/<id>.mp3.partial belongs to
//                (null when there is none). A resumed download only continues the
//                partial file when the song has not changed on the computer since.

const MANIFEST_FIELDS = ['id', 'title', 'artist', 'durationSec', 'sha256', 'size', 'hasArt', 'updatedAt', 'deletedAt'];

/** A record for a song this phone has never seen before. */
export function newTrackRecord(manifestTrack) {
  const record = {
    savedSha256: null,
    savedArt: false,
    savedAt: null,
    liked: false,
    likedAt: null,
    keepOffPhone: false,
    partialSha256: null,
  };
  for (const field of MANIFEST_FIELDS) {
    record[field] = manifestTrack[field];
  }
  return record;
}

/**
 * Fills in fields added after a record was first stored (records written by
 * Phase 4 have no keepOffPhone / partialSha256).
 */
export function withDefaultPhoneFields(record) {
  const completedRecord = { ...record };
  if (completedRecord.keepOffPhone === undefined) {
    completedRecord.keepOffPhone = false;
  }
  if (completedRecord.partialSha256 === undefined) {
    completedRecord.partialSha256 = null;
  }
  if (completedRecord.likedAt === undefined) {
    completedRecord.likedAt = null;
  }
  return completedRecord;
}

/**
 * Combines the manifest's tracks with the records already on the phone.
 * The manifest's fields win; the phone's own fields (saved file, liked) are kept.
 *
 * The computer lists deleted songs too (with deletedAt), so a song that is missing
 * from the manifest altogether should not happen. If it does, it is treated as
 * deleted on the computer at `missingDeletedAt` (the manifest's serverTime).
 *
 * @returns {object[]} every record, to be written back to IndexedDB
 */
export function mergeManifestTracks(localRecords, manifestTracks, missingDeletedAt) {
  const localRecordById = new Map();
  for (const record of localRecords) {
    localRecordById.set(record.id, record);
  }

  const mergedRecords = [];
  const idsInManifest = new Set();

  for (const manifestTrack of manifestTracks) {
    idsInManifest.add(manifestTrack.id);
    const localRecord = localRecordById.get(manifestTrack.id);
    if (localRecord === undefined) {
      mergedRecords.push(newTrackRecord(manifestTrack));
      continue;
    }

    const mergedRecord = withDefaultPhoneFields(localRecord);
    for (const field of MANIFEST_FIELDS) {
      mergedRecord[field] = manifestTrack[field];
    }
    mergedRecords.push(mergedRecord);
  }

  for (const record of localRecords) {
    const isMissingFromManifest = !idsInManifest.has(record.id);
    if (!isMissingFromManifest) {
      continue;
    }
    const keptRecord = withDefaultPhoneFields(record);
    if (keptRecord.deletedAt === null) {
      keptRecord.deletedAt = missingDeletedAt;
    }
    mergedRecords.push(keptRecord);
  }

  return mergedRecords;
}

/** True when the song's MP3 is stored on this phone. */
export function isSavedOnPhone(record) {
  return record.savedSha256 !== null;
}

/** True when the computer deleted the song. */
export function isDeletedOnComputer(record) {
  return record.deletedAt !== null;
}

/**
 * True when the computer has a version of the song this phone does not:
 * new on the computer, or changed there (e.g. title edited, which rewrites the MP3).
 * Songs deleted on the computer are never downloaded.
 * (This ignores keepOffPhone; see shouldSyncDownload.)
 */
export function needsDownload(record) {
  if (isDeletedOnComputer(record)) {
    return false;
  }
  return record.savedSha256 !== record.sha256;
}

/** True when Sync now should download the song. */
export function shouldSyncDownload(record) {
  if (record.keepOffPhone === true) {
    return false;
  }
  return needsDownload(record);
}

function compareByTitle(first, second) {
  const titleOrder = first.title.localeCompare(second.title, undefined, { sensitivity: 'base' });
  if (titleOrder !== 0) {
    return titleOrder;
  }
  return first.id.localeCompare(second.id);
}

/**
 * Songs that can be played on the phone, sorted by title.
 * hideDeleted: leave out songs deleted on the computer (used when the
 * "Remove songs deleted on the computer" setting is on: their files go at the
 * next sync, so they already disappear from the lists now).
 */
export function listSavedTracks(records, { hideDeleted = false } = {}) {
  const visibleRecords = records.filter((record) => {
    if (!isSavedOnPhone(record)) {
      return false;
    }
    if (hideDeleted && isDeletedOnComputer(record)) {
      return false;
    }
    return true;
  });
  return visibleRecords.sort(compareByTitle);
}

/** Songs Sync now will download, sorted by title. */
export function listTracksToDownload(records) {
  return records.filter(shouldSyncDownload).sort(compareByTitle);
}

/**
 * Songs saved on the phone (current version) whose album art is missing,
 * e.g. because the connection was lost right after the MP3 arrived.
 */
export function listTracksMissingArt(records) {
  return records.filter((record) => {
    if (isDeletedOnComputer(record)) {
      return false;
    }
    if (record.hasArt !== true) {
      return false;
    }
    if (record.savedArt === true) {
      return false;
    }
    const hasCurrentVersion = record.savedSha256 !== null && record.savedSha256 === record.sha256;
    return hasCurrentVersion;
  });
}

/** Songs the user chose to keep on the computer only (still on the computer), sorted by title. */
export function listTracksKeptOffPhone(records) {
  const keptOffRecords = records.filter((record) => {
    if (record.keepOffPhone !== true) {
      return false;
    }
    if (isDeletedOnComputer(record)) {
      return false;
    }
    return !isSavedOnPhone(record);
  });
  return keptOffRecords.sort(compareByTitle);
}

/** Case-insensitive search in title and artist. An empty query matches everything. */
export function filterTracks(records, query) {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (normalizedQuery === '') {
    return records;
  }
  return records.filter((record) => {
    const title = record.title.toLocaleLowerCase();
    const artist = (record.artist ?? '').toLocaleLowerCase();
    const titleMatches = title.includes(normalizedQuery);
    const artistMatches = artist.includes(normalizedQuery);
    return titleMatches || artistMatches;
  });
}
