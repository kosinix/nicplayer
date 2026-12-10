// Changes the phone sends to the desktop: play events (POST /events) and
// playlists made or edited on the phone (POST /playlists).
//
// Every item in a batch is checked first. If one is invalid, the whole batch is
// refused with a message naming the item, and nothing is stored. The phone keeps
// its pending changes and can try again after it is fixed.
//
// Playlist conflict rule: the newer updatedAt wins.
// - A playlist the desktop does not know is created (origin 'phone', or 'radio' for
//   a radio the phone saved). If it arrives already deleted, it is ignored.
// - For a playlist both sides know, the phone's version is applied only if its
//   updatedAt is later than the desktop's. Otherwise the desktop's version is kept,
//   and the phone gets it back from the next manifest.
// - When the phone's version wins, the desktop stores its own current time as
//   updated_at (not the phone's), so the desktop's timestamps always move forward.
// Note: this compares the phone's clock with the desktop's. Both are normally set
// by the network, so a few seconds apart at most; the manifest's serverTime lets the
// phone correct a larger difference (Phase 5).

import { VIDEO_ID_PATTERN } from '../ytdlp/youtube-url.js';
import { checkPlaylistName } from '../playlists/playlist-service.js';

export const MAX_EVENTS_PER_BATCH = 1000;
export const MAX_PLAYLISTS_PER_BATCH = 500;
export const MAX_TRACKS_PER_PLAYLIST = 5000;

const EVENT_TYPES = ['play', 'skip', 'complete', 'like'];
const PHONE_PLAYLIST_ORIGINS = ['phone', 'radio'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Returns the time in milliseconds, or null when the text is not a date. */
function parseTimestamp(text) {
  if (typeof text !== 'string' || text === '') {
    return null;
  }
  const milliseconds = Date.parse(text);
  if (Number.isNaN(milliseconds)) {
    return null;
  }
  return milliseconds;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/**
 * Checks a POST /events body: { events: [{ trackId, event, at }] }.
 * Returns { ok: true, events } (normalised) or { ok: false, error }.
 */
export function validateEventsBody(body) {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'The body must be a JSON object: { "events": [...] }.' };
  }
  if (!Array.isArray(body.events)) {
    return { ok: false, error: '"events" must be a list.' };
  }
  if (body.events.length > MAX_EVENTS_PER_BATCH) {
    return { ok: false, error: `Too many events in one request (at most ${MAX_EVENTS_PER_BATCH}). Send them in parts.` };
  }

  const events = [];
  for (const [index, item] of body.events.entries()) {
    const label = `events[${index}]`;
    if (!isPlainObject(item)) {
      return { ok: false, error: `${label} must be an object.` };
    }
    if (typeof item.trackId !== 'string' || !VIDEO_ID_PATTERN.test(item.trackId)) {
      return { ok: false, error: `${label}.trackId is not a valid track ID.` };
    }
    if (!EVENT_TYPES.includes(item.event)) {
      return { ok: false, error: `${label}.event must be one of: ${EVENT_TYPES.join(', ')}.` };
    }
    const atMilliseconds = parseTimestamp(item.at);
    if (atMilliseconds === null) {
      return { ok: false, error: `${label}.at must be a date and time (ISO 8601).` };
    }
    // Stored in the same form as every other timestamp in the database.
    events.push({ trackId: item.trackId, event: item.event, at: new Date(atMilliseconds).toISOString() });
  }
  return { ok: true, events };
}

/**
 * Stores play events. Events for tracks the desktop no longer has are kept too:
 * they are history, and play_events has no link to the tracks table.
 */
export function storePhoneEvents({ body, deviceId, playEventsRepository }) {
  const validation = validateEventsBody(body);
  if (!validation.ok) {
    return validation;
  }
  playEventsRepository.insertMany(validation.events, deviceId);
  return { ok: true, acceptedCount: validation.events.length };
}

// ---------------------------------------------------------------------------
// Playlists
// ---------------------------------------------------------------------------

function validatePlaylistItem(item, label) {
  if (!isPlainObject(item)) {
    return { ok: false, error: `${label} must be an object.` };
  }
  if (typeof item.id !== 'string' || !UUID_PATTERN.test(item.id)) {
    return { ok: false, error: `${label}.id must be a UUID.` };
  }

  const nameCheck = checkPlaylistName(item.name);
  if (!nameCheck.ok) {
    return { ok: false, error: `${label}.name: ${nameCheck.error}` };
  }

  if (!Array.isArray(item.trackIds)) {
    return { ok: false, error: `${label}.trackIds must be a list.` };
  }
  if (item.trackIds.length > MAX_TRACKS_PER_PLAYLIST) {
    return { ok: false, error: `${label} has too many songs (at most ${MAX_TRACKS_PER_PLAYLIST}).` };
  }
  for (const trackId of item.trackIds) {
    const isValidTrackId = typeof trackId === 'string' && VIDEO_ID_PATTERN.test(trackId);
    if (!isValidTrackId) {
      return { ok: false, error: `${label}.trackIds contains an invalid track ID.` };
    }
  }

  const updatedAtMilliseconds = parseTimestamp(item.updatedAt);
  if (updatedAtMilliseconds === null) {
    return { ok: false, error: `${label}.updatedAt must be a date and time (ISO 8601).` };
  }

  let isDeleted = false;
  const hasDeletedAt = item.deletedAt !== undefined && item.deletedAt !== null;
  if (hasDeletedAt) {
    if (parseTimestamp(item.deletedAt) === null) {
      return { ok: false, error: `${label}.deletedAt must be a date and time, or null.` };
    }
    isDeleted = true;
  }

  let origin = 'phone';
  if (item.origin !== undefined) {
    if (!PHONE_PLAYLIST_ORIGINS.includes(item.origin)) {
      return { ok: false, error: `${label}.origin must be one of: ${PHONE_PLAYLIST_ORIGINS.join(', ')}.` };
    }
    origin = item.origin;
  }

  return {
    ok: true,
    playlist: {
      id: item.id.toLowerCase(),
      name: nameCheck.name,
      trackIds: item.trackIds,
      updatedAtMilliseconds,
      isDeleted,
      origin,
    },
  };
}

