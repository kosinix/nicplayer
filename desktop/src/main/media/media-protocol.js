// The nicplayer-media:// protocol: how the sandboxed UI plays MP3s and shows album
// art from the library. file:// URLs are blocked by the page's CSP on purpose.
//
// Verified against Electron 45.7.0's electron.d.ts:
//   - protocol.registerSchemesAsPrivileged() must run before the app is ready.
//   - "stream: true" is required for <audio>/<video>: without it they expect the
//     whole response to be buffered, and seeking does not work.
//   - protocol.handle(scheme, handler) takes a web Request and returns a web Response.

import { protocol } from 'electron';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { parseByteRange } from './byte-range.js';
import { MEDIA_SCHEME, parseMediaUrl, resolveMediaFile } from './media-request.js';

/** Call at the top level of main.js, before app "ready". */
export function registerMediaSchemeAsPrivileged() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: {
        // "standard" gives the URLs a normal host/path structure.
        standard: true,
        // Treated like https, so the page does not see it as insecure content.
        secure: true,
        // Needed for <audio> to stream and seek.
        stream: true,
        supportFetchAPI: true,
      },
    },
  ]);
}

function textResponse(status, message) {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

/** Call once after app "ready". */
export function handleMediaProtocol({ tracksRepository }) {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const parsedUrl = parseMediaUrl(request.url);
    if (!parsedUrl.ok) {
      return textResponse(parsedUrl.status, parsedUrl.error);
    }

    const track = tracksRepository.findById(parsedUrl.trackId);
    const mediaFile = resolveMediaFile(track, parsedUrl.trackId, parsedUrl.kind);
    if (!mediaFile.ok) {
      return textResponse(mediaFile.status, mediaFile.error);
    }

    let fileStats;
    try {
      fileStats = await stat(mediaFile.filePath);
    } catch {
      return textResponse(404, 'The file is missing from the library folder.');
    }
    const fileSize = fileStats.size;

    const commonHeaders = {
      'Content-Type': mediaFile.contentType,
      'Accept-Ranges': 'bytes',
      // The file can change (tag edits), so always revalidate.
      'Cache-Control': 'no-cache',
    };

    const range = parseByteRange(request.headers.get('Range'), fileSize);

    if (range.type === 'unsatisfiable') {
      return new Response(null, {
        status: 416,
        headers: { ...commonHeaders, 'Content-Range': `bytes */${fileSize}` },
      });
    }

    if (range.type === 'none') {
      const wholeFileStream = createReadStream(mediaFile.filePath);
      return new Response(Readable.toWeb(wholeFileStream), {
        status: 200,
        headers: { ...commonHeaders, 'Content-Length': String(fileSize) },
      });
    }

    // createReadStream's "end" is inclusive, like HTTP ranges.
    const partialStream = createReadStream(mediaFile.filePath, { start: range.start, end: range.end });
    const partLength = range.end - range.start + 1;
    return new Response(Readable.toWeb(partialStream), {
      status: 206,
      headers: {
        ...commonHeaders,
        'Content-Length': String(partLength),
        'Content-Range': `bytes ${range.start}-${range.end}/${fileSize}`,
      },
    });
  });
}
