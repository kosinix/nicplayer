// Which file a nicplayer-media:// URL may serve. These tests guard the rule that
// the renderer can only ever reach "<videoId>.mp3" / "<videoId>.jpg" files that
// the database knows about.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMediaUrl, resolveMediaFile } from '../src/main/media/media-request.js';

const TRACK_ID = 'dQw4w9WgXcQ';

function makeTrack(overrides = {}) {
  return {
    id: TRACK_ID,
    filePath: `C:\\Music\\nicplayer\\${TRACK_ID}.mp3`,
    artPath: `C:\\Music\\nicplayer\\${TRACK_ID}.jpg`,
    deletedAt: null,
    ...overrides,
  };
}

test('parses audio and art URLs', () => {
  assert.deepEqual(parseMediaUrl(`nicplayer-media://track/${TRACK_ID}/audio`), {
    ok: true,
    trackId: TRACK_ID,
    kind: 'audio',
  });
  assert.deepEqual(parseMediaUrl(`nicplayer-media://track/${TRACK_ID}/art?v=abc123`), {
    ok: true,
    trackId: TRACK_ID,
    kind: 'art',
  });
});

test('rejects unknown hosts, kinds and malformed IDs', () => {
  assert.equal(parseMediaUrl(`nicplayer-media://other/${TRACK_ID}/audio`).ok, false);
  assert.equal(parseMediaUrl(`nicplayer-media://track/${TRACK_ID}/video`).ok, false);
  assert.equal(parseMediaUrl('nicplayer-media://track/short/audio').ok, false);
  assert.equal(parseMediaUrl(`nicplayer-media://track/${TRACK_ID}/audio/extra`).ok, false);
  assert.equal(parseMediaUrl(`https://track/${TRACK_ID}/audio`).ok, false);
});

test('path traversal attempts are rejected', () => {
  // URL parsing normalizes "..", so these collapse to a wrong shape or a bad ID.
  assert.equal(parseMediaUrl('nicplayer-media://track/../../Windows/audio').ok, false);
  assert.equal(parseMediaUrl('nicplayer-media://track/%2e%2e%5cwin.ini/audio').ok, false);
});

test('resolves the MP3 and JPG from the track row', () => {
  const audio = resolveMediaFile(makeTrack(), TRACK_ID, 'audio');
  assert.equal(audio.ok, true);
  assert.equal(audio.contentType, 'audio/mpeg');

  const art = resolveMediaFile(makeTrack(), TRACK_ID, 'art');
  assert.equal(art.ok, true);
  assert.equal(art.contentType, 'image/jpeg');
});

test('unknown, deleted and art-less tracks give 404', () => {
  assert.equal(resolveMediaFile(null, TRACK_ID, 'audio').status, 404);
  assert.equal(resolveMediaFile(makeTrack({ deletedAt: '2026-01-01' }), TRACK_ID, 'audio').status, 404);
  assert.equal(resolveMediaFile(makeTrack({ artPath: null }), TRACK_ID, 'art').status, 404);
});

test('a stored path whose file name does not match the track is refused', () => {
  const track = makeTrack({ filePath: 'C:\\Windows\\win.ini' });
  assert.equal(resolveMediaFile(track, TRACK_ID, 'audio').status, 403);
});

test('resolves an M4A as audio/mp4', () => {
  const track = makeTrack({ filePath: `C:\\Music\\nicplayer\\${TRACK_ID}.m4a` });
  const audio = resolveMediaFile(track, TRACK_ID, 'audio');
  assert.equal(audio.ok, true);
  assert.equal(audio.contentType, 'audio/mp4');
});

test('an M4A named after another track is refused', () => {
  const track = makeTrack({ filePath: 'C:\\Music\\nicplayer\\zzzzzzzzzzz.m4a' });
  assert.equal(resolveMediaFile(track, TRACK_ID, 'audio').status, 403);
});