/**
 * Checks a POST /playlists body: { playlists: [{ id, name, trackIds, updatedAt, deletedAt, origin? }] }.
 * Returns { ok: true, playlists } or { ok: false, error }.
 */
export function validatePlaylistsBody(body) {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'The body must be a JSON object: { "playlists": [...] }.' };
  }
  if (!Array.isArray(body.playlists)) {
    return { ok: false, error: '"playlists" must be a list.' };
  }
  if (body.playlists.length > MAX_PLAYLISTS_PER_BATCH) {
    return { ok: false, error: `Too many playlists in one request (at most ${MAX_PLAYLISTS_PER_BATCH}).` };
  }

  const playlists = [];
  const seenIds = new Set();
  for (const [index, item] of body.playlists.entries()) {
    const label = `playlists[${index}]`;
    const check = validatePlaylistItem(item, label);
    if (!check.ok) {
      return check;
    }
    if (seenIds.has(check.playlist.id)) {
      return { ok: false, error: `${label}: the same playlist ID appears twice in this request.` };
    }
    seenIds.add(check.playlist.id);
    playlists.push(check.playlist);
  }
  return { ok: true, playlists };
}

/**
 * Keeps only songs the desktop has (and that are not deleted), without repeats,
 * in the phone's order. Same rule as adding songs on the desktop.
 */
function keepKnownTracks(trackIds, tracksRepository) {
  const keptTrackIds = [];
  for (const trackId of trackIds) {
    if (keptTrackIds.includes(trackId)) {
      continue;
    }
    const track = tracksRepository.findById(trackId);
    if (track === null) {
      continue;
    }
    if (track.deletedAt !== null) {
      continue;
    }
    keptTrackIds.push(trackId);
  }
  return keptTrackIds;
}

/** Applies one validated playlist. Returns { id, outcome, droppedTrackCount }. */
function applyOnePlaylist(incoming, { playlistsRepository, tracksRepository }) {
  const existing = playlistsRepository.findById(incoming.id);

  if (existing === null) {
    if (incoming.isDeleted) {
      // Made and deleted on the phone before it ever synced: nothing to do.
      return { id: incoming.id, outcome: 'ignored-unknown-deleted', droppedTrackCount: 0 };
    }
    const trackIds = keepKnownTracks(incoming.trackIds, tracksRepository);
    playlistsRepository.create({ id: incoming.id, name: incoming.name, origin: incoming.origin });
    playlistsRepository.replaceTrackIds(incoming.id, trackIds);
    return { id: incoming.id, outcome: 'created', droppedTrackCount: incoming.trackIds.length - trackIds.length };
  }

  const desktopUpdatedAtMilliseconds = Date.parse(existing.updatedAt);
  const phoneVersionIsNewer = incoming.updatedAtMilliseconds > desktopUpdatedAtMilliseconds;
  if (!phoneVersionIsNewer) {
    return { id: incoming.id, outcome: 'kept-computer-version', droppedTrackCount: 0 };
  }

  if (incoming.isDeleted) {
    if (existing.deletedAt === null) {
      playlistsRepository.softDelete(incoming.id);
    }
    return { id: incoming.id, outcome: 'deleted', droppedTrackCount: 0 };
  }

  const trackIds = keepKnownTracks(incoming.trackIds, tracksRepository);
  playlistsRepository.applyPhoneVersion(incoming.id, { name: incoming.name, trackIds });
  return { id: incoming.id, outcome: 'updated', droppedTrackCount: incoming.trackIds.length - trackIds.length };
}

/**
 * Applies a POST /playlists body.
 * Returns { ok: true, results: [{ id, outcome, droppedTrackCount }] } or { ok: false, error }.
 * outcome: created | updated | deleted | kept-computer-version | ignored-unknown-deleted
 */
export function applyPhonePlaylists({ body, playlistsRepository, tracksRepository, runInTransaction }) {
  const validation = validatePlaylistsBody(body);
  if (!validation.ok) {
    return validation;
  }

  const results = [];
  // All playlists of one request are stored together, or none (e.g. if the disk is full).
  runInTransaction(() => {
    for (const incoming of validation.playlists) {
      const result = applyOnePlaylist(incoming, { playlistsRepository, tracksRepository });
      results.push(result);
    }
  });
  return { ok: true, results };
}
