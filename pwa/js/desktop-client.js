// Calls to the desktop's LAN server (docs/completed.MD, "The API as built").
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

/** GET /tracks/<id>/audio or /art, as an ArrayBuffer. */
async function fetchTrackFile(pairing, trackId, fileKind) {
  const path = `/tracks/${encodeURIComponent(trackId)}/${fileKind}`;
  const response = await fetchFromDesktop(
    pairing.host,
    path,
    { headers: authorizationHeaders(pairing) },
    FILE_REQUEST_TIMEOUT_MS,
  );
  await throwForErrorStatus(response);
  try {
    return await response.arrayBuffer();
  } catch {
    throw new DesktopRequestError('unreachable', 'The connection to the computer was lost during the download.');
  }
}

export function fetchTrackAudio(pairing, trackId) {
  return fetchTrackFile(pairing, trackId, 'audio');
}

export function fetchTrackArt(pairing, trackId) {
  return fetchTrackFile(pairing, trackId, 'art');
}
