// The LAN server, started for real on a free port and called over HTTP:
// pairing, device keys, CORS, the manifest, Range requests, and phone changes.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/main/database/open-database.js';
import {
  createDevicesRepository,
  createPlayEventsRepository,
  createPlaylistsRepository,
  createTracksRepository,
} from '../src/main/database/repositories.js';
import { createPairingTokenStore, hashDeviceKey } from '../src/main/lan/device-auth.js';
import { createLanServer, MAX_JSON_BODY_BYTES } from '../src/main/lan/lan-server.js';

const ALLOWED_ORIGIN = 'https://kosinix.github.io';
const TRACK_ID = 'aaaaaaaaaaa';
const DELETED_TRACK_ID = 'ddddddddddd';
const NO_ART_TRACK_ID = 'nnnnnnnnnnn';
// 1000 bytes: 0..9 repeated, so any range can be checked by value.
const AUDIO_BYTES = Buffer.from('0123456789'.repeat(100));

let database;
let tracksRepository;
let playlistsRepository;
let devicesRepository;
let playEventsRepository;
let pairingTokens;
let lanServer;
let baseUrl;
const changes = [];

before(async () => {
  const libraryDirectory = mkdtempSync(path.join(os.tmpdir(), 'nicplayer-lan-test-'));
  database = openDatabase(':memory:');
  tracksRepository = createTracksRepository(database);
  playlistsRepository = createPlaylistsRepository(database);
  devicesRepository = createDevicesRepository(database);
  playEventsRepository = createPlayEventsRepository(database);
  pairingTokens = createPairingTokenStore();

  for (const trackId of [TRACK_ID, DELETED_TRACK_ID, NO_ART_TRACK_ID]) {
    const mp3Path = path.join(libraryDirectory, `${trackId}.mp3`);
    const jpgPath = path.join(libraryDirectory, `${trackId}.jpg`);
    writeFileSync(mp3Path, AUDIO_BYTES);
    writeFileSync(jpgPath, 'fake jpg');
    let artPath = jpgPath;
    if (trackId === NO_ART_TRACK_ID) {
      artPath = null;
    }
    tracksRepository.upsert({
      id: trackId,
      title: `Title ${trackId}`,
      artist: 'Artist',
      durationSec: 100,
      filePath: mp3Path,
      artPath,
      sha256: `hash-${trackId}`,
      size: AUDIO_BYTES.length,
      sourceUrl: `https://www.youtube.com/watch?v=${trackId}`,
    });
  }
  tracksRepository.softDelete(DELETED_TRACK_ID);

  lanServer = createLanServer({
    tracksRepository,
    playlistsRepository,
    devicesRepository,
    playEventsRepository,
    pairingTokens,
    getAllowedOrigin: () => ALLOWED_ORIGIN,
    runInTransaction: (work) => database.transaction(work)(),
    onChange: (change) => changes.push(change),
  });
  // Port 0 = any free port; 127.0.0.1 so the test does not open a LAN port.
  const startResult = await lanServer.start(0, '127.0.0.1');
  assert.equal(startResult.ok, true);
  baseUrl = `http://127.0.0.1:${lanServer.getState().port}`;
});

