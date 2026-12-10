// The PWA is deployed on its own (only pwa/ goes to GitHub Pages), so a few
// desktop modules are copied into it. This keeps the playlist rules identical.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function readText(relativePath) {
  return readFileSync(new URL(`../../${relativePath}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
}

test('pwa/js/playlist-order.js is the desktop file plus a two-line header', () => {
  const desktopCopy = readText('desktop/src/main/playlists/playlist-order.js');
  const pwaCopy = readText('pwa/js/playlist-order.js');
  const pwaWithoutHeader = pwaCopy.split('\n').slice(2).join('\n');
  assert.equal(pwaWithoutHeader, desktopCopy);
});

test('the phone checks playlist names with the same limit as the desktop', async () => {
  const desktop = await import('../../desktop/src/main/playlists/playlist-service.js');
  const pwa = await import('../../pwa/js/playlist-records.js');
  assert.equal(pwa.MAX_PLAYLIST_NAME_LENGTH, desktop.MAX_PLAYLIST_NAME_LENGTH);
});
