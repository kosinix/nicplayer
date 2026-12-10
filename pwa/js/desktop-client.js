// Calls to the desktop's LAN server (docs/completed.MD, "The API as built").
// The server exposes Content-Range to the page (CORS), which resumed downloads need.
//
// Every request:
//  - goes to http://<host> on the home network, from the PAGE (never from the
//    service worker: Chrome's Local Network Access does not cover workers);
//  - passes targetAddressSpace: "local", which tells Chrome this is a deliberate
//    request to the local network, so it asks the user for permission instead of
//    blocking it as mixed content (an https page calling an http address);
//  - except /pair, carries "Authorization: Bearer <deviceKey>".
//
// Failures become a DesktopRequestError with a `kind` the screens can act on.

const JSON_REQUEST_TIMEOUT_MS = 15_000;
const FILE_REQUEST_TIMEOUT_MS = 5 * 60_000;

/**
 * kind:
 *   'unreachable'  no answer at all: wrong Wi-Fi, computer off/asleep, firewall,
 *                  or Local Network Access denied (Chrome reports all of these the same way)
 *   'timeout'      the computer did not answer in time
 *   'unpaired'     401: the device key is not (or no longer) valid
 *   'refused'      403: e.g. an expired or already-used pairing code
 *   'not-found'    404
 *   'server'       any other error status
 *   'bad-response' the answer was not the JSON we expected
 */
export class DesktopRequestError extends Error {
  constructor(kind, message, status = null) {
    super(message);
    this.name = 'DesktopRequestError';
    this.kind = kind;
    this.status = status;
  }
}

function desktopUrl(host, path) {
  return `http://${host}${path}`;
}

/** Runs fetch() and turns network-level failures into DesktopRequestError. */
async function fetchFromDesktop(host, path, init, timeoutMs) {
  const requestInit = {
    ...init,
    targetAddressSpace: 'local',
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  };

  try {
    return await fetch(desktopUrl(host, path), requestInit);
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw new DesktopRequestError('timeout', `The computer at ${host} did not answer in time.`);
    }
    throw new DesktopRequestError(
      'unreachable',
      `Could not reach the computer at ${host}. Check that it is on, the nicplayer app is open, and this phone is on the same Wi-Fi.`,
    );
  }
}

/** Reads the server's { error } message, or a fallback when the body is not JSON. */
async function readErrorMessage(response) {
  try {
    const body = await response.json();
    if (typeof body.error === 'string' && body.error !== '') {
      return body.error;
    }
  } catch {
    // Not JSON: fall through to the generic text.
  }
  return `The computer answered with HTTP ${response.status}.`;
}

/** Throws a DesktopRequestError for any non-2xx response. */
async function throwForErrorStatus(response) {
  if (response.ok) {
    return;
  }
  const message = await readErrorMessage(response);
  if (response.status === 401) {
    throw new DesktopRequestError('unpaired', message, 401);
  }
  if (response.status === 403) {
    throw new DesktopRequestError('refused', message, 403);
  }
  if (response.status === 404) {
    throw new DesktopRequestError('not-found', message, 404);
  }
  throw new DesktopRequestError('server', message, response.status);
}

async function readJsonBody(response) {
  try {
    return await response.json();
  } catch {
    throw new DesktopRequestError('bad-response', 'The computer sent an answer this app could not read.');
  }
}

function authorizationHeaders(pairing) {
  return { Authorization: `Bearer ${pairing.deviceKey}` };
}

/**
 * POST /pair. No device key yet: the single-use token from the QR code proves
 * the user is standing at the computer.
 * @returns {Promise<{ deviceId: string, deviceKey: string }>}
 */
export async function pairWithDesktop(host, token, deviceName) {
  const response = await fetchFromDesktop(
    host,
    '/pair',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, deviceName }),
    },
    JSON_REQUEST_TIMEOUT_MS,
  );
  await throwForErrorStatus(response);
  const body = await readJsonBody(response);

  if (typeof body.deviceId !== 'string') {
    throw new DesktopRequestError('bad-response', 'The computer did not send a device ID.');
  }
  if (typeof body.deviceKey !== 'string') {
    throw new DesktopRequestError('bad-response', 'The computer did not send a device key.');
  }
  return { deviceId: body.deviceId, deviceKey: body.deviceKey };
}

/**
 * GET /manifest, with the times needed to measure the clock offset.
 * @returns {Promise<{ manifest: object, requestStartedAtMs: number, responseReceivedAtMs: number }>}
 */