after(async () => {
  await lanServer.stop();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function pairNewDevice(deviceName = 'Test phone') {
  const { token } = pairingTokens.issue();
  const response = await postJson('/pair', { token, deviceName });
  assert.equal(response.status, 200);
  return response.json();
}

function postJson(urlPath, body, headers = {}) {
  return fetch(`${baseUrl}${urlPath}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function authHeaders(deviceKey) {
  return { Authorization: `Bearer ${deviceKey}` };
}

// ---------------------------------------------------------------------------
// Pairing and device keys
// ---------------------------------------------------------------------------

test('pairing returns a device ID and key, and stores only the hash of the key', async () => {
  const { deviceId, deviceKey } = await pairNewDevice('Pixel');
  assert.match(deviceId, /^[0-9a-f-]{36}$/);
  assert.equal(deviceKey.length, 43);

  const device = devicesRepository.findById(deviceId);
  assert.equal(device.name, 'Pixel');
  assert.equal(device.keyHash, hashDeviceKey(deviceKey));
  assert.notEqual(device.keyHash, deviceKey);
  assert.ok(changes.some((change) => change.type === 'device-paired' && change.deviceId === deviceId));
});

test('a pairing token works only once', async () => {
  const { token } = pairingTokens.issue();
  const first = await postJson('/pair', { token, deviceName: 'Phone' });
  assert.equal(first.status, 200);

  const second = await postJson('/pair', { token, deviceName: 'Phone' });
  assert.equal(second.status, 403);
  assert.match((await second.json()).error, /already used/);
});

test('an unknown pairing token is refused', async () => {
  const response = await postJson('/pair', { token: 'made-up', deviceName: 'Phone' });
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /not valid/);
});

test('a missing device name is refused without using up the token', async () => {
  const { token } = pairingTokens.issue();
  const withoutName = await postJson('/pair', { token });
  assert.equal(withoutName.status, 400);
  assert.match((await withoutName.json()).error, /deviceName/);

  const withName = await postJson('/pair', { token, deviceName: 'Phone' });
  assert.equal(withName.status, 200);
});

test('requests without a key, with a malformed header, or with a wrong key get 401', async () => {
  const noKey = await fetch(`${baseUrl}/manifest`);
  assert.equal(noKey.status, 401);
  assert.equal(noKey.headers.get('www-authenticate'), 'Bearer');
  assert.match((await noKey.json()).error, /Missing Authorization/);

  const malformed = await fetch(`${baseUrl}/manifest`, { headers: { Authorization: 'Basic abc' } });
  assert.equal(malformed.status, 401);
  assert.match((await malformed.json()).error, /Bearer/);

  const wrongKey = await fetch(`${baseUrl}/manifest`, { headers: authHeaders('not-a-real-key') });
  assert.equal(wrongKey.status, 401);
  assert.match((await wrongKey.json()).error, /not valid/);
});

test('an unpaired device loses access at once', async () => {
  const { deviceId, deviceKey } = await pairNewDevice();
  const before = await fetch(`${baseUrl}/manifest`, { headers: authHeaders(deviceKey) });
  assert.equal(before.status, 200);

  devicesRepository.deleteById(deviceId);
  const afterUnpair = await fetch(`${baseUrl}/manifest`, { headers: authHeaders(deviceKey) });
  assert.equal(afterUnpair.status, 401);
});

// ---------------------------------------------------------------------------
// Manifest and files
// ---------------------------------------------------------------------------

test('the manifest lists tracks (deleted ones too) and playlists, without file paths', async () => {
  const { deviceKey } = await pairNewDevice();
  const response = await fetch(`${baseUrl}/manifest`, { headers: authHeaders(deviceKey) });
  assert.equal(response.status, 200);
  const manifest = await response.json();

  assert.ok(!Number.isNaN(Date.parse(manifest.serverTime)));
  assert.deepEqual(manifest.neighbors, {});

  const track = manifest.tracks.find((item) => item.id === TRACK_ID);
  assert.deepEqual(Object.keys(track).sort(), [
    'artist', 'deletedAt', 'durationSec', 'hasArt', 'id', 'sha256', 'size', 'title', 'updatedAt',
  ]);
  assert.equal(track.deletedAt, null);
  assert.equal(track.hasArt, true);

  const deletedTrack = manifest.tracks.find((item) => item.id === DELETED_TRACK_ID);
  assert.notEqual(deletedTrack.deletedAt, null);

  const noArtTrack = manifest.tracks.find((item) => item.id === NO_ART_TRACK_ID);
  assert.equal(noArtTrack.hasArt, false);
});

test('audio: whole file 200, Range 206 with the right bytes, past the end 416, HEAD has no body', async () => {
  const { deviceKey } = await pairNewDevice();
  const audioUrl = `${baseUrl}/tracks/${TRACK_ID}/audio`;

  const whole = await fetch(audioUrl, { headers: authHeaders(deviceKey) });
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('content-type'), 'audio/mpeg');
  assert.equal(whole.headers.get('accept-ranges'), 'bytes');
  assert.equal(whole.headers.get('content-length'), '1000');
  assert.deepEqual(Buffer.from(await whole.arrayBuffer()), AUDIO_BYTES);

  const part = await fetch(audioUrl, { headers: { ...authHeaders(deviceKey), Range: 'bytes=500-509' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 500-509/1000');
  assert.equal(part.headers.get('content-length'), '10');
  assert.equal(Buffer.from(await part.arrayBuffer()).toString(), '0123456789');

  const fromMiddle = await fetch(audioUrl, { headers: { ...authHeaders(deviceKey), Range: 'bytes=995-' } });
  assert.equal(fromMiddle.status, 206);
  assert.equal(fromMiddle.headers.get('content-range'), 'bytes 995-999/1000');
  assert.equal(Buffer.from(await fromMiddle.arrayBuffer()).toString(), '56789');

  const pastEnd = await fetch(audioUrl, { headers: { ...authHeaders(deviceKey), Range: 'bytes=5000-' } });
  assert.equal(pastEnd.status, 416);
  assert.equal(pastEnd.headers.get('content-range'), 'bytes */1000');

  const head = await fetch(audioUrl, { method: 'HEAD', headers: authHeaders(deviceKey) });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), '1000');
  assert.equal((await head.arrayBuffer()).byteLength, 0);
});

test('art is served; deleted, unknown and invalid tracks are refused', async () => {
  const { deviceKey } = await pairNewDevice();
  const headers = authHeaders(deviceKey);

  const art = await fetch(`${baseUrl}/tracks/${TRACK_ID}/art`, { headers });
  assert.equal(art.status, 200);
  assert.equal(art.headers.get('content-type'), 'image/jpeg');

  const noArt = await fetch(`${baseUrl}/tracks/${NO_ART_TRACK_ID}/art`, { headers });
  assert.equal(noArt.status, 404);

  const deleted = await fetch(`${baseUrl}/tracks/${DELETED_TRACK_ID}/audio`, { headers });
  assert.equal(deleted.status, 404);
  assert.match((await deleted.json()).error, /deleted/);

  const unknown = await fetch(`${baseUrl}/tracks/zzzzzzzzzzz/audio`, { headers });
  assert.equal(unknown.status, 404);

  const invalid = await fetch(`${baseUrl}/tracks/..%2F..%2Fsecret/audio`, { headers });
  assert.equal(invalid.status, 400);
});

test('unknown paths get 404 and wrong methods 405', async () => {
  const { deviceKey } = await pairNewDevice();
  const unknown = await fetch(`${baseUrl}/nothing-here`, { headers: authHeaders(deviceKey) });
  assert.equal(unknown.status, 404);

  const wrongMethod = await fetch(`${baseUrl}/manifest`, { method: 'POST', headers: authHeaders(deviceKey) });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), 'GET');
});

// ---------------------------------------------------------------------------
// CORS
// ---------------------------------------------------------------------------

test('preflight from the phone app origin is answered with the CORS headers', async () => {
  const response = await fetch(`${baseUrl}/manifest`, {
    method: 'OPTIONS',
    headers: {
      Origin: ALLOWED_ORIGIN,
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization',
      'Access-Control-Request-Private-Network': 'true',
    },
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
  assert.equal(response.headers.get('access-control-allow-methods'), 'GET, POST');
  assert.equal(response.headers.get('access-control-allow-headers'), 'Authorization, Content-Type');
  assert.equal(response.headers.get('access-control-allow-private-network'), 'true');
});

test('preflight and requests from other origins are refused', async () => {
  const preflight = await fetch(`${baseUrl}/manifest`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' },
  });
  assert.equal(preflight.status, 403);
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);

  const { deviceKey } = await pairNewDevice();
  const request = await fetch(`${baseUrl}/manifest`, {
    headers: { ...authHeaders(deviceKey), Origin: 'https://evil.example' },
  });
  assert.equal(request.status, 403);
});

test('preflight asking for a method or header we do not allow is refused', async () => {
  const badMethod = await fetch(`${baseUrl}/manifest`, {
    method: 'OPTIONS',
    headers: { Origin: ALLOWED_ORIGIN, 'Access-Control-Request-Method': 'DELETE' },
  });
  assert.equal(badMethod.status, 405);

  const badHeader = await fetch(`${baseUrl}/manifest`, {
    method: 'OPTIONS',
    headers: {
      Origin: ALLOWED_ORIGIN,
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization, x-custom',
    },
  });
  assert.equal(badHeader.status, 403);
});

test('responses to the phone app carry Access-Control-Allow-Origin, errors included', async () => {
  const { deviceKey } = await pairNewDevice();
  const ok = await fetch(`${baseUrl}/tracks/${TRACK_ID}/audio`, {
    headers: { ...authHeaders(deviceKey), Origin: ALLOWED_ORIGIN, Range: 'bytes=0-1' },
  });
  assert.equal(ok.status, 206);
  assert.equal(ok.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
  assert.match(ok.headers.get('access-control-expose-headers'), /Content-Range/);

  // Without CORS headers on a 401, the PWA could not read why it failed.
  const unauthorized = await fetch(`${baseUrl}/manifest`, { headers: { Origin: ALLOWED_ORIGIN } });
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
});

// ---------------------------------------------------------------------------
// Request bodies
// ---------------------------------------------------------------------------

test('bodies must be JSON, valid, and not too large', async () => {
  const { deviceKey } = await pairNewDevice();
  const headers = authHeaders(deviceKey);

  const wrongType = await fetch(`${baseUrl}/events`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'text/plain' },
    body: '{}',
  });
  assert.equal(wrongType.status, 415);

  const invalidJson = await fetch(`${baseUrl}/events`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: '{not json',
  });
  assert.equal(invalidJson.status, 400);
  assert.match((await invalidJson.json()).error, /not valid JSON/);

  const tooLarge = await fetch(`${baseUrl}/events`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: 'x'.repeat(MAX_JSON_BODY_BYTES + 1),
  });
  assert.equal(tooLarge.status, 413);
});

// ---------------------------------------------------------------------------
// Phone changes
// ---------------------------------------------------------------------------

test('POST /events stores the batch with the device ID', async () => {
  const { deviceId, deviceKey } = await pairNewDevice();
  const countBefore = playEventsRepository.count();

  const response = await postJson(
    '/events',
    {
      events: [
        { trackId: TRACK_ID, event: 'play', at: '2026-12-10T10:00:00.000Z' },
        { trackId: TRACK_ID, event: 'like', at: '2026-12-10T10:01:00Z' },
      ],
    },
    authHeaders(deviceKey),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { acceptedCount: 2 });
  assert.equal(playEventsRepository.count(), countBefore + 2);

  const rows = database.prepare('SELECT * FROM play_events WHERE device_id = ? ORDER BY id').all(deviceId);
  assert.equal(rows[1].event, 'like');
  assert.equal(rows[1].at, '2026-12-10T10:01:00.000Z');
});

test('POST /events refuses the whole batch when one event is invalid', async () => {
  const { deviceKey } = await pairNewDevice();
  const countBefore = playEventsRepository.count();

  const response = await postJson(
    '/events',
    {
      events: [
        { trackId: TRACK_ID, event: 'play', at: '2026-12-10T10:00:00Z' },
        { trackId: TRACK_ID, event: 'dance', at: '2026-12-10T10:00:00Z' },
      ],
    },
    authHeaders(deviceKey),
  );
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /events\[1\]\.event/);
  assert.equal(playEventsRepository.count(), countBefore);
});

test('POST /playlists creates phone playlists and drops songs the computer does not have', async () => {
  const { deviceKey } = await pairNewDevice();
  const playlistId = '11111111-1111-4111-8111-111111111111';

  const response = await postJson(
    '/playlists',
    {
      playlists: [
        {
          id: playlistId,
          name: '  Gym  ',
          trackIds: [TRACK_ID, 'zzzzzzzzzzz', DELETED_TRACK_ID, TRACK_ID],
          updatedAt: '2026-12-10T10:00:00Z',
          deletedAt: null,
        },
      ],
    },
    authHeaders(deviceKey),
  );
  assert.equal(response.status, 200);
  const { results } = await response.json();
  assert.deepEqual(results, [{ id: playlistId, outcome: 'created', droppedTrackCount: 3 }]);

  const playlist = playlistsRepository.findById(playlistId);
  assert.equal(playlist.name, 'Gym');
  assert.equal(playlist.origin, 'phone');
  assert.deepEqual(playlistsRepository.listTrackIds(playlistId), [TRACK_ID]);
  assert.ok(changes.some((change) => change.type === 'playlists-changed'));
});

test('POST /playlists: the newer updatedAt wins', async () => {
  const { deviceKey } = await pairNewDevice();
  const playlistId = '22222222-2222-4222-8222-222222222222';
  playlistsRepository.create({ id: playlistId, name: 'Desktop name', origin: 'desktop' });
  const desktopUpdatedAt = playlistsRepository.findById(playlistId).updatedAt;
  const desktopTime = Date.parse(desktopUpdatedAt);

  const olderEdit = {
    id: playlistId,
    name: 'Older phone name',
    trackIds: [TRACK_ID],
    updatedAt: new Date(desktopTime - 60_000).toISOString(),
  };
  const olderResponse = await postJson('/playlists', { playlists: [olderEdit] }, authHeaders(deviceKey));
  const olderResults = (await olderResponse.json()).results;
  assert.equal(olderResults[0].outcome, 'kept-computer-version');
  assert.equal(playlistsRepository.findById(playlistId).name, 'Desktop name');

  const newerEdit = { ...olderEdit, name: 'Newer phone name', updatedAt: new Date(desktopTime + 60_000).toISOString() };
  const newerResponse = await postJson('/playlists', { playlists: [newerEdit] }, authHeaders(deviceKey));
  const newerResults = (await newerResponse.json()).results;
  assert.equal(newerResults[0].outcome, 'updated');

  const updated = playlistsRepository.findById(playlistId);
  assert.equal(updated.name, 'Newer phone name');
  assert.equal(updated.origin, 'desktop');
  assert.deepEqual(playlistsRepository.listTrackIds(playlistId), [TRACK_ID]);
  // The desktop's own clock is used, so its timestamp moves forward.
  assert.ok(Date.parse(updated.updatedAt) >= desktopTime);
});

test('POST /playlists: a newer deletion deletes; an unknown deleted playlist is ignored', async () => {
  const { deviceKey } = await pairNewDevice();
  const playlistId = '33333333-3333-4333-8333-333333333333';
  playlistsRepository.create({ id: playlistId, name: 'To delete', origin: 'desktop' });
  const later = new Date(Date.now() + 60_000).toISOString();

  const response = await postJson(
    '/playlists',
    {
      playlists: [
        { id: playlistId, name: 'To delete', trackIds: [], updatedAt: later, deletedAt: later },
        { id: '44444444-4444-4444-8444-444444444444', name: 'Never synced', trackIds: [], updatedAt: later, deletedAt: later },
      ],
    },
    authHeaders(deviceKey),
  );
  const { results } = await response.json();
  assert.equal(results[0].outcome, 'deleted');
  assert.equal(results[1].outcome, 'ignored-unknown-deleted');
  assert.notEqual(playlistsRepository.findById(playlistId).deletedAt, null);
  assert.equal(playlistsRepository.findById('44444444-4444-4444-8444-444444444444'), null);
});

test('POST /playlists refuses the whole batch when one playlist is invalid', async () => {
  const { deviceKey } = await pairNewDevice();
  const validId = '55555555-5555-4555-8555-555555555555';
  const response = await postJson(
    '/playlists',
    {
      playlists: [
        { id: validId, name: 'Fine', trackIds: [], updatedAt: '2026-12-10T10:00:00Z' },
        { id: 'not-a-uuid', name: 'Broken', trackIds: [], updatedAt: '2026-12-10T10:00:00Z' },
      ],
    },
    authHeaders(deviceKey),
  );
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /playlists\[1\]\.id/);
  assert.equal(playlistsRepository.findById(validId), null);
});

test('starting on a port that is in use gives a clear message', async () => {
  const secondServer = createLanServer({
    tracksRepository,
    playlistsRepository,
    devicesRepository,
    playEventsRepository,
    pairingTokens,
    getAllowedOrigin: () => ALLOWED_ORIGIN,
    runInTransaction: (work) => database.transaction(work)(),
  });
  const usedPort = lanServer.getState().port;
  const result = await secondServer.start(usedPort, '127.0.0.1');
  assert.equal(result.ok, false);
  assert.match(result.error, new RegExp(`Port ${usedPort} is already used`));
  assert.equal(secondServer.getState().status, 'error');
});
