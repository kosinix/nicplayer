// A tiny static file server for trying the PWA on this computer before it is
// deployed. It serves pwa/ under /nicplayer/, like GitHub Pages does:
//
//   npm run serve-pwa            -> http://localhost:5173/nicplayer/
//                                   and the about page: http://localhost:5173/nicplayer/about/
//   npm run serve-pwa -- 5200    -> another port
//
// http://localhost counts as a secure page in Chrome, so the service worker,
// OPFS and crypto.subtle all work here: good for checking screens and layout.
//
// It cannot talk to the desktop app: the desktop only accepts requests from the
// https:// PWA address (CORS). For an end-to-end test on this computer, see
// docs/completed.MD, Phase 4, "How it was tested" (HTTPS + Chrome's
// --host-resolver-rules, so the page really has the https://kosinix.github.io origin).
//
// Plain node:http, no dependencies. Only for local testing.

import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_PORT = 5173;
const BASE_PATH = '/nicplayer/';
const pwaDirectory = fileURLToPath(new URL('../pwa/', import.meta.url));
// The about page (site/), served under /nicplayer/about/ like on GitHub Pages.
const ABOUT_PATH = `${BASE_PATH}about/`;
const siteDirectory = fileURLToPath(new URL('../site/', import.meta.url));

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function readPort() {
  const portArgument = process.argv[2];
  if (portArgument === undefined) {
    return DEFAULT_PORT;
  }
  const port = Number(portArgument);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error(`"${portArgument}" is not a usable port (1024-65535).`);
    process.exit(1);
  }
  return port;
}

function sendText(response, status, text) {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end(text);
}

/**
 * Maps a URL path to a file, or null when it is outside the folder it belongs to.
 * /nicplayer/about/... comes from site/ (as the Pages workflow deploys it),
 * everything else under /nicplayer/ from pwa/.
 */
function resolveFilePath(urlPath) {
  let baseDirectory = pwaDirectory;
  let relativePath = decodeURIComponent(urlPath.slice(BASE_PATH.length));
  if (urlPath.startsWith(ABOUT_PATH)) {
    baseDirectory = siteDirectory;
    relativePath = decodeURIComponent(urlPath.slice(ABOUT_PATH.length));
  }

  if (relativePath === '' || relativePath.endsWith('/')) {
    relativePath += 'index.html';
  }
  const filePath = normalize(join(baseDirectory, relativePath));
  const isInsideBaseDirectory = filePath.startsWith(baseDirectory) || filePath + sep === baseDirectory;
  if (!isInsideBaseDirectory) {
    return null;
  }
  return filePath;
}

const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');

  if (url.pathname === '/' || url.pathname === '/nicplayer') {
    response.writeHead(302, { Location: BASE_PATH });
    response.end();
    return;
  }
  // GitHub Pages adds the missing slash too.
  if (url.pathname === `${BASE_PATH}about`) {
    response.writeHead(302, { Location: ABOUT_PATH });
    response.end();
    return;
  }
  if (!url.pathname.startsWith(BASE_PATH)) {
    sendText(response, 404, 'Not found (the app is under /nicplayer/).');
    return;
  }

  const filePath = resolveFilePath(url.pathname);
  if (filePath === null) {
    sendText(response, 403, 'Outside the app folder.');
    return;
  }

  let fileStats;
  try {
    fileStats = statSync(filePath);
  } catch {
    sendText(response, 404, `Not found: ${url.pathname}`);
    return;
  }
  if (!fileStats.isFile()) {
    sendText(response, 404, `Not a file: ${url.pathname}`);
    return;
  }

  const contentType = CONTENT_TYPES[extname(filePath)] ?? 'application/octet-stream';
  response.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': fileStats.size,
    'Cache-Control': 'no-cache',
  });
  createReadStream(filePath).pipe(response);
});

const port = readPort();
server.listen(port, '127.0.0.1', () => {
  console.log(`PWA served at http://localhost:${port}${BASE_PATH}  (Ctrl+C to stop)`);
});
