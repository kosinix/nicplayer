// The Playsesh skip rule switch: a desktop setting the phone receives in the manifest.
// Uses an in-memory settings repository, so it needs no SQLite.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSettingsService } from '../src/main/settings/settings-service.js';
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

test('the skip rule is on by default', () => {
  const service = createService();
  assert.equal(service.getPlayseshSkipRemoves(), true);
  assert.equal(service.getSettings().settings.playseshSkipRemoves, true);
  assert.deepEqual(service.getPhoneSettings(), { playseshSkipRemoves: true });
});

test('the skip rule can be turned off and on again', () => {
  const service = createService();
  const turnedOff = service.setPlayseshSkipRemoves(false);
  assert.equal(turnedOff.ok, true);
  assert.equal(turnedOff.settings.playseshSkipRemoves, false);
  assert.deepEqual(service.getPhoneSettings(), { playseshSkipRemoves: false });

  service.setPlayseshSkipRemoves(true);
  assert.equal(service.getPlayseshSkipRemoves(), true);
});

test('the skip rule switch accepts true or false only', () => {
  const service = createService();
  const notBoolean = service.setPlayseshSkipRemoves('false');
  assert.equal(notBoolean.ok, false);
  assert.match(notBoolean.error, /on or off/);
  assert.equal(service.getPlayseshSkipRemoves(), true);
});

test('a stored "false" reads as off; anything else as on', () => {
  assert.equal(createService({ playsesh_skip_removes: 'false' }).getPlayseshSkipRemoves(), false);
  assert.equal(createService({ playsesh_skip_removes: 'abc' }).getPlayseshSkipRemoves(), true);
});

test('the manifest carries the phone settings', () => {
  const tracksRepository = { listAll: () => [] };
  const playlistsRepository = { listAll: () => [], listTrackIds: () => [] };
  const manifest = buildManifest({
    tracksRepository,
    playlistsRepository,
    getPhoneSettings: () => ({ playseshSkipRemoves: false }),
  });
  assert.deepEqual(manifest.phoneSettings, { playseshSkipRemoves: false });

  const withoutSettings = buildManifest({ tracksRepository, playlistsRepository });
  assert.deepEqual(withoutSettings.phoneSettings, {});
});
