// Recognizes YouTube video links and turns them into one canonical form.
// Pure functions: no Electron or file system access, so they are easy to test.

// YouTube video IDs are 11 characters from this alphabet.
export const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

// Hosts that serve the normal "watch?v=<id>" style pages.
const WATCH_PAGE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
]);

// Short links: https://youtu.be/<id>
const SHORT_LINK_HOSTS = new Set(['youtu.be', 'www.youtu.be']);

function parseUrlOrNull(text) {
  try {
    return new URL(text.trim());
  } catch {
    return null;
  }
}

// Reads the video ID from the path for links like /shorts/<id>, /live/<id>, /embed/<id>.
function findIdInPathSegments(pathname) {
  const segments = pathname.split('/').filter((segment) => segment !== '');
  const prefixesThatCarryAnId = ['shorts', 'live', 'embed', 'v'];
  if (segments.length >= 2 && prefixesThatCarryAnId.includes(segments[0])) {
    return segments[1];
  }
  return null;
}

/**
 * Checks a pasted link and extracts the YouTube video ID.
 * Returns { ok: true, videoId, canonicalUrl } or { ok: false, error }.
 */
export function parseYouTubeVideoUrl(text) {
  if (typeof text !== 'string' || text.trim() === '') {
    return { ok: false, error: 'Paste a YouTube link first.' };
  }

  const url = parseUrlOrNull(text);
  if (url === null) {
    return { ok: false, error: 'That does not look like a web link.' };
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, error: 'Only http and https links are supported.' };
  }

  const host = url.hostname.toLowerCase();
  let videoId = null;

  if (SHORT_LINK_HOSTS.has(host)) {
    videoId = url.pathname.slice(1).split('/')[0];
  } else if (WATCH_PAGE_HOSTS.has(host)) {
    if (url.pathname === '/watch') {
      videoId = url.searchParams.get('v');
    } else {
      videoId = findIdInPathSegments(url.pathname);
    }
  } else {
    return { ok: false, error: `Only YouTube links are supported (this link is from ${host}).` };
  }

  if (videoId === null || videoId === '') {
    return { ok: false, error: 'This YouTube link does not point to a single video.' };
  }

  if (!VIDEO_ID_PATTERN.test(videoId)) {
    return { ok: false, error: `"${videoId}" is not a valid YouTube video ID.` };
  }

  // Playlist, timestamp and tracking parameters are dropped on purpose.
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  return { ok: true, videoId, canonicalUrl };
}
