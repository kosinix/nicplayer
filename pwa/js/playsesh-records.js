// Playsesh: automatic playlists made from the songs you pick yourself.
//
// The rules (decided with the owner, 2026-12-12):
// - A song counts as "picked" when you choose it yourself (tap it in the Library
//   or a playlist, or "Play next"), not when it simply follows the previous song.
//   It is added once it has played for PICK_COUNTS_AFTER_SECONDS (a mis-tap that
//   you skip at once is not added).
// - Each song is in a Playsesh once, in the order you first picked it. A Playsesh
//   plays back in that order.
// - All picks of one calendar day (the phone's own clock) go into the same
//   Playsesh. The first pick on a new day starts a new one.
// - Playing a Playsesh again makes it the current one: songs you pick while
//   it is current are added to it, also on a later day, until the day changes.
// - "Start new" makes the next pick start a new Playsesh on the same day.
// - While a Playsesh plays, a song skipped `skipLimit` times in a row is taken out of
//   it (the limit is set on the computer, 0 = never). Listening to the end resets the count.
//
// No DOM and no database here, so the rules can be tested with node --test
// (tests/pwa/playsesh-records.test.js). Every function returns new objects.
//
// Record shape (IndexedDB store "playseshes", keyPath "id"):
//   { id, createdAt, lastActiveAt, trackIds: string[], skipCounts: { [trackId]: number } }
//   lastActiveAt: when a song was last added, or the Playsesh was last started.

export const PICK_COUNTS_AFTER_SECONDS = 30;
export const DEFAULT_SKIP_LIMIT = 3;
export const MAX_SKIP_LIMIT = 20;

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
    skipCounts: {},
  };
}

/**
 * The Playsesh new picks go into, or null when the next pick must start a new one.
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

/** Adds a picked song at the end (if it is not in already) and resets its skip count. */
export function addPickedTrack(playsesh, trackId, nowIso) {
  let trackIds = playsesh.trackIds;
  const isAlreadyIn = trackIds.includes(trackId);
  if (!isAlreadyIn) {
    trackIds = [...trackIds, trackId];
  }
  const skipCounts = withoutKey(playsesh.skipCounts, trackId);
  return { ...playsesh, trackIds, skipCounts, lastActiveAt: nowIso };
}

/** Playing the Playsesh again: it becomes the current one today. */
export function markStarted(playsesh, nowIso) {
  return { ...playsesh, lastActiveAt: nowIso };
}

/**
 * A song of this Playsesh was skipped while the Playsesh played.
 * Returns { playsesh, removed }: removed is true when the song was taken out.
 */
export function recordSkip(playsesh, trackId, skipLimit) {
  const isInPlaysesh = playsesh.trackIds.includes(trackId);
  if (!isInPlaysesh) {
    return { playsesh, removed: false };
  }

  const previousCount = playsesh.skipCounts[trackId] ?? 0;
  const newCount = previousCount + 1;
  const removalIsOn = skipLimit > 0;
  const reachedLimit = newCount >= skipLimit;
  if (removalIsOn && reachedLimit) {
    return { playsesh: removeTrack(playsesh, trackId), removed: true };
  }

  const skipCounts = { ...playsesh.skipCounts, [trackId]: newCount };
  return { playsesh: { ...playsesh, skipCounts }, removed: false };
}

/** A song of this Playsesh was listened to the end: its skips no longer count. */
export function recordCompleted(playsesh, trackId) {
  const hasSkips = playsesh.skipCounts[trackId] !== undefined;
  if (!hasSkips) {
    return playsesh;
  }
  return { ...playsesh, skipCounts: withoutKey(playsesh.skipCounts, trackId) };
}

export function removeTrack(playsesh, trackId) {
  const trackIds = playsesh.trackIds.filter((candidateId) => candidateId !== trackId);
  const skipCounts = withoutKey(playsesh.skipCounts, trackId);
  return { ...playsesh, trackIds, skipCounts };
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

/** The skip limit from the manifest's phoneSettings, or null when it is missing or not valid. */
export function readSkipLimit(phoneSettings) {
  if (typeof phoneSettings !== 'object' || phoneSettings === null) {
    return null;
  }
  const value = phoneSettings.playseshSkipLimit;
  if (!Number.isInteger(value)) {
    return null;
  }
  if (value < 0) {
    return null;
  }
  if (value > MAX_SKIP_LIMIT) {
    return null;
  }
  return value;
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
 * The artists heard most in a Playsesh, most songs first (ties keep pick order), at most `limit`.
 * @param {string[]} artistNames  one entry per song, in pick order ('' for unknown)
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
  // Map keeps insertion order, and sort() is stable, so ties stay in pick order.
  const artists = [...countByArtist.keys()];
  artists.sort((first, second) => countByArtist.get(second) - countByArtist.get(first));
  return artists.slice(0, limit);
}

function withoutKey(object, key) {
  const copy = { ...object };
  delete copy[key];
  return copy;
}
