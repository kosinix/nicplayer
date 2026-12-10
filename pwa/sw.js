// Service worker: makes the app itself open without a connection.
//
// It caches the APP SHELL ONLY (the files listed below). It never touches:
//  - music and album art: those live in OPFS, written by the page;
//  - requests to the computer (http://<LAN address>): those go to another origin,
//    and must come from the page anyway (Chrome's Local Network Access does not
//    cover service workers).
//
// Strategy: "stale while revalidate". The cached copy is served at once (fast,
// works offline), and a fresh copy is fetched in the background for next time.
// So a new deploy shows up on the second launch after it.
//
// When files are added, removed or renamed: update SHELL_FILES and bump
// CACHE_VERSION. tests/pwa/service-worker.test.js checks that the list matches
// the files in pwa/.

const CACHE_VERSION = 2;
const CACHE_NAME = `nicplayer-shell-v${CACHE_VERSION}`;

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
  'js/app.js',
  'js/art-urls.js',
  'js/clock-offset.js',
  'js/database.js',
  'js/desktop-client.js',
  'js/dom.js',
  'js/format.js',
  'js/icons.js',
  'js/library-records.js',
  'js/library-store.js',
  'js/local-network-permission.js',
  'js/pairing-link.js',
  'js/play-queue.js',
  'js/playlist-order.js',
  'js/playlist-records.js',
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
  'js/views/sync-view.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // cache: 'reload' skips the browser's HTTP cache, so the copy stored is the deployed one.
      const requests = SHELL_FILES.map((path) => new Request(path, { cache: 'reload' }));
      return cache.addAll(requests);
    }),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      const oldShellCaches = cacheNames.filter((name) => name.startsWith('nicplayer-shell-') && name !== CACHE_NAME);
      return Promise.all(oldShellCaches.map((name) => caches.delete(name)));
    }).then(() => self.clients.claim()),
  );
});

/** Fetches a fresh copy and stores it; resolves to the response (or undefined when offline). */
async function refreshCachedCopy(cache, cacheKey, request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(cacheKey, response.clone());
    }
    return response;
  } catch {
    return undefined;
  }
}

async function respondFromShell(event) {
  const request = event.request;
  const cache = await caches.open(CACHE_NAME);

  // Every page load (with or without ?host=&t=) is the same app page.
  const isPageLoad = request.mode === 'navigate';
  let cacheKey = request;
  if (isPageLoad) {
    cacheKey = new Request('index.html');
  }

  const cachedResponse = await cache.match(cacheKey, { ignoreSearch: isPageLoad });
  const refreshPromise = refreshCachedCopy(cache, cacheKey, request);

  if (cachedResponse !== undefined) {
    event.waitUntil(refreshPromise);
    return cachedResponse;
  }

  const networkResponse = await refreshPromise;
  if (networkResponse !== undefined) {
    return networkResponse;
  }
  return new Response('nicplayer is offline and this file is not cached.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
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

  event.respondWith(respondFromShell(event));
});
