// Playlists on the phone: the records, the edits, and how they meet the
// computer's versions during sync. Pure functions, no browser APIs, tested in
// tests/pwa/playlist-records.test.js.
//
// A playlist record (IndexedDB store "playlists"):
//   { id, name, origin, trackIds, updatedAt, deletedAt,   <- the manifest's fields
//     changedOnPhone }                                     <- true while an edit made on
//                                                            this phone has not reached the computer
//
// How sync treats them (docs/handoff.md section 7.3, step 4):
//  1. Every playlist with changedOnPhone is sent (POST /playlists). The computer
//     keeps whichever version has the newer updatedAt.
//  2. A playlist whose send was answered is no longer "changed on phone"
//     (markPushed), unless it was edited again while the request was on its way.
//  3. The manifest's playlists then replace the phone's (mergeManifestPlaylists),
//     except those still changed on the phone (their send failed), which wait for
//     the next sync.

// Same rule as the desktop (desktop/src/main/playlists/playlist-service.js).
export const MAX_PLAYLIST_NAME_LENGTH = 100;

// Origins the computer accepts from the phone. A playlist made on the computer
// ('desktop') is sent without an origin, and the computer keeps its own.
const ORIGINS_THE_PHONE_MAY_SEND = ['phone', 'radio'];

/** Returns { ok: true, name } (trimmed) or { ok: false, error }. */
export function checkPlaylistName(name) {
  if (typeof name !== 'string') {
    return { ok: false, error: 'The playlist name must be text.' };
  }
  const trimmedName = name.trim();
  if (trimmedName === '') {
    return { ok: false, error: 'Give the playlist a name.' };
  }
  if (trimmedName.length > MAX_PLAYLIST_NAME_LENGTH) {
    return { ok: false, error: `The name is too long (at most ${MAX_PLAYLIST_NAME_LENGTH} characters).` };
  }
  return { ok: true, name: trimmedName };
}

/** A playlist made on this phone. `id` is a new UUID, `nowIso` the corrected time. */
export function newPhonePlaylist({ id, name, nowIso }) {
  return {
    id,
    name,
    origin: 'phone',
    trackIds: [],
    updatedAt: nowIso,
    deletedAt: null,
    changedOnPhone: true,
  };
}

/** A copy of the playlist with `changes` applied, stamped as edited on the phone now. */
export function editPlaylist(playlist, changes, nowIso) {
  return {
    ...playlist,
    ...changes,
    updatedAt: nowIso,
    changedOnPhone: true,
  };
}

/** A playlist record from a manifest playlist (nothing waiting to be sent). */
function recordFromManifest(manifestPlaylist) {
  return {
    id: manifestPlaylist.id,
    name: manifestPlaylist.name,
    origin: manifestPlaylist.origin,
    trackIds: [...manifestPlaylist.trackIds],
    updatedAt: manifestPlaylist.updatedAt,
    deletedAt: manifestPlaylist.deletedAt,
    changedOnPhone: false,
  };
}

/** The playlists the user sees: not deleted, sorted by name. */
export function listVisiblePlaylists(playlists) {
  const visiblePlaylists = playlists.filter((playlist) => playlist.deletedAt === null);
  return visiblePlaylists.sort((first, second) => {
    const nameOrder = first.name.localeCompare(second.name, undefined, { sensitivity: 'base' });
    if (nameOrder !== 0) {
      return nameOrder;
    }
    return first.id.localeCompare(second.id);
  });
}

/**
 * The body items for POST /playlists: every playlist changed on the phone.
 * @returns {Array<{ id, name, trackIds, updatedAt, deletedAt, origin? }>}
 */
export function playlistsToPush(playlists) {
  const items = [];
  for (const playlist of playlists) {
    if (playlist.changedOnPhone !== true) {
      continue;
    }
    const item = {
      id: playlist.id,
      name: playlist.name,
      trackIds: [...playlist.trackIds],
      updatedAt: playlist.updatedAt,
      deletedAt: playlist.deletedAt,
    };
    if (ORIGINS_THE_PHONE_MAY_SEND.includes(playlist.origin)) {
      item.origin = playlist.origin;
    }
    items.push(item);
  }
  return items;
}

/**
 * After the computer answered a POST /playlists: those playlists are no longer
 * waiting to be sent. A playlist edited again during the request (its updatedAt
 * moved on) stays "changed on phone" so the newer edit is sent next time.
 *
 * @param {object[]} playlists    the phone's records now
 * @param {object[]} pushedItems  the items that were sent
 * @returns {object[]} the records, with changedOnPhone updated
 */
