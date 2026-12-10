// CORS rules for the LAN server: only the PWA's own origin (GitHub Pages) may
// call it from a browser.
//
// How the browser talks to us:
// - The PWA sends "Authorization" (and "Content-Type: application/json" on POST),
//   so the browser first sends a preflight: OPTIONS with "Origin",
//   "Access-Control-Request-Method" and "Access-Control-Request-Headers".
// - Then the real request, with "Origin" again. The response must repeat
//   "Access-Control-Allow-Origin" or the page cannot read it.
//
// Local Network Access (Chrome 142+; checked against the WICG spec, 2026-12): the
// browser asks the user for the "local-network" permission. It does not require any
// special response header. The older Private Network Access draft used a preflight
// header "Access-Control-Request-Private-Network: true" answered with
// "Access-Control-Allow-Private-Network: true"; we still answer it if a browser
// sends it, which is harmless.
//
// Requests without an Origin header (curl, or the phone's <img>/<audio> if ever
// used) are allowed: they still need a device key.
//
// Pure functions, no Node or Electron, so they can be tested.

const ALLOWED_METHODS = ['GET', 'POST'];
const ALLOWED_REQUEST_HEADERS = ['authorization', 'content-type'];
// Headers the PWA may read from responses (the rest are hidden by the browser).
const EXPOSED_RESPONSE_HEADERS = ['Content-Range', 'Content-Length', 'Accept-Ranges'];
// How long the browser may reuse a preflight answer, in seconds.
const PREFLIGHT_CACHE_SECONDS = 600;

/**
 * "https://kosinix.github.io/nicplayer/" -> "https://kosinix.github.io".
 * Returns { ok: true, origin } or { ok: false, error }.
 */
export function originFromPwaUrl(pwaUrl) {
  let url;
  try {
    url = new URL(pwaUrl);
  } catch {
    return { ok: false, error: `Not a valid web address: ${pwaUrl}` };
  }
  if (url.protocol !== 'https:') {
    return { ok: false, error: 'The phone app address must start with https:// (GitHub Pages uses HTTPS).' };
  }
  return { ok: true, origin: url.origin };
}

/**
 * Decides whether a request's Origin may call the server.
 * Returns { allowed: true, corsHeaders } or { allowed: false, error }.
 * corsHeaders is {} when the request has no Origin (not a browser cross-origin call).
 */
export function checkRequestOrigin(requestOrigin, allowedOrigin) {
  const hasOrigin = typeof requestOrigin === 'string' && requestOrigin !== '';
  if (!hasOrigin) {
    return { allowed: true, corsHeaders: {} };
  }
  if (requestOrigin !== allowedOrigin) {
    return {
      allowed: false,
      error: `Requests from ${requestOrigin} are not allowed. Only the phone app (${allowedOrigin}) may connect.`,
    };
  }
  return {
    allowed: true,
    corsHeaders: {
      'Access-Control-Allow-Origin': allowedOrigin,
      'Access-Control-Expose-Headers': EXPOSED_RESPONSE_HEADERS.join(', '),
      // The answer depends on the Origin, so caches must keep them apart.
      Vary: 'Origin',
    },
  };
}

/**
 * Answers an OPTIONS preflight.
 * @param {object} requestHeaders  Node's lower-case header object
 * @param {string} allowedOrigin
 * @returns {{ status: number, headers: object, error?: string }}
 */
export function buildPreflightResponse(requestHeaders, allowedOrigin) {
  const originCheck = checkRequestOrigin(requestHeaders.origin, allowedOrigin);
  if (!originCheck.allowed) {
    return { status: 403, headers: {}, error: originCheck.error };
  }

  const requestedMethod = requestHeaders['access-control-request-method'];
  if (requestedMethod === undefined) {
    return { status: 400, headers: {}, error: 'Not a CORS preflight: Access-Control-Request-Method is missing.' };
  }
  if (!ALLOWED_METHODS.includes(requestedMethod)) {
    return { status: 405, headers: {}, error: `Method ${requestedMethod} is not allowed.` };
  }

  const requestedHeadersText = requestHeaders['access-control-request-headers'] ?? '';
  const requestedHeaders = requestedHeadersText
    .split(',')
    .map((headerName) => headerName.trim().toLowerCase())
    .filter((headerName) => headerName !== '');
  for (const headerName of requestedHeaders) {
    if (!ALLOWED_REQUEST_HEADERS.includes(headerName)) {
      return { status: 403, headers: {}, error: `Request header "${headerName}" is not allowed.` };
    }
  }

  const headers = {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': ALLOWED_METHODS.join(', '),
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': String(PREFLIGHT_CACHE_SECONDS),
    Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
  };

  // Older Private Network Access preflight (see the note at the top).
  const asksForPrivateNetwork = requestHeaders['access-control-request-private-network'] === 'true';
  if (asksForPrivateNetwork) {
    headers['Access-Control-Allow-Private-Network'] = 'true';
  }

  return { status: 204, headers };
}
