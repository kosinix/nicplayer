// Formatting helpers (pure; the same rules as the desktop's format.js).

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

/** "2026-12-10T14:51:47.946Z" -> "Dec 10, 2026". */
export function formatDate(isoText) {
  const date = new Date(isoText);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** "just now", "5 min ago", "3 h ago", or a date for anything older than a day; "never" for null. */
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

/** The artist, or "Unknown artist" when the computer has none. */
export function formatArtist(track) {
  if (typeof track.artist !== 'string' || track.artist === '') {
    return 'Unknown artist';
  }
  return track.artist;
}
