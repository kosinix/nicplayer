// The LAN server the phone syncs from (docs/handoff.md section 6.1).
// Plain node:http: a handful of routes does not need a framework.
//
// Routes:
//   POST /pair                 { token, deviceName } -> { deviceId, deviceKey }   (no device key needed)
//   GET  /manifest             tracks, playlists, neighbors
//   GET  /tracks/<id>/audio    the MP3 or M4A (HTTP Range supported, HEAD too)
//   GET  /tracks/<id>/art      the JPG
//   POST /events               play/skip/complete/like events from the phone
//   POST /playlists            playlists made or changed on the phone
//
// Every route except /pair needs "Authorization: Bearer <deviceKey>".
// Every answer that is not a file is JSON; errors are { "error": "<message>" }.
//
// This module knows nothing about Electron, so tests can start it on a free port.

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import { parseByteRange } from '../media/byte-range.js';
import { resolveMediaFile } from '../media/media-request.js';
import { VIDEO_ID_PATTERN } from '../ytdlp/youtube-url.js';
import { buildPreflightResponse, checkRequestOrigin } from './cors.js';
import { generateDeviceId, generateDeviceKey, hashDeviceKey, parseBearerHeader } from './device-auth.js';
import { buildManifest } from './manifest.js';
import { applyPhonePlaylists, storePhoneEvents } from './phone-changes.js';

export const DEFAULT_LAN_PORT = 8787;
export const MAX_JSON_BODY_BYTES = 1024 * 1024;
const MAX_DEVICE_NAME_LENGTH = 100;
// "last seen" is written at most once a minute per phone, not on every range request.
const LAST_SEEN_UPDATE_INTERVAL_MS = 60 * 1000;

// "/tracks/<id>/audio" or "/tracks/<id>/art"
const TRACK_FILE_PATH_PATTERN = /^\/tracks\/([^/]+)\/(audio|art)$/;

// ---------------------------------------------------------------------------
// Response helpers
// ---------------------------------------------------------------------------

