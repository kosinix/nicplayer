// Resumable song downloads: the decisions, without the browser APIs.
//
// A song is downloaded into tracks/<id>.mp3.partial. If the download is cut off
// (Wi-Fi lost, app closed), the next sync asks the computer for the rest only:
//   Range: bytes=<size of the partial file>-
// and appends it. That is only safe when:
//  - the partial file belongs to the SAME version of the song (its sha256 is
//    remembered in the track record as partialSha256), and
//  - the computer answers 206 with a Content-Range that starts exactly there and
//    has the size the manifest announced.
// Anything else starts the song again from zero.
//
// Pure functions, tested in tests/pwa/resume-download.test.js.

/**
 * Where to start downloading a song.
 *
 * @param {object} input
 * @param {number|null} input.partialSize     size of tracks/<id>.mp3.partial, or null when there is none
 * @param {string|null} input.partialSha256   the song version the partial file belongs to
 * @param {string} input.expectedSha256       the manifest's sha256 now
 * @param {number} input.expectedSize         the manifest's size now
 * @returns {{ startAt: number, discardPartial: boolean, reason: string }}
 */
export function chooseDownloadStart({ partialSize, partialSha256, expectedSha256, expectedSize }) {
  if (partialSize === null) {
    return { startAt: 0, discardPartial: false, reason: 'no partial file' };
  }
  if (partialSize === 0) {
    return { startAt: 0, discardPartial: true, reason: 'the partial file is empty' };
  }
  if (partialSha256 !== expectedSha256) {
    return { startAt: 0, discardPartial: true, reason: 'the song changed on the computer since the partial download' };
  }
  if (partialSize >= expectedSize) {
    // Complete (or too long) but never checked and renamed: the app was probably
    // closed at that exact moment. Downloading again is the simple, safe choice.
    return { startAt: 0, discardPartial: true, reason: 'the partial file is already full size' };
  }
  return { startAt: partialSize, discardPartial: false, reason: 'resuming' };
}

/**
 * Reads "bytes 1000-1999/7630347".
 * @returns {{ start: number, end: number, total: number } | null}
 */
export function parseContentRange(headerValue) {
  if (typeof headerValue !== 'string') {
    return null;
  }
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(headerValue.trim());
  if (match === null) {
    return null;
  }
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  return { start, end, total };
}

/**
 * What to do with the computer's answer to a song download.
 *
 * @param {object} input
 * @param {number} input.requestedStart        0, or the size of the partial file we asked to continue
 * @param {number} input.status                HTTP status (2xx only; errors are handled before)
 * @param {string|null} input.contentRange     the Content-Range header
 * @param {number} input.expectedSize          the manifest's size
 * @returns {{ mode: 'write-from-start' } | { mode: 'append' } | { mode: 'restart', reason: string }}
 *   write-from-start: the body is the whole file; empty the partial file first
 *   append:           the body is the rest; add it after what the partial file has
 *   restart:          throw the partial file away and ask again from zero
 */
export function interpretDownloadResponse({ requestedStart, status, contentRange, expectedSize }) {
  if (status === 200) {
    // A whole file, whether we asked for a range or not (a server may ignore Range).
    return { mode: 'write-from-start' };
  }

  if (status !== 206) {
    return { mode: 'restart', reason: `the computer answered with HTTP ${status}` };
  }

  const range = parseContentRange(contentRange);
  if (range === null) {
    return { mode: 'restart', reason: 'the computer sent part of the song without saying which part' };
  }
  if (range.total !== expectedSize) {
    return { mode: 'restart', reason: 'the song on the computer has a different size than expected' };
  }
  if (range.start !== requestedStart) {
    return { mode: 'restart', reason: 'the computer sent a different part of the song than asked' };
  }
  if (requestedStart === 0) {
    return { mode: 'write-from-start' };
  }
  return { mode: 'append' };
}