export function markPushed(playlists, pushedItems) {
  const pushedUpdatedAtById = new Map();
  for (const item of pushedItems) {
    pushedUpdatedAtById.set(item.id, item.updatedAt);
  }

  return playlists.map((playlist) => {
    if (!pushedUpdatedAtById.has(playlist.id)) {
      return playlist;
    }
    const sentVersionIsStillCurrent = pushedUpdatedAtById.get(playlist.id) === playlist.updatedAt;
    if (!sentVersionIsStillCurrent) {
      return playlist;
    }
    return { ...playlist, changedOnPhone: false };
  });
}

/**
 * The phone's playlists after a manifest: the computer's versions, except
 * playlists changed on the phone that have not been sent yet.
 * Playlists deleted on the computer (and not changed here) are dropped.
 *
 * @returns {object[]} every record to keep
 */
export function mergeManifestPlaylists(localPlaylists, manifestPlaylists) {
  const pendingLocalById = new Map();
  for (const playlist of localPlaylists) {
    if (playlist.changedOnPhone === true) {
      pendingLocalById.set(playlist.id, playlist);
    }
  }

  const mergedPlaylists = [];
  const idsHandled = new Set();

  for (const manifestPlaylist of manifestPlaylists) {
    idsHandled.add(manifestPlaylist.id);
    const pendingLocal = pendingLocalById.get(manifestPlaylist.id);
    if (pendingLocal !== undefined) {
      mergedPlaylists.push(pendingLocal);
      continue;
    }
    const isDeletedOnComputer = manifestPlaylist.deletedAt !== null;
    if (isDeletedOnComputer) {
      continue;
    }
    mergedPlaylists.push(recordFromManifest(manifestPlaylist));
  }

  for (const pendingLocal of pendingLocalById.values()) {
    if (!idsHandled.has(pendingLocal.id)) {
      mergedPlaylists.push(pendingLocal);
    }
  }

  return mergedPlaylists;
}

/** Words for where a playlist was made (Playlists tab). */
export function describeOrigin(origin) {
  if (origin === 'desktop') {
    return 'Made on your computer';
  }
  if (origin === 'phone') {
    return 'Made on this phone';
  }
  if (origin === 'radio') {
    return 'Saved from a radio';
  }
  if (origin === 'liked') {
    return 'Songs you liked';
  }
  return 'Playlist';
}

// ---------------------------------------------------------------------------
// Liked Songs: a core playlist the phone builds from the songs marked liked.
// It is never stored in IndexedDB nor sent to the computer, so it cannot be
// renamed or deleted, and it does not reserve its name: the user can still
// make an ordinary playlist called "Liked Songs".
// ---------------------------------------------------------------------------

// Not a UUID, so it can never clash with a playlist made here or on the computer.
export const LIKED_SONGS_PLAYLIST_ID = 'core:liked-songs';
export const LIKED_SONGS_PLAYLIST_NAME = 'Liked Songs';
export const LIKED_SONGS_ORIGIN = 'liked';

/** True for the Liked Songs core playlist (by id, never by name). */
export function isLikedSongsPlaylistId(playlistId) {
  return playlistId === LIKED_SONGS_PLAYLIST_ID;
}

/**
 * Newest like first. Songs liked before likedAt was recorded have no time:
 * they come after the others, by title.
 */
function compareLikedRecords(first, second) {
  const firstHasTime = typeof first.likedAt === 'string';
  const secondHasTime = typeof second.likedAt === 'string';
  if (firstHasTime && secondHasTime) {
    const timeOrder = second.likedAt.localeCompare(first.likedAt);
    if (timeOrder !== 0) {
      return timeOrder;
    }
  }
  if (firstHasTime && !secondHasTime) {
    return -1;
  }
  if (!firstHasTime && secondHasTime) {
    return 1;
  }
  const titleOrder = first.title.localeCompare(second.title, undefined, { sensitivity: 'base' });
  if (titleOrder !== 0) {
    return titleOrder;
  }
  return first.id.localeCompare(second.id);
}

/**
 * The Liked Songs playlist built from the track records, or null when no song
 * is liked (the playlist is then hidden). Songs deleted on the computer are left out.
 *
 * @param {object[]} records  the phone's track records
 * @returns {object|null}
 */
export function buildLikedSongsPlaylist(records) {
  const likedRecords = [];
  for (const record of records) {
    if (record.liked !== true) {
      continue;
    }
    const isDeletedOnComputer = record.deletedAt !== null && record.deletedAt !== undefined;
    if (isDeletedOnComputer) {
      continue;
    }
    likedRecords.push(record);
  }

  if (likedRecords.length === 0) {
    return null;
  }

  likedRecords.sort(compareLikedRecords);
  const trackIds = likedRecords.map((record) => record.id);
  return {
    id: LIKED_SONGS_PLAYLIST_ID,
    name: LIKED_SONGS_PLAYLIST_NAME,
    origin: LIKED_SONGS_ORIGIN,
    isCore: true,
    trackIds,
    updatedAt: null,
    deletedAt: null,
    changedOnPhone: false,
  };
}
