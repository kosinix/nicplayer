// YouTube search for the Download screen's "YouTube search" tab.
// Uses `yt-dlp --flat-playlist --dump-single-json "ytsearch10:<keywords>"`:
// one search request, no per-video page loads (verified with yt-dlp 2026.12.06).
// Each flat entry has id, title, channel, uploader, duration (null for live
// streams), url and live_status ('is_live', 'is_upcoming', or null).

import { binaries } from '../binaries.js';
import { explainYtDlpFailure, runProcess, summarizeYtDlpErrors } from '../process-utils.js';
import { buildCommonYtDlpArguments } from './common-arguments.js';
import { VIDEO_ID_PATTERN } from './youtube-url.js';

export const DEFAULT_RESULT_COUNT = 10;
export const MAX_QUERY_LENGTH = 200;

// Live and upcoming streams cannot be downloaded as a finished song.
const NOT_DOWNLOADABLE_LIVE_STATUSES = new Set(['is_live', 'is_upcoming']);

function readText(value) {
  if (typeof value === 'string') {
    return value;
  }
  return '';
}

function readDuration(value) {
  const isNumber = typeof value === 'number' && Number.isFinite(value);
  if (!isNumber) {
    return null;
  }
  return value;
}

/**
 * Turns yt-dlp's flat search JSON into a list of results.
 * Entries that are not single videos (channels, playlists) are skipped.
 * Returns [{ videoId, url, title, channel, durationSec, isLive }].
 */
export function parseSearchResults(searchJson) {
  if (searchJson === null || typeof searchJson !== 'object') {
    return [];
  }
  const entries = searchJson.entries;
  if (!Array.isArray(entries)) {
    return [];
  }

  const results = [];
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object') {
      continue;
    }
    const videoId = entry.id;
    const isVideoId = typeof videoId === 'string' && VIDEO_ID_PATTERN.test(videoId);
    if (!isVideoId) {
      continue;
    }

    let channel = readText(entry.channel);
    if (channel === '') {
      channel = readText(entry.uploader);
    }
    const isLive = NOT_DOWNLOADABLE_LIVE_STATUSES.has(entry.live_status);

    results.push({
      videoId,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      title: readText(entry.title),
      channel,
      durationSec: readDuration(entry.duration),
      isLive,
    });
  }
  return results;
}

/**
 * Searches YouTube for the keywords.
 * Returns { ok: true, results } or { ok: false, error }.
 */
export async function searchVideos(queryText, { resultCount = DEFAULT_RESULT_COUNT } = {}) {
  if (typeof queryText !== 'string') {
    return { ok: false, error: 'Type some words to search for.' };
  }
  const query = queryText.trim();
  if (query === '') {
    return { ok: false, error: 'Type some words to search for.' };
  }
  if (query.length > MAX_QUERY_LENGTH) {
    return { ok: false, error: `The search is too long. Use at most ${MAX_QUERY_LENGTH} characters.` };
  }

  const ytDlpArguments = [
    ...buildCommonYtDlpArguments(),
    '--flat-playlist',
    '--dump-single-json',
    `ytsearch${resultCount}:${query}`,
  ];

  let result;
  try {
    result = await runProcess(binaries.ytDlp, ytDlpArguments, { timeoutMs: 60_000 });
  } catch (error) {
    return { ok: false, error: `Could not search YouTube: ${error.message}` };
  }

  if (result.exitCode !== 0) {
    const friendlyMessage = explainYtDlpFailure(result.stderr);
    if (friendlyMessage !== null) {
      return { ok: false, error: friendlyMessage };
    }
    const reason = summarizeYtDlpErrors(result.stderr);
    return { ok: false, error: `yt-dlp could not search YouTube:\n${reason}` };
  }

  let searchJson;
  try {
    searchJson = JSON.parse(result.stdout);
  } catch {
    return { ok: false, error: 'yt-dlp returned search results that are not valid JSON.' };
  }

  const results = parseSearchResults(searchJson);
  return { ok: true, results };
}
