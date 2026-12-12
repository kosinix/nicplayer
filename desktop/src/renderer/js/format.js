// Formatting helpers and the media URLs for tracks.

import { createElement } from './dom.js';
import { createIcon } from './icons.js';

/** 222 -> "3:42", 3725 -> "1:02:05". Returns "" for unknown durations. */
export function formatDuration(totalSeconds) {
  const isKnown = typeof totalSeconds === 'number' && Number.isFinite(totalSeconds) && totalSeconds >= 0;
  if (!isKnown) {
    return '';
  }
  const roundedSeconds = Math.floor(totalSeconds);
  const hours = Math.floor(roundedSeconds / 3600);
  const minutes = Math.floor((roundedSeconds % 3600) / 60);
  const seconds = String(roundedSeconds % 60).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`;
  }
  return `${minutes}:${seconds}`;
}

/** 1536 -> "1.5 KB", 52428800 -> "50.0 MB". */
export function formatBytes(byteCount) {
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let value = byteCount;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value = value / 1024;
    unitIndex += 1;
  }
  if (unitIndex === 0) {
    return `${value} ${units[0]}`;
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

/** "2026-12-10T14:51:47.946Z" -> a short local date such as "Dec 10, 2026". */
export function formatDate(isoText) {
  const date = new Date(isoText);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** "Artist – Title", or just the title when the artist is unknown. */
export function formatTrackName(track) {
  if (track.artist === '') {
    return track.title;
  }
  return `${track.artist} – ${track.title}`;
}

/**
 * "M4A" or "MP3", from the extension of the track's file. Songs downloaded
 * before the format setting existed are MP3; new ones follow Settings.
 */
export function formatAudioType(track) {
  const lowerCasePath = String(track.filePath ?? '').toLowerCase();
  if (lowerCasePath.endsWith('.m4a')) {
    return 'M4A';
  }
  return 'MP3';
}

/** "M4A" or "MP3" for a download job (jobs added before the setting existed are MP3). */
export function formatJobAudioType(job) {
  if (job.options.audioFormat === 'm4a') {
    return 'M4A';
  }
  return 'MP3';
}

// ---------------------------------------------------------------------------
// Media URLs (served by the nicplayer-media:// protocol in the main process)
// ---------------------------------------------------------------------------

/**
 * The "?v=" part changes when the file changes (tag edits change the hash), so
 * the browser never plays a stale cached copy.
 */
export function getAudioUrl(track) {
  const version = track.sha256.slice(0, 12);
  return `nicplayer-media://track/${track.id}/audio?v=${version}`;
}

/** Returns null when the track has no saved JPG. */
export function getArtUrl(track) {
  if (track.artPath === null) {
    return null;
  }
  return `nicplayer-media://track/${track.id}/art`;
}

/**
 * The album art as an element: the JPG when there is one, otherwise (or when it
 * fails to load) a placeholder with a music note.
 * sizeClass: 'artwork-small' | 'artwork-medium' | 'artwork-card' | ''.
 */
export function createArtwork(track, sizeClass) {
  const container = createElement('div', { className: `artwork ${sizeClass}` });
  const artUrl = track === null ? null : getArtUrl(track);

  function showPlaceholder() {
    container.replaceChildren(createIcon('music', 24));
  }

  if (artUrl === null) {
    showPlaceholder();
    return container;
  }

  const image = createElement('img', { attributes: { src: artUrl, alt: '', loading: 'lazy', draggable: 'false' } });
  image.addEventListener('error', showPlaceholder);
  container.append(image);
  return container;
}

/**
 * "2026-12-10T14:51:47.946Z" -> "just now", "5 min ago", "3 h ago", or a date
 * for anything older than a day. Returns "never" for null.
 */
export function formatTimeAgo(isoText, now = Date.now()) {
  if (isoText === null || isoText === undefined) {
    return 'never';
  }
  const time = Date.parse(isoText);
  if (Number.isNaN(time)) {
    return 'unknown';
  }
  const secondsAgo = Math.max(0, Math.round((now - time) / 1000));
  if (secondsAgo < 60) {
    return 'just now';
  }
  const minutesAgo = Math.floor(secondsAgo / 60);
  if (minutesAgo < 60) {
    return `${minutesAgo} min ago`;
  }
  const hoursAgo = Math.floor(minutesAgo / 60);
  if (hoursAgo < 24) {
    return `${hoursAgo} h ago`;
  }
  return formatDate(isoText);
}
