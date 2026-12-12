// The Playsesh skip limit: a desktop setting the phone receives in the manifest.
// Uses an in-memory settings repository, so it needs no SQLite.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSettingsService, DEFAULT_PLAYSESH_SKIP_LIMIT } from '../src/main/settings/settings-service.js';
import { buildManifest } from '../src/main/lan/manifest.js';

function createMemorySettingsRepository(initialValues = {}) {
  const values = new Map(Object.entries(initialValues));
  return {
    get(key, fallback) {
      if (!values.has(key)) {
        return fallback;
      }
      return values.get(key);
    },
    set(key, value) {
      // The real repository stores strings.
      values.set(key, String(value));
    },
  };
}

function createService(initialValues) {
  return createSettingsService({
    settingsRepository: createMemorySettingsRepository(initialValues),
    defaultLibraryDirectory: 'C:\\Music\\nicplayer',
    hasRunningJobs: () => false,
  });
}

test('the skip limit defaults to 3 and is part of the settings', () => {
  const service = createService();
  assert.equal(DEFAULT_PLAYSESH_SKIP_LIMIT, 3);
  assert.equal(service.getPlayseshSkipLimit(), 3);
  assert.equal(service.getSettings().settings.playseshSkipLimit, 3);
  assert.deepEqual(service.getPhoneSettings(), { playseshSkipLimit: 3 });
});

test('the skip limit accepts whole numbers 0-20 (0 = never take songs out)', () => {
  const service = createService();

  assert.equal(service.setPlayseshSkipLimit(5).ok, true);
  assert.equal(service.getPlayseshSkipLimit(), 5);
  assert.equal(service.setPlayseshSkipLimit(0).ok, true);
  assert.equal(service.getPlayseshSkipLimit(), 0);

  const negative = service.setPlayseshSkipLimit(-1);
  assert.equal(negative.ok, false);
  assert.match(negative.error, /negative/);
  const tooHigh = service.setPlayseshSkipLimit(21);
  assert.equal(tooHigh.ok, false);
  assert.match(tooHigh.error, /at most 20/);
  const notWhole = service.setPlayseshSkipLimit(2.5);
  assert.equal(notWhole.ok, false);
  assert.match(notWhole.error, /whole number/);

  // Refused values change nothing.
  assert.equal(service.getPlayseshSkipLimit(), 0);
});

test('a damaged stored value falls back to the default', () => {
  assert.equal(createService({ playsesh_skip_limit: 'abc' }).getPlayseshSkipLimit(), 3);
  assert.equal(createService({ playsesh_skip_limit: '99' }).getPlayseshSkipLimit(), 3);
});

test('the manifest carries the phone settings', () => {
  const tracksRepository = { listAll: () => [] };
  const playlistsRepository = { listAll: () => [], listTrackIds: () => [] };
  const manifest = buildManifest({
    tracksRepository,
    playlistsRepository,
    getPhoneSettings: () => ({ playseshSkipLimit: 4 }),
  });
  assert.deepEqual(manifest.phoneSettings, { playseshSkipLimit: 4 });

  const withoutSettings = buildManifest({ tracksRepository, playlistsRepository });
  assert.deepEqual(withoutSettings.phoneSettings, {});
});
