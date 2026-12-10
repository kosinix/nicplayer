// The about page (site/) is deployed with the phone app, at /nicplayer/about/
// (.github/workflows/pages.yml). These tests check that:
//  - the app's service worker leaves the about page to the network, so a phone
//    with the app installed sees the page and not the app;
//  - the two folders cannot collide, and every app file the page borrows exists.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const SCOPE = 'https://kosinix.github.io/nicplayer/';

function readText(relativePath) {
  return readFileSync(new URL(`../../${relativePath}`, import.meta.url), 'utf8');
}

/**
 * Runs the real pwa/sw.js in a sandbox with just enough of a worker around it,
 * and returns its fetch handler.
 */
function loadFetchHandler() {
  const listeners = {};
  const fakeWorkerScope = {
    location: new URL(`${SCOPE}sw.js`),
    registration: { scope: SCOPE },
    addEventListener(type, listener) {
      listeners[type] = listener;
    },
  };
  const sandbox = {
    self: fakeWorkerScope,
    URL,
    Request: class FakeRequest {},
    Response: class FakeResponse {},
    caches: {},
    fetch: async () => {
      throw new Error('fetch is not expected in this test');
    },
  };
  runInNewContext(readText('pwa/sw.js'), sandbox);
  assert.equal(typeof listeners.fetch, 'function', 'sw.js has no fetch listener');
  return listeners.fetch;
}

/** True when the service worker answers the request itself (cache), false when it leaves it to the browser. */
function workerAnswers(fetchHandler, url, mode) {
  let answered = false;
  const event = {
    request: { method: 'GET', url, mode },
    respondWith(promise) {
      answered = true;
      // The response itself is not checked here; keep a rejection from leaking.
      Promise.resolve(promise).catch(() => {});
    },
  };
  fetchHandler(event);
  return answered;
}

test('the service worker leaves the about page to the network', () => {
  const fetchHandler = loadFetchHandler();
  assert.equal(workerAnswers(fetchHandler, `${SCOPE}about/`, 'navigate'), false);
  assert.equal(workerAnswers(fetchHandler, `${SCOPE}about`, 'navigate'), false);
  assert.equal(workerAnswers(fetchHandler, `${SCOPE}about/index.html`, 'navigate'), false);
  assert.equal(workerAnswers(fetchHandler, `${SCOPE}about/site.css`, 'no-cors'), false);
});

test('the service worker still answers the app itself', () => {
  const fetchHandler = loadFetchHandler();
  assert.equal(workerAnswers(fetchHandler, SCOPE, 'navigate'), true);
  assert.equal(workerAnswers(fetchHandler, `${SCOPE}?host=192.168.1.5:8787&t=abc`, 'navigate'), true);
  assert.equal(workerAnswers(fetchHandler, `${SCOPE}js/app.js`, 'cors'), true);
  // The about page borrows the app's font; that stays cached like the rest of the app.
  assert.equal(workerAnswers(fetchHandler, `${SCOPE}fonts/InterVariable.woff2`, 'cors'), true);
  // Only the exact folder name is the about page.
  assert.equal(workerAnswers(fetchHandler, `${SCOPE}aboutx/`, 'navigate'), true);
});

test('the app has no about folder of its own (the workflow puts site/ there)', () => {
  const pwaAboutFolder = new URL('../../pwa/about', import.meta.url);
  assert.equal(existsSync(pwaAboutFolder), false, 'pwa/about would collide with the about page from site/');
});

test('every app file the about page links to with ../ exists in pwa/', () => {
  const pageSource = readText('site/index.html') + readText('site/site.css');
  const borrowedPaths = [...pageSource.matchAll(/(?:href|src|url\()=?["']?\.\.\/([^"')]+)/g)].map((match) => match[1]);
  assert.ok(borrowedPaths.length > 0, 'expected the page to use the app\'s font and icons');
  const missing = borrowedPaths.filter((path) => !existsSync(new URL(`../../pwa/${path}`, import.meta.url)));
  assert.deepEqual(missing, [], 'The about page links to these, but pwa/ does not have them');
});
