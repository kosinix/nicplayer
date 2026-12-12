// Playsesh: automatic playlists made from the songs you listen to.
//
// The rules (decided with the owner, 2026-12-12; changed 2026-12-12):
// - Every song that plays is added once it has played for
//   SONG_JOINS_AFTER_SECONDS, or when it ends if it is shorter: songs you tap
//   or "Play next", and songs that simply follow the previous one.
// - Each song is in a Playsesh once, in the order it was first added. A
//   Playsesh plays back in that order.
// - All songs of one calendar day (the phone's own clock) go into the same
//   Playsesh. The first song on a new day starts a new one.
// - Playing a Playsesh again makes it the current one: songs heard while it is
//   current are added to it, also on a later day, until the day changes.
// - "Start new" makes the next song start a new Playsesh on the same day.
// - Skipping a song (Next) after it played at least SKIP_REMOVES_AFTER_SECONDS
//   but before SONG_JOINS_AFTER_SECONDS takes it out of the current Playsesh
//   (you heard it and did not want it). This is the only way a song leaves on
//   its own. A skip in the first seconds (flipping through songs) and a skip
//   later on change nothing. A desktop setting turns this rule off (manifest
//   phoneSettings.playseshSkipRemoves, readSkipRemoves); it is on by default.
//
// No DOM and no database here, so the rules can be tested with node --test
// (tests/pwa/playsesh-records.test.js). Every function returns new objects.
//
// Record shape (IndexedDB store "playseshes", keyPath "id"):
//   { id, createdAt, lastActiveAt, trackIds: string[] }
//   lastActiveAt: when a song was last added, or the Playsesh was last started.
//   Records made before 2026-12-12 also have skipCounts, which is no longer used.

export const SONG_JOINS_AFTER_SECONDS = 30;
export const SKIP_REMOVES_AFTER_SECONDS = 3;

/** Does skipping a song after `secondsPlayed` take it out of the Playsesh? */
export function isRemovingSkip(secondsPlayed) {
  if (secondsPlayed < SKIP_REMOVES_AFTER_SECONDS) {
    return false; // flipping through songs
  }
  if (secondsPlayed >= SONG_JOINS_AFTER_SECONDS) {
    return false; // listened long enough: the song stays
  }
  return true;
}

/**
 * The skip rule switch from the manifest's phoneSettings: true or false, or
 * null when it is missing or not valid (an older computer app sends none).
 */
export function readSkipRemoves(phoneSettings) {
  if (typeof phoneSettings !== 'object') {
    return null;
  }
  if (phoneSettings === null) {
    return null;
  }
  const value = phoneSettings.playseshSkipRemoves;
  if (typeof value !== 'boolean') {
    return null;
  }
  return value;
}

/** "2026-12-12" for the date as the phone's clock sees it (not UTC). */
export function localDayKey(date) {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function newPlaysesh({ id, nowIso }) {
  return {
    id,
    createdAt: nowIso,
    lastActiveAt: nowIso,
    trackIds: [],
  };
}

/**
 * The Playsesh new songs go into, or null when the next song must start a new one.
 * @param {object[]} playseshes
 * @param {string|null} currentPlayseshId  the one last started or added to (null after "Start new")
 * @param {Date} now
 */
export function findCurrentPlaysesh(playseshes, currentPlayseshId, now) {
  if (currentPlayseshId === null) {
    return null;
  }
  const playsesh = playseshes.find((candidate) => candidate.id === currentPlayseshId);
  if (playsesh === undefined) {
    return null;
  }
  const lastActiveDay = localDayKey(new Date(playsesh.lastActiveAt));
  const today = localDayKey(now);
  if (lastActiveDay !== today) {
    return null;
  }
  return playsesh;
}

/** Adds a song that played at the end (if it is not in already). */
export function addPlayedTrack(playsesh, trackId, nowIso) {
  let trackIds = playsesh.trackIds;
  const isAlreadyIn = trackIds.includes(trackId);
  if (!isAlreadyIn) {
    trackIds = [...trackIds, trackId];
  }
  return { ...playsesh, trackIds, lastActiveAt: nowIso };
}

/** Playing the Playsesh again: it becomes the current one today. */
export function markStarted(playsesh, nowIso) {
  return { ...playsesh, lastActiveAt: nowIso };
}

export function removeTrack(playsesh, trackId) {
  const trackIds = playsesh.trackIds.filter((candidateId) => candidateId !== trackId);
  return { ...playsesh, trackIds };
}

/** Most recently active first. */
export function sortForList(playseshes) {
  return [...playseshes].sort((first, second) => {
    if (first.lastActiveAt > second.lastActiveAt) {
      return -1;
    }
    if (first.lastActiveAt < second.lastActiveAt) {
      return 1;
    }
    return 0;
  });
}

/**
 * The name shown for a Playsesh: "Today", "Yesterday" or "Sat, Dec 12" (with the year
 * when it is not this year), from the day it started.
 */
export function describeDay(createdAtIso, now) {
  const createdAt = new Date(createdAtIso);
  const createdDay = localDayKey(createdAt);
  if (createdDay === localDayKey(now)) {
    return 'Today';
  }
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (createdDay === localDayKey(yesterday)) {
    return 'Yesterday';
  }
  const options = { weekday: 'short', month: 'short', day: 'numeric' };
  const isThisYear = createdAt.getFullYear() === now.getFullYear();
  if (!isThisYear) {
    options.year = 'numeric';
  }
  return createdAt.toLocaleDateString('en-US', options);
}

/**
 * The artists heard most in a Playsesh, most songs first (ties keep their order), at most `limit`.
 * @param {string[]} artistNames  one entry per song, in Playsesh order ('' for unknown)
 */
export function topArtists(artistNames, limit) {
  const countByArtist = new Map();
  for (const artistName of artistNames) {
    if (artistName === '') {
      continue;
    }
    const previousCount = countByArtist.get(artistName) ?? 0;
    countByArtist.set(artistName, previousCount + 1);
  }
  // Map keeps insertion order, and sort() is stable, so ties stay in Playsesh order.
  const artists = [...countByArtist.keys()];
  artists.sort((first, second) => countByArtist.get(second) - countByArtist.get(first));
  return artists.slice(0, limit);
}
