// Step 1 of the download flow: read a video's details without downloading it.
// Uses `yt-dlp -J --no-playlist <url>` (verified flags, yt-dlp 2026.12.06).

import { binaries } from '../binaries.js';
import { explainYtDlpFailure, runProcess, summarizeYtDlpErrors } from '../process-utils.js';
import { buildCommonYtDlpArguments } from './common-arguments.js';
import { suggestTitleAndArtist } from './title-parser.js';
import { parseYouTubeVideoUrl } from './youtube-url.js';

/**
 * Returns { ok: true, info } or { ok: false, error }.
 * info = { videoId, url, videoTitle, uploader, durationSec, thumbnailUrl,
 *          suggestedTitle, suggestedArtist }
 */
export async function fetchVideoInfo(pastedUrl, { splitArtistTitle = true } = {}) {
  const parsedUrl = parseYouTubeVideoUrl(pastedUrl);
  if (!parsedUrl.ok) {
    return { ok: false, error: parsedUrl.error };
  }

  const ytDlpArguments = [
    ...buildCommonYtDlpArguments(),
    '--dump-single-json',
    '--no-playlist',
    parsedUrl.canonicalUrl,
  ];

  let result;
  try {
    result = await runProcess(binaries.ytDlp, ytDlpArguments, { timeoutMs: 60_000 });
  } catch (error) {
    return { ok: false, error: `Could not read the video details: ${error.message}` };
  }

  if (result.exitCode !== 0) {
    const friendlyMessage = explainYtDlpFailure(result.stderr);
    if (friendlyMessage !== null) {
      return { ok: false, error: friendlyMessage };
    }
    const reason = summarizeYtDlpErrors(result.stderr);
    return { ok: false, error: `yt-dlp could not read this video:\n${reason}` };
  }

  // yt-dlp escapes non-ASCII characters in -J output (\uXXXX), so this is
  // safe regardless of the Windows console code page (verified).
  let videoJson;
  try {
    videoJson = JSON.parse(result.stdout);
  } catch {
    return { ok: false, error: 'yt-dlp returned video details that are not valid JSON.' };
  }

  const suggestion = suggestTitleAndArtist(videoJson.title, videoJson.uploader, splitArtistTitle);

  const info = {
    videoId: videoJson.id,
    url: parsedUrl.canonicalUrl,
    videoTitle: videoJson.title ?? '',
    uploader: videoJson.uploader ?? '',
    durationSec: videoJson.duration ?? null,
    thumbnailUrl: videoJson.thumbnail ?? null,
    suggestedTitle: suggestion.title,
    suggestedArtist: suggestion.artist,
  };
  return { ok: true, info };
}