export async function fetchManifest(pairing) {
  const requestStartedAtMs = Date.now();
  const response = await fetchFromDesktop(
    pairing.host,
    '/manifest',
    { headers: authorizationHeaders(pairing) },
    JSON_REQUEST_TIMEOUT_MS,
  );
  const responseReceivedAtMs = Date.now();
  await throwForErrorStatus(response);
  const manifest = await readJsonBody(response);

  if (!Array.isArray(manifest.tracks)) {
    throw new DesktopRequestError('bad-response', 'The song list from the computer is missing its "tracks".');
  }
  return { manifest, requestStartedAtMs, responseReceivedAtMs };
}

function trackFilePath(trackId, fileKind) {
  return `/tracks/${encodeURIComponent(trackId)}/${fileKind}`;
}

/** Turns an error while reading a response body into a DesktopRequestError. */
function describeBodyReadError(error) {
  if (error instanceof DesktopRequestError) {
    return error;
  }
  if (error.name === 'TimeoutError') {
    return new DesktopRequestError('timeout', 'The download from the computer took too long and was stopped.');
  }
  return new DesktopRequestError('unreachable', 'The connection to the computer was lost during the download.');
}

/** GET /tracks/<id>/art, as an ArrayBuffer (art is small, so it is read whole). */
export async function fetchTrackArt(pairing, trackId) {
  const response = await fetchFromDesktop(
    pairing.host,
    trackFilePath(trackId, 'art'),
    { headers: authorizationHeaders(pairing) },
    FILE_REQUEST_TIMEOUT_MS,
  );
  await throwForErrorStatus(response);
  try {
    return await response.arrayBuffer();
  } catch (error) {
    throw describeBodyReadError(error);
  }
}

/**
 * GET /tracks/<id>/audio, from byte `startAt` on (a Range request when startAt > 0).
 * The body is NOT read here: the caller streams it to disk with readChunk().
 *
 * @returns {Promise<{
 *   status: number,               200 (whole file), 206 (a part) or 416 (the range is not in the file)
 *   contentRange: string | null,
 *   readChunk: () => Promise<{ done: boolean, value?: Uint8Array }>,  throws DesktopRequestError
 *   cancel: () => Promise<void>,
 * }>}
 */
export async function openTrackAudio(pairing, trackId, startAt) {
  const headers = authorizationHeaders(pairing);
  if (startAt > 0) {
    headers.Range = `bytes=${startAt}-`;
  }
  const response = await fetchFromDesktop(
    pairing.host,
    trackFilePath(trackId, 'audio'),
    { headers },
    FILE_REQUEST_TIMEOUT_MS,
  );

  // 416: the partial file is longer than the song on the computer. Not an error
  // for the caller: it starts again from zero.
  const isRangeNotSatisfiable = response.status === 416;
  if (!isRangeNotSatisfiable) {
    await throwForErrorStatus(response);
  }

  const emptyBody = {
    async read() {
      return { done: true };
    },
    async cancel() {},
  };
  let reader = emptyBody;
  if (response.body !== null && !isRangeNotSatisfiable) {
    reader = response.body.getReader();
  }

  return {
    status: response.status,
    contentRange: response.headers.get('Content-Range'),
    async readChunk() {
      try {
        return await reader.read();
      } catch (error) {
        throw describeBodyReadError(error);
      }
    },
    async cancel() {
      await reader.cancel().catch(() => {});
    },
  };
}

/** POSTs a JSON body and returns the JSON answer. */
async function postJson(pairing, path, body) {
  const headers = authorizationHeaders(pairing);
  headers['Content-Type'] = 'application/json';
  const response = await fetchFromDesktop(
    pairing.host,
    path,
    { method: 'POST', headers, body: JSON.stringify(body) },
    JSON_REQUEST_TIMEOUT_MS,
  );
  await throwForErrorStatus(response);
  return readJsonBody(response);
}

/**
 * POST /events: plays, skips, completes and likes (at most 1000).
 * @returns {Promise<number>} how many the computer accepted
 */
export async function sendEvents(pairing, events) {
  const answer = await postJson(pairing, '/events', { events });
  if (typeof answer.acceptedCount !== 'number') {
    throw new DesktopRequestError('bad-response', 'The computer did not say how many plays it received.');
  }
  return answer.acceptedCount;
}

/**
 * POST /playlists: playlists made or changed on the phone (at most 500).
 * @returns {Promise<Array<{ id: string, outcome: string, droppedTrackCount: number }>>}
 */
export async function sendPlaylists(pairing, playlists) {
  const answer = await postJson(pairing, '/playlists', { playlists });
  if (!Array.isArray(answer.results)) {
    throw new DesktopRequestError('bad-response', 'The computer did not answer for each playlist.');
  }
  return answer.results;
}
