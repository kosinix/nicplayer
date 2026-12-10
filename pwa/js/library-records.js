// The phone's track records: what the computer says (from the manifest) plus
// what this phone has (saved file, liked). Pure functions, no browser APIs, so
// they are tested with node --test (tests/pwa/library-records.test.js).
//
// A record:
//   { id, title, artist, durationSec, sha256, size, hasArt, updatedAt, deletedAt,   <- from the manifest
//     savedSha256, savedArt, savedAt, liked }                                         <- this phone's own

const MANIFEST_FIELDS = ['id', 'title', 'artist', 'durationSec', 'sha256', 'size', 'hasArt', 'updatedAt', 'deletedAt'];

/** A record for a song this phone has never seen before. */
export function newTrackRecord(manifestTrack) {
  const record = {
    savedSha256: null,
    savedArt: false,
    savedAt: null,
    liked: false,
  };
  for (const field of MANIFEST_FIELDS) {
    record[field] = manifestTrack[field];
  }
  return record;
}

/**
 * Combines the manifest's tracks with the records already on the phone.
 * The manifest's fields win; the phone's own fields (saved file, liked) are kept.
 * Records the manifest no longer mentions are kept unchanged (Phase 5 decides
 * what to do with them).
 *
 * @returns {object[]} every record, to be written back to IndexedDB
 */
export function mergeManifestTracks(localRecords, manifestTracks) {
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

    const mergedRecord = { ...localRecord };
    for (const field of MANIFEST_FIELDS) {
      mergedRecord[field] = manifestTrack[field];
    }
    mergedRecords.push(mergedRecord);
  }

  for (const record of localRecords) {
    const isMissingFromManifest = !idsInManifest.has(record.id);
    if (isMissingFromManifest) {
      mergedRecords.push(record);
    }
  }

  return mergedRecords;
}

/** True when the song's MP3 is stored on this phone. */
export function isSavedOnPhone(record) {
  return record.savedSha256 !== null;
}

/**
 * True when the computer has a version of the song this phone does not:
 * new on the computer, or changed there (e.g. title edited, which rewrites the MP3).
 * Songs deleted on the computer are never downloaded.
 */
export function needsDownload(record) {
  if (record.deletedAt !== null) {
    return false;
  }
  return record.savedSha256 !== record.sha256;
}

function compareByTitle(first, second) {
  const titleOrder = first.title.localeCompare(second.title, undefined, { sensitivity: 'base' });
  if (titleOrder !== 0) {
    return titleOrder;
  }
  return first.id.localeCompare(second.id);
}

/** Songs that can be played on the phone, sorted by title. */
export function listSavedTracks(records) {
  return records.filter(isSavedOnPhone).sort(compareByTitle);
}

/** Songs to download, sorted by title. */
export function listTracksToDownload(records) {
  return records.filter(needsDownload).sort(compareByTitle);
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
