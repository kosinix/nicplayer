// Service worker: makes the app itself open without a connection, and updates
// it one whole version at a time.
//
// It caches the APP SHELL ONLY (the files listed below). It never touches:
//  - music and album art: those live in OPFS, written by the page;
//  - requests to the computer (http://<LAN address>): those go to another origin,
//    and must come from the page anyway (Chrome's Local Network Access does not
//    cover service workers).
//
// Versions: APP_VERSION is 'dev' in the repository. The GitHub Pages workflow
// replaces it with the commit id (scripts/stamp-pwa-version.js), so every deploy
// changes this file and the browser sees a new worker.
//
// Updates (deployed versions):
//  - Files are served from THIS version's cache only ("cache first"), so the page
//    never mixes files from two versions.
//  - A new worker downloads the complete new file set into its own cache, then
//    WAITS. The page shows "A new version is ready. Restart"; the Restart tap
//    sends { type: 'skip-waiting' }, the new worker takes over, the page reloads.
//    A cold start with a waiting worker applies it too (js/app-update.js).
//  - Only after taking over does it delete the old version's cache.
//
// 'dev' (served locally by scripts/serve-pwa.js): network first, the cache only
// when offline, so edits show on the next reload.
//
// When files are added, removed or renamed: update SHELL_FILES.
// tests/pwa/service-worker.test.js checks that the list matches the files in pwa/.

const APP_VERSION = 'dev';
const CACHE_PREFIX = 'nicplayer-shell-';
const CACHE_NAME = `${CACHE_PREFIX}${APP_VERSION}`;

// Caches of the workers before versioned updates (Phase 4-5). Those workers
// cannot show the Restart banner, so a phone still running one gets the new
// version without waiting (the open page keeps its code until it reloads).
const PRE_UPDATE_BANNER_CACHES = ['nicplayer-shell-v1', 'nicplayer-shell-v2'];

const SHELL_FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'fonts/InterVariable.woff2',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-192.png',
  'icons/icon-maskable-512.png',
  'js/app-update.js',
  'js/app.js',
  'js/art-urls.js',
  'js/clock-offset.js',
  'js/database.js',
  'js/desktop-client.js',
  'js/dom.js',
  'js/format.js',
  'js/icons.js',
  'js/install-prompt.js',
  'js/library-records.js',
  'js/library-store.js',
  'js/local-network-permission.js',
  'js/pairing-link.js',
  'js/play-queue.js',
  'js/playlist-order.js',
  'js/playlist-records.js',
  'js/playsesh-records.js',
  'js/player.js',
  'js/resume-download.js',
  'js/sha256.js',
  'js/sync-plan.js',
  'js/sync-service.js',
  'js/track-actions.js',
  'js/track-files.js',
  'js/ui-parts.js',
  'js/views/library-view.js',
  'js/views/mini-player.js',
  'js/views/now-playing-view.js',
  'js/views/pairing-views.js',
  'js/views/playlist-view.js',
  'js/views/playlists-view.js',
  'js/views/playsesh-view.js',
  'js/views/sync-view.js',
];

/** True when the phone still has a cache from a worker that cannot ask the user to restart. */
async function hasPreUpdateBannerCache() {
  for (const cacheName of PRE_UPDATE_BANNER_CACHES) {
    const exists = await caches.has(cacheName);
    if (exists) {
      return true;
    }
  }
  return false;
}

async function installShell() {
  const cache = await caches.open(CACHE_NAME);
  // cache: 'reload' skips the browser's HTTP cache, so the copy stored is the deployed one.
  const requests = SHELL_FILES.map((path) => new Request(path, { cache: 'reload' }));
  await cache.addAll(requests);

  const replacesOldWorker = await hasPreUpdateBannerCache();
  if (replacesOldWorker) {
    await self.skipWaiting();
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(installShell());
});

async function deleteOtherVersionsCaches() {
  const cacheNames = await caches.keys();
  const otherShellCaches = cacheNames.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME);
  await Promise.all(otherShellCaches.map((name) => caches.delete(name)));
}

self.addEventListener('activate', (event) => {
  // clients.claim(): on the very first install the open page is served by this
  // worker at once, so the app opens offline from then on.
  event.waitUntil(deleteOtherVersionsCaches().then(() => self.clients.claim()));
});

self.addEventListener('message', (event) => {
  const message = event.data;
  if (message === null || typeof message !== 'object') {
    return;
  }
  if (message.type === 'skip-waiting') {
    self.skipWaiting();
    return;
  }
  if (message.type === 'get-version') {
    const replyPort = event.ports[0];
    if (replyPort !== undefined) {
      replyPort.postMessage({ version: APP_VERSION });
    }
  }
});

/** The cache key for a request: every page load (with or without ?host=&t=) is the same app page. */
function cacheKeyFor(request) {
  const isPageLoad = request.mode === 'navigate';
  if (isPageLoad) {
    return new Request('index.html');
  }
  return request;
}

function offlineResponse() {
  return new Response('nicplayer is offline and this file is not cached.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

/** Deployed versions: this version's cached copy; the network only for a file missing from it. */
async function respondCacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const isPageLoad = request.mode === 'navigate';
  const cachedResponse = await cache.match(cacheKeyFor(request), { ignoreSearch: isPageLoad });
  if (cachedResponse !== undefined) {
    return cachedResponse;
  }
  try {
    return await fetch(request);
  } catch {
    return offlineResponse();
  }
}

/** 'dev': the network, storing a copy; the cached copy only when offline. */
async function respondNetworkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cacheKey = cacheKeyFor(request);
  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok) {
      await cache.put(cacheKey, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const isPageLoad = request.mode === 'navigate';
    const cachedResponse = await cache.match(cacheKey, { ignoreSearch: isPageLoad });
    if (cachedResponse !== undefined) {
      return cachedResponse;
    }
    return offlineResponse();
  }
}

// The about page's folder, relative to the app's folder. The Pages workflow puts site/ there.
const ABOUT_PAGE_FOLDER = 'about';

/** True for "about" (GitHub Pages redirects it to "about/") and anything inside "about/". */
function isAboutPagePath(pathInsideScope) {
  if (pathInsideScope === ABOUT_PAGE_FOLDER) {
    return true;
  }
  const isInsideAboutFolder = pathInsideScope.startsWith(`${ABOUT_PAGE_FOLDER}/`);
  return isInsideAboutFolder;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') {
    return;
  }

  // Only this site's own files. Anything else (the computer on the LAN) is left
  // to the browser, untouched.
  const requestUrl = new URL(request.url);
  const isSameOrigin = requestUrl.origin === self.location.origin;
  if (!isSameOrigin) {
    return;
  }

  // Only files inside the app's folder (/nicplayer/ on GitHub Pages).
  const scopePath = new URL(self.registration.scope).pathname;
  const isInsideScope = requestUrl.pathname.startsWith(scopePath);
  if (!isInsideScope) {
    return;
  }

  // The about page (/nicplayer/about/, from site/) is a normal web page, not part
  // of the app: without this, a phone with the app installed would get the app's
  // index.html instead.
  const pathInsideScope = requestUrl.pathname.slice(scopePath.length);
  if (isAboutPagePath(pathInsideScope)) {
    return;
  }

  if (APP_VERSION === 'dev') {
    event.respondWith(respondNetworkFirst(request));
    return;
  }
  event.respondWith(respondCacheFirst(request));
});
