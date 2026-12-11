// yt-dlp after an app update: the version comparison, and that an older bundled
// yt-dlp.exe is updated again at startup. yt-dlp itself is replaced by fakes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/main/database/open-database.js';
import { createSettingsRepository } from '../src/main/database/repositories.js';
import {
  LAST_KNOWN_VERSION_SETTING,
  compareYtDlpVersions,
  createYtDlpVersionService,
} from '../src/main/ytdlp/ytdlp-version-service.js';

test('compareYtDlpVersions orders yt-dlp versions by their numbers', () => {
  assert.ok(compareYtDlpVersions('2026.11.30', '2026.12.06') < 0);
  assert.ok(compareYtDlpVersions('2026.12.10', '2026.12.06') > 0);
  assert.equal(compareYtDlpVersions('2026.12.06', '2026.12.06'), 0);
  assert.ok(compareYtDlpVersions('2026.12.06', '2026.12.06.1') < 0);
  // Not compared as text: "2026.12.6" is newer than "2026.12.06"? No, equal; and 10 > 9.
  assert.equal(compareYtDlpVersions('2026.12.6', '2026.12.06'), 0);
  assert.ok(compareYtDlpVersions('2026.12.10', '2026.12.9') > 0);
  assert.equal(compareYtDlpVersions('nightly', '2026.12.06'), null);
  assert.equal(compareYtDlpVersions('2026.12.06', ''), null);
});

// A fake yt-dlp: readVersion reports diskVersion; runUpdate moves it to updateTo.
function createServiceForTest({ diskVersion, lastKnownVersion = null, updateTo = '2026.12.10', updateFails = false, jobsRunning = false }) {
  const database = openDatabase(':memory:');
  const settingsRepository = createSettingsRepository(database);
  if (lastKnownVersion !== null) {
    settingsRepository.set(LAST_KNOWN_VERSION_SETTING, lastKnownVersion);
  }
  const fakeYtDlp = { diskVersion, updateCount: 0 };
  const service = createYtDlpVersionService({
    settingsRepository,
    readVersion: async () => ({ ok: true, version: fakeYtDlp.diskVersion }),
    runUpdate: async () => {
      fakeYtDlp.updateCount += 1;
      if (updateFails) {
        return { ok: false, error: 'yt-dlp update failed:\nno internet' };
      }
      fakeYtDlp.diskVersion = updateTo;
      return { ok: true, version: updateTo, output: 'Updated' };
    },
    hasRunningJobs: () => jobsRunning,
  });
  return { service, settingsRepository, fakeYtDlp };
}

test('first start: remembers the version and updates nothing', async () => {
  const { service, settingsRepository, fakeYtDlp } = createServiceForTest({ diskVersion: '2026.12.06' });
  const result = await service.restoreIfDowngraded();
  assert.deepEqual(result, { ok: true, restored: false, version: '2026.12.06' });
  assert.equal(fakeYtDlp.updateCount, 0);
  assert.equal(settingsRepository.get(LAST_KNOWN_VERSION_SETTING), '2026.12.06');
});

test('same or newer yt-dlp on disk: nothing to do, the newer one is remembered', async () => {
  const { service, settingsRepository, fakeYtDlp } = createServiceForTest({
    diskVersion: '2026.12.10',
    lastKnownVersion: '2026.12.06',
  });
  const result = await service.restoreIfDowngraded();
  assert.equal(result.restored, false);
  assert.equal(fakeYtDlp.updateCount, 0);
  assert.equal(settingsRepository.get(LAST_KNOWN_VERSION_SETTING), '2026.12.10');
});

test('an app update put back an older yt-dlp: it is updated again', async () => {
  const { service, settingsRepository, fakeYtDlp } = createServiceForTest({
    diskVersion: '2026.12.06',
    lastKnownVersion: '2026.12.10',
    updateTo: '2026.12.11',
  });
  const result = await service.restoreIfDowngraded();
  assert.deepEqual(result, { ok: true, restored: true, version: '2026.12.11', previousVersion: '2026.12.06' });
  assert.equal(fakeYtDlp.updateCount, 1);
  assert.equal(settingsRepository.get(LAST_KNOWN_VERSION_SETTING), '2026.12.11');
});

test('a failed restore keeps the newer version remembered, so the next start tries again', async () => {
  const { service, settingsRepository } = createServiceForTest({
    diskVersion: '2026.12.06',
    lastKnownVersion: '2026.12.10',
    updateFails: true,
  });
  const result = await service.restoreIfDowngraded();
  assert.equal(result.ok, false);
  assert.match(result.error, /no internet/);
  assert.equal(settingsRepository.get(LAST_KNOWN_VERSION_SETTING), '2026.12.10');
});

test('reading an older version does not lower the remembered one', async () => {
  const { service, settingsRepository } = createServiceForTest({
    diskVersion: '2026.12.06',
    lastKnownVersion: '2026.12.10',
  });
  await service.getVersion();
  assert.equal(settingsRepository.get(LAST_KNOWN_VERSION_SETTING), '2026.12.10');
});

test('the update button is refused while downloads run', async () => {
  const { service, fakeYtDlp } = createServiceForTest({ diskVersion: '2026.12.06', jobsRunning: true });
  const result = await service.update();
  assert.equal(result.ok, false);
  assert.match(result.error, /current downloads/);
  assert.equal(fakeYtDlp.updateCount, 0);
});

test('the update button remembers the new version', async () => {
  const { service, settingsRepository } = createServiceForTest({ diskVersion: '2026.12.06', updateTo: '2026.12.10' });
  const result = await service.update();
  assert.equal(result.ok, true);
  assert.equal(settingsRepository.get(LAST_KNOWN_VERSION_SETTING), '2026.12.10');
});
