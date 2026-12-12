// The pure part of the nicplayer-media:// protocol: which file does a URL ask for?
// Kept free of Electron so it can be unit-tested.
//
// URL shapes (the only two the protocol serves):
//   nicplayer-media://track/<videoId>/audio   the MP3 or M4A
//   nicplayer-media://track/<videoId>/art     the square JPG
// A query string (e.g. "?v=<hash>", used by the UI to avoid stale caches after a
// tag edit) is allowed and ignored.
//
// Security: the renderer only chooses a video ID. The file path always comes from
// the database, and its file name must be exactly "<videoId>.mp3" or "<videoId>.m4a"
// (audio) / "<videoId>.jpg" (art),
// so a request can never read any other file on the computer.

import path from 'node:path';
import { findAudioFormatByFilePath } from '../audio-formats.js';
import { VIDEO_ID_PATTERN } from '../ytdlp/youtube-url.js';

export const MEDIA_SCHEME = 'nicplayer-media';

// The audio's extension and type depend on the file (see audio-formats.js).
const MEDIA_KINDS = {
  audio: {},
  art: { extension: '.jpg', contentType: 'image/jpeg' },
};

/** Builds the URL for a track's audio or art (used in tests and documentation). */
export function buildMediaUrl(trackId, kind) {
  return `${MEDIA_SCHEME}://track/${trackId}/${kind}`;
}

/**
 * Returns { ok: true, trackId, kind } or { ok: false, status, error }.
 */
export function parseMediaUrl(urlText) {
  let url;
  try {
    url = new URL(urlText);
  } catch {
    return { ok: false, status: 400, error: 'Not a valid URL.' };
  }

  if (url.protocol !== `${MEDIA_SCHEME}:`) {
    return { ok: false, status: 400, error: `Wrong scheme: ${url.protocol}` };
  }
  if (url.hostname !== 'track') {
    return { ok: false, status: 404, error: `Unknown media type "${url.hostname}".` };
  }

  // "/<videoId>/<kind>" -> ["", "<videoId>", "<kind>"]
  const pathParts = url.pathname.split('/');
  if (pathParts.length !== 3) {
    return { ok: false, status: 404, error: 'Expected /<videoId>/audio or /<videoId>/art.' };
  }

  const trackId = pathParts[1];
  const kind = pathParts[2];

  if (!VIDEO_ID_PATTERN.test(trackId)) {
    return { ok: false, status: 400, error: 'Not a valid track ID.' };
  }
  const kindIsKnown = Object.hasOwn(MEDIA_KINDS, kind);
  if (!kindIsKnown) {
    return { ok: false, status: 404, error: `Unknown media kind "${kind}".` };
  }

  return { ok: true, trackId, kind };
}

/**
 * Picks the file for a track from its database row.
 * Returns { ok: true, filePath, contentType } or { ok: false, status, error }.
 */
export function resolveMediaFile(track, trackId, kind) {
  if (track === null) {
    return { ok: false, status: 404, error: 'No such track.' };
  }
  if (track.deletedAt !== null) {
    return { ok: false, status: 404, error: 'This track was deleted.' };
  }

  let filePath;
  if (kind === 'audio') {
    filePath = track.filePath;
  } else {
    filePath = track.artPath;
  }
  if (filePath === null || filePath === undefined || filePath === '') {
    return { ok: false, status: 404, error: `This track has no ${kind} file.` };
  }

  let extension;
  let contentType;
  if (kind === 'audio') {
    const audioFormat = findAudioFormatByFilePath(filePath);
    if (audioFormat === null) {
      return { ok: false, status: 403, error: 'The stored audio file is not an MP3 or M4A.' };
    }
    extension = audioFormat.extension;
    contentType = audioFormat.contentType;
  } else {
    extension = MEDIA_KINDS.art.extension;
    contentType = MEDIA_KINDS.art.contentType;
  }

  const expectedFileName = `${trackId}${extension}`;
  const actualFileName = path.basename(filePath);
  if (actualFileName !== expectedFileName) {
    return { ok: false, status: 403, error: 'The stored file name does not match the track.' };
  }

  return { ok: true, filePath, contentType };
}
