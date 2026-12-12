// Preview playback for search results: asks yt-dlp for the direct audio stream
// URL of a video, so the UI can play it in an <audio> element before downloading.
// Uses `yt-dlp -f "bestaudio[ext=m4a]/bestaudio" --no-playlist -g <url>`.
// Verified with yt-dlp 2026.12.06: prints one https://*.googlevideo.com URL
// (audio/mp4) in about 2.5 s; it answers HTTP Range requests without any special
// headers and stays valid for a few hours.
//
// But not at once: YouTube answers 403 for the first few seconds (2-5 s seen),
// while the TV client's skippable ad "plays" (yt-dlp logs "Detected a 26s ad
// skippable after 5s"). So the URL is probed until it answers before the UI gets it.

import { binaries } from '../binaries.js';
import { explainYtDlpFailure, runProcess, summarizeYtDlpErrors } from '../process-utils.js';
import { buildCommonYtDlpArguments } from './common-arguments.js';
import { VIDEO_ID_PATTERN } from './youtube-url.js';

// The renderer's Content-Security-Policy (media-src) allows only this host family.
const STREAM_HOST_SUFFIX = '.googlevideo.com';

const READY_PROBE_INTERVAL_MS = 1000;
const READY_PROBE_ATTEMPTS = 30;

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Asks for the first byte of the stream until YouTube serves it.
 * 403 means "not yet": wait and try again. Any other refusal is final.
 * fetchFunction and sleepFunction can be replaced in tests.
 * Returns { ok: true } or { ok: false, error }.
 */
export async function waitUntilStreamIsReady(streamUrl, {
  fetchFunction = fetch,
  sleepFunction = sleep,
  attempts = READY_PROBE_ATTEMPTS,
  intervalMs = READY_PROBE_INTERVAL_MS,
} = {}) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let response;
    try {
      response = await fetchFunction(streamUrl, { headers: { Range: 'bytes=0-0' } });
    } catch (error) {
      return { ok: false, error: `Could not reach YouTube to play the preview: ${error.message}` };
    }
    // Only the status matters; do not download the body.
    if (response.body !== null && response.body !== undefined) {
      await response.body.cancel();
    }

    const isServed = response.status === 200 || response.status === 206;
    if (isServed) {
      return { ok: true };
    }
    if (response.status !== 403) {
      return { ok: false, error: `YouTube refused to send the audio (HTTP ${response.status}).` };
    }
    const isLastAttempt = attempt === attempts;
    if (!isLastAttempt) {
      await sleepFunction(intervalMs);
    }
  }
  const waitedSeconds = Math.round((attempts * intervalMs) / 1000);
  return { ok: false, error: `YouTube did not start sending the audio within ${waitedSeconds} seconds. Try again.` };
}

/**
 * Checks the first line yt-dlp printed and returns it as the stream URL.
 * Returns { ok: true, streamUrl } or { ok: false, error }.
 */
export function readStreamUrl(stdoutText) {
  const lines = stdoutText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (lines.length === 0) {
    return { ok: false, error: 'yt-dlp did not return an audio stream for this video.' };
  }

  const firstLine = lines[0];
  let url;
  try {
    url = new URL(firstLine);
  } catch {
    return { ok: false, error: 'yt-dlp returned an audio stream address that is not a valid URL.' };
  }
  if (url.protocol !== 'https:') {
    return { ok: false, error: 'yt-dlp returned an audio stream that is not served over HTTPS.' };
  }
  if (!url.hostname.endsWith(STREAM_HOST_SUFFIX)) {
    return { ok: false, error: `This video's audio comes from ${url.hostname}, which the preview cannot play.` };
  }
  return { ok: true, streamUrl: firstLine };
}

/**
 * Returns { ok: true, streamUrl } or { ok: false, error }.
 */
export async function getAudioStreamUrl(videoId) {
  if (typeof videoId !== 'string') {
    return { ok: false, error: 'No video was given to play.' };
  }
  if (!VIDEO_ID_PATTERN.test(videoId)) {
    return { ok: false, error: 'That is not a valid YouTube video ID.' };
  }

  const ytDlpArguments = [
    ...buildCommonYtDlpArguments(),
    '--format', 'bestaudio[ext=m4a]/bestaudio',
    '--no-playlist',
    '--get-url',
    `https://www.youtube.com/watch?v=${videoId}`,
  ];

  let result;
  try {
    result = await runProcess(binaries.ytDlp, ytDlpArguments, { timeoutMs: 60_000 });
  } catch (error) {
    return { ok: false, error: `Could not get the audio to play: ${error.message}` };
  }

  if (result.exitCode !== 0) {
    const friendlyMessage = explainYtDlpFailure(result.stderr);
    if (friendlyMessage !== null) {
      return { ok: false, error: friendlyMessage };
    }
    const reason = summarizeYtDlpErrors(result.stderr);
    return { ok: false, error: `yt-dlp could not get the audio to play:\n${reason}` };
  }

  const readResult = readStreamUrl(result.stdout);
  if (!readResult.ok) {
    return readResult;
  }
  const readyResult = await waitUntilStreamIsReady(readResult.streamUrl);
  if (!readyResult.ok) {
    return readyResult;
  }
  return readResult;
}