function sendJson(response, status, payload, extraHeaders = {}) {
  const bodyText = JSON.stringify(payload);
  response.writeHead(status, {
    ...extraHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(bodyText),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(bodyText);
}

function sendError(response, status, message, extraHeaders = {}) {
  sendJson(response, status, { error: message }, extraHeaders);
}

// ---------------------------------------------------------------------------
// Request body
// ---------------------------------------------------------------------------

/**
 * Reads a JSON request body of at most MAX_JSON_BODY_BYTES.
 * Returns { ok: true, body } or { ok: false, status, error }.
 */
function readJsonBody(request) {
  return new Promise((resolve) => {
    const contentType = request.headers['content-type'] ?? '';
    if (!contentType.toLowerCase().startsWith('application/json')) {
      resolve({ ok: false, status: 415, error: 'Send the body as JSON with "Content-Type: application/json".' });
      // Drain the body so the connection can be reused.
      request.resume();
      return;
    }

    const declaredLength = Number(request.headers['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BODY_BYTES) {
      resolve({ ok: false, status: 413, error: `The body is too large (at most ${MAX_JSON_BODY_BYTES} bytes).` });
      request.resume();
      return;
    }

    const chunks = [];
    let receivedBytes = 0;
    let tooLarge = false;

    request.on('data', (chunk) => {
      if (tooLarge) {
        return;
      }
      receivedBytes += chunk.length;
      if (receivedBytes > MAX_JSON_BODY_BYTES) {
        // No Content-Length (chunked upload) and still too big.
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });

    request.on('end', () => {
      if (tooLarge) {
        resolve({ ok: false, status: 413, error: `The body is too large (at most ${MAX_JSON_BODY_BYTES} bytes).` });
        return;
      }
      const bodyText = Buffer.concat(chunks).toString('utf8');
      if (bodyText.trim() === '') {
        resolve({ ok: false, status: 400, error: 'The request body is empty; JSON was expected.' });
        return;
      }
      try {
        resolve({ ok: true, body: JSON.parse(bodyText) });
      } catch (error) {
        resolve({ ok: false, status: 400, error: `The body is not valid JSON: ${error.message}` });
      }
    });

    request.on('error', (error) => {
      resolve({ ok: false, status: 400, error: `Could not read the request body: ${error.message}` });
    });
  });
}

// ---------------------------------------------------------------------------
// The server
// ---------------------------------------------------------------------------

/**
 * @param {object} dependencies
 * @param {object} dependencies.tracksRepository
 * @param {object} dependencies.playlistsRepository
 * @param {object} dependencies.devicesRepository
 * @param {object} dependencies.playEventsRepository
 * @param {object} dependencies.pairingTokens       from createPairingTokenStore()
 * @param {() => (string|null)} dependencies.getAllowedOrigin  the PWA's origin, e.g. https://kosinix.github.io
 * @param {(work: Function) => void} dependencies.runInTransaction
 * @param {() => object} [dependencies.getPhoneSettings]  settings sent in the manifest, e.g. { playseshSkipRemoves }
 * @param {(event: object) => void} [dependencies.onChange]  called after pairing, sync activity, phone edits
 */
export function createLanServer({
  tracksRepository,
  playlistsRepository,
  devicesRepository,
  playEventsRepository,
  pairingTokens,
  getAllowedOrigin,
  runInTransaction,
  getPhoneSettings = () => ({}),
  onChange = () => {},
}) {
  let server = null;
  let state = { status: 'stopped', port: null, error: null };

  // --- Authentication ------------------------------------------------------

  /** Returns { ok: true, device } or { ok: false, status, error }. */
  function authenticate(request) {
    const bearer = parseBearerHeader(request.headers.authorization);
    if (!bearer.ok) {
      return { ok: false, status: 401, error: bearer.error };
    }
    const device = devicesRepository.findByKeyHash(hashDeviceKey(bearer.deviceKey));
    if (device === null) {
      return {
        ok: false,
        status: 401,
        error: 'This device key is not valid. The phone may have been unpaired on the computer; pair it again.',
      };
    }
    return { ok: true, device };
  }

  function noteDeviceSeen(device) {
    let lastSeenMilliseconds = 0;
    if (device.lastSeenAt !== null) {
      lastSeenMilliseconds = Date.parse(device.lastSeenAt);
    }
    const isDueForUpdate = Date.now() - lastSeenMilliseconds >= LAST_SEEN_UPDATE_INTERVAL_MS;
    if (!isDueForUpdate) {
      return;
    }
    devicesRepository.updateLastSeen(device.id);
    onChange({ type: 'device-seen', deviceId: device.id });
  }

  // --- Route handlers -------------------------------------------------------

  async function handlePair(request, response, corsHeaders) {
    const bodyResult = await readJsonBody(request);
    if (!bodyResult.ok) {
      sendError(response, bodyResult.status, bodyResult.error, corsHeaders);
      return;
    }
    const body = bodyResult.body;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      sendError(response, 400, 'The body must be a JSON object: { "token": "...", "deviceName": "..." }.', corsHeaders);
      return;
    }

    // Check the name before using up the token, so a typo does not waste the code.
    if (typeof body.deviceName !== 'string' || body.deviceName.trim() === '') {
      sendError(response, 400, '"deviceName" is missing. Send a name for this phone, e.g. "Pixel 9".', corsHeaders);
      return;
    }
    const deviceName = body.deviceName.trim();
    if (deviceName.length > MAX_DEVICE_NAME_LENGTH) {
      sendError(response, 400, `"deviceName" is too long (at most ${MAX_DEVICE_NAME_LENGTH} characters).`, corsHeaders);
      return;
    }

    const tokenResult = pairingTokens.consume(body.token);
    if (!tokenResult.ok) {
      sendError(response, 403, tokenResult.error, corsHeaders);
      return;
    }

    const deviceId = generateDeviceId();
    const deviceKey = generateDeviceKey();
    devicesRepository.insert({ id: deviceId, name: deviceName, keyHash: hashDeviceKey(deviceKey) });
    onChange({ type: 'device-paired', deviceId, deviceName });

    // The key is sent this one time and never stored on the desktop.
    sendJson(response, 200, { deviceId, deviceKey }, corsHeaders);
  }

  function handleManifest(response, corsHeaders) {
    const manifest = buildManifest({ tracksRepository, playlistsRepository, getPhoneSettings });
    sendJson(response, 200, manifest, corsHeaders);
  }

  async function handleTrackFile(request, response, corsHeaders, trackId, kind) {
    if (!VIDEO_ID_PATTERN.test(trackId)) {
      sendError(response, 400, 'Not a valid track ID.', corsHeaders);
      return;
    }

    const track = tracksRepository.findById(trackId);
    const mediaFile = resolveMediaFile(track, trackId, kind);
    if (!mediaFile.ok) {
      sendError(response, mediaFile.status, mediaFile.error, corsHeaders);
      return;
    }

    let fileSize;
    try {
      const fileStats = await stat(mediaFile.filePath);
      fileSize = fileStats.size;
    } catch {
      sendError(response, 404, 'The file is missing from the library folder on the computer.', corsHeaders);
      return;
    }

    const commonHeaders = {
      ...corsHeaders,
      'Content-Type': mediaFile.contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    };
    const isHeadRequest = request.method === 'HEAD';
    const range = parseByteRange(request.headers.range ?? null, fileSize);

    if (range.type === 'unsatisfiable') {
      response.writeHead(416, { ...commonHeaders, 'Content-Range': `bytes */${fileSize}` });
      response.end();
      return;
    }

    let status;
    let headers;
    let streamOptions;
    if (range.type === 'none') {
      status = 200;
      headers = { ...commonHeaders, 'Content-Length': String(fileSize) };
      streamOptions = {};
    } else {
      // createReadStream's "end" is inclusive, like HTTP ranges.
      const partLength = range.end - range.start + 1;
      status = 206;
      headers = {
        ...commonHeaders,
        'Content-Length': String(partLength),
        'Content-Range': `bytes ${range.start}-${range.end}/${fileSize}`,
      };
      streamOptions = { start: range.start, end: range.end };
    }

    response.writeHead(status, headers);
    if (isHeadRequest) {
      response.end();
      return;
    }

    const fileStream = createReadStream(mediaFile.filePath, streamOptions);
    fileStream.on('error', (error) => {
      // Headers are already sent; all we can do is cut the connection so the
      // phone sees an incomplete download (its sha256 check will catch it).
      console.error(`[lan] reading ${mediaFile.filePath} failed:`, error.message);
      response.destroy(error);
    });
    // If the phone disconnects mid-download, stop reading the file.
    response.on('close', () => fileStream.destroy());
    fileStream.pipe(response);
  }

  async function handleEvents(request, response, corsHeaders, device) {
    const bodyResult = await readJsonBody(request);
    if (!bodyResult.ok) {
      sendError(response, bodyResult.status, bodyResult.error, corsHeaders);
      return;
    }
    const result = storePhoneEvents({ body: bodyResult.body, deviceId: device.id, playEventsRepository });
    if (!result.ok) {
      sendError(response, 400, result.error, corsHeaders);
      return;
    }
    sendJson(response, 200, { acceptedCount: result.acceptedCount }, corsHeaders);
  }

  async function handlePlaylists(request, response, corsHeaders) {
    const bodyResult = await readJsonBody(request);
    if (!bodyResult.ok) {
      sendError(response, bodyResult.status, bodyResult.error, corsHeaders);
      return;
    }
    const result = applyPhonePlaylists({
      body: bodyResult.body,
      playlistsRepository,
      tracksRepository,
      runInTransaction,
    });
    if (!result.ok) {
      sendError(response, 400, result.error, corsHeaders);
      return;
    }
    onChange({ type: 'playlists-changed' });
    sendJson(response, 200, { results: result.results }, corsHeaders);
  }

  // --- Routing --------------------------------------------------------------

  /**
   * Finds the route for a path. Returns { name, allowedMethods, params } or null.
   */
  function findRoute(pathname) {
    if (pathname === '/pair') {
      return { name: 'pair', allowedMethods: ['POST'], params: {} };
    }
    if (pathname === '/manifest') {
      return { name: 'manifest', allowedMethods: ['GET'], params: {} };
    }
    if (pathname === '/events') {
      return { name: 'events', allowedMethods: ['POST'], params: {} };
    }
    if (pathname === '/playlists') {
      return { name: 'playlists', allowedMethods: ['POST'], params: {} };
    }
    const trackFileMatch = TRACK_FILE_PATH_PATTERN.exec(pathname);
    if (trackFileMatch !== null) {
      return {
        name: 'track-file',
        allowedMethods: ['GET', 'HEAD'],
        params: { trackId: trackFileMatch[1], kind: trackFileMatch[2] },
      };
    }
    return null;
  }

  async function routeRequest(request, response) {
    const allowedOrigin = getAllowedOrigin();

    if (request.method === 'OPTIONS') {
      const preflight = buildPreflightResponse(request.headers, allowedOrigin);
      if (preflight.status !== 204) {
        sendError(response, preflight.status, preflight.error, preflight.headers);
        return;
      }
      response.writeHead(204, preflight.headers);
      response.end();
      return;
    }

    const originCheck = checkRequestOrigin(request.headers.origin, allowedOrigin);
    if (!originCheck.allowed) {
      sendError(response, 403, originCheck.error);
      return;
    }
    const corsHeaders = originCheck.corsHeaders;

    // The host part does not matter; only the path is used.
    const pathname = new URL(request.url, 'http://lan-server.invalid').pathname;
    const route = findRoute(pathname);
    if (route === null) {
      sendError(response, 404, `Unknown address: ${pathname}`, corsHeaders);
      return;
    }
    if (!route.allowedMethods.includes(request.method)) {
      sendError(response, 405, `Use ${route.allowedMethods.join(' or ')} for ${pathname}.`, {
        ...corsHeaders,
        Allow: route.allowedMethods.join(', '),
      });
      return;
    }

    if (route.name === 'pair') {
      await handlePair(request, response, corsHeaders);
      return;
    }

    const authentication = authenticate(request);
    if (!authentication.ok) {
      sendError(response, authentication.status, authentication.error, {
        ...corsHeaders,
        'WWW-Authenticate': 'Bearer',
      });
      return;
    }
    const device = authentication.device;
    noteDeviceSeen(device);

    if (route.name === 'manifest') {
      handleManifest(response, corsHeaders);
      return;
    }
    if (route.name === 'track-file') {
      await handleTrackFile(request, response, corsHeaders, route.params.trackId, route.params.kind);
      return;
    }
    if (route.name === 'events') {
      await handleEvents(request, response, corsHeaders, device);
      return;
    }
    if (route.name === 'playlists') {
      await handlePlaylists(request, response, corsHeaders);
      return;
    }
  }

  async function handleRequest(request, response) {
    try {
      await routeRequest(request, response);
    } catch (error) {
      console.error('[lan] request failed:', error);
      if (response.headersSent) {
        response.destroy();
        return;
      }
      sendError(response, 500, `The computer could not answer: ${error.message}`);
    }
  }

  // --- Start and stop --------------------------------------------------------

  function describeListenError(error, port) {
    if (error.code === 'EADDRINUSE') {
      return `Port ${port} is already used by another program. Choose another port in Phone sync.`;
    }
    if (error.code === 'EACCES') {
      return `Windows did not allow the app to use port ${port}. Choose another port in Phone sync.`;
    }
    return `The phone server could not start on port ${port}: ${error.message}`;
  }

  /**
   * Starts listening on 0.0.0.0:<port> (every network adapter; the firewall rule
   * limits it to private networks). Resolves { ok: true } or { ok: false, error }.
   */
  function start(port, host = '0.0.0.0') {
    return new Promise((resolve) => {
      if (server !== null) {
        resolve({ ok: false, error: 'The phone server is already running.' });
        return;
      }

      const newServer = http.createServer(handleRequest);
      newServer.once('error', (error) => {
        state = { status: 'error', port, error: describeListenError(error, port) };
        server = null;
        resolve({ ok: false, error: state.error });
      });
      newServer.listen({ port, host }, () => {
        server = newServer;
        // port 0 (tests) means "any free port": report the real one.
        const actualPort = newServer.address().port;
        state = { status: 'running', port: actualPort, error: null };
        resolve({ ok: true });
      });
    });
  }

  /** Stops the server and closes open connections (e.g. a download in progress). */
  function stop() {
    return new Promise((resolve) => {
      if (server === null) {
        state = { status: 'stopped', port: null, error: null };
        resolve();
        return;
      }
      const runningServer = server;
      server = null;
      runningServer.close(() => {
        state = { status: 'stopped', port: null, error: null };
        resolve();
      });
      runningServer.closeAllConnections();
    });
  }

  /** { status: 'running' | 'stopped' | 'error', port, error } */
  function getState() {
    return { ...state };
  }

  return { start, stop, getState };
}
