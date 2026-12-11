// App updates: the status steps (update-status.js), the readable error messages,
// and the updater (app-updater.js) driven by a fake electron-updater and fake timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { openDatabase } from '../src/main/database/open-database.js';
import { createSettingsRepository } from '../src/main/database/repositories.js';
import {
  AUTO_UPDATE_SETTING,
  CHECK_INTERVAL_MS,
  FIRST_CHECK_DELAY_MS,
  createAppUpdater,
} from '../src/main/updates/app-updater.js';
import { createInitialStatus, describeUpdateError, nextUpdateStatus } from '../src/main/updates/update-status.js';

const CHECKED_AT = '2026-12-11T10:00:00.000Z';

// ---------------------------------------------------------------------------
// Status steps
// ---------------------------------------------------------------------------

function initialStatus(autoUpdate) {
  return createInitialStatus({ currentVersion: '0.2.1', autoUpdate, isPackaged: true });
}

test('started from the repository, the status stays unavailable', () => {
  const status = createInitialStatus({ currentVersion: '0.2.1', autoUpdate: true, isPackaged: false });
  assert.equal(status.state, 'unavailable');
  const afterCheck = nextUpdateStatus(status, { type: 'checking' });
  assert.equal(afterCheck.state, 'unavailable');
});

test('automatic mode: available goes straight to downloading, then ready', () => {
  let status = initialStatus(true);
  status = nextUpdateStatus(status, { type: 'checking' });
  assert.equal(status.state, 'checking');
  status = nextUpdateStatus(status, { type: 'available', version: '0.2.2', at: CHECKED_AT });
  assert.equal(status.state, 'downloading');
  assert.equal(status.percent, 0);
  status = nextUpdateStatus(status, { type: 'progress', percent: 41.6 });
  assert.equal(status.percent, 42);
  status = nextUpdateStatus(status, { type: 'downloaded', version: '0.2.2' });
  assert.equal(status.state, 'ready');
  assert.equal(status.newVersion, '0.2.2');
  assert.equal(status.percent, null);
});

test('manual mode: available waits for the Download button', () => {
  let status = initialStatus(false);
  status = nextUpdateStatus(status, { type: 'available', version: '0.2.2', at: CHECKED_AT });
  assert.equal(status.state, 'available');
  assert.equal(status.lastCheckedAt, CHECKED_AT);
  status = nextUpdateStatus(status, { type: 'download-started' });
  assert.equal(status.state, 'downloading');
});

test('no new version: up to date, with the time of the check', () => {
  const status = nextUpdateStatus(initialStatus(true), { type: 'not-available', at: CHECKED_AT });
  assert.equal(status.state, 'up-to-date');
  assert.equal(status.lastCheckedAt, CHECKED_AT);
});

test('an error shows its message, but a downloaded update stays ready', () => {
  const failed = nextUpdateStatus(initialStatus(true), { type: 'error', message: 'Could not reach GitHub.' });
  assert.equal(failed.state, 'error');
  assert.equal(failed.error, 'Could not reach GitHub.');

  const ready = nextUpdateStatus(initialStatus(true), { type: 'downloaded', version: '0.2.2' });
  const stillReady = nextUpdateStatus(ready, { type: 'error', message: 'anything' });
  assert.equal(stillReady.state, 'ready');
});

// ---------------------------------------------------------------------------
// Error messages
// ---------------------------------------------------------------------------

function errorWith(properties) {
  const error = new Error(properties.message ?? 'raw message');
  Object.assign(error, properties);
  return error;
}

test('each kind of update error gets its own message', () => {
  assert.match(describeUpdateError(errorWith({ code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' })), /latest\.yml/);
  assert.match(describeUpdateError(errorWith({ code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' })), /No published release/);
  assert.match(describeUpdateError(errorWith({ code: 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND' })), /newest release/);
  assert.match(describeUpdateError(errorWith({ code: 'ERR_CHECKSUM_MISMATCH' })), /damaged/);
  assert.match(describeUpdateError(errorWith({ message: 'sha512 checksum mismatch, expected x' })), /damaged/);
  assert.match(describeUpdateError(errorWith({ statusCode: 403 })), /limiting/);
  assert.match(describeUpdateError(errorWith({ statusCode: 429 })), /limiting/);
  assert.match(describeUpdateError(errorWith({ statusCode: 502 })), /error 502/);
  assert.match(describeUpdateError(errorWith({ message: 'net::ERR_INTERNET_DISCONNECTED' })), /internet connection/);
  assert.match(describeUpdateError(errorWith({ message: 'getaddrinfo ENOTFOUND github.com' })), /internet connection/);
  assert.equal(describeUpdateError(errorWith({ message: 'Something odd\n at stack' })), 'The update failed: Something odd');
  assert.match(describeUpdateError(null), /unknown reason/);
});

// ---------------------------------------------------------------------------
// The updater with a fake electron-updater
// ---------------------------------------------------------------------------

class FakeAutoUpdater extends EventEmitter {
  constructor() {
    super();
    this.autoDownload = true;
    this.autoInstallOnAppQuit = true;
    this.checkCount = 0;
    this.downloadCount = 0;
    this.installCalls = [];
    // What the next check finds: a version string, or null for "up to date".
    this.nextVersionFound = null;
  }

  async checkForUpdates() {
    this.checkCount += 1;
    this.emit('checking-for-update');
    if (this.nextVersionFound === null) {
      this.emit('update-not-available', { version: '0.2.1' });
      return { isUpdateAvailable: false };
    }
    this.emit('update-available', { version: this.nextVersionFound });
    if (this.autoDownload) {
      this.downloadUpdate();
    }
    return { isUpdateAvailable: true };
  }

  async downloadUpdate() {
    this.downloadCount += 1;
    this.emit('download-progress', { percent: 50 });
    this.emit('update-downloaded', { version: this.nextVersionFound });
  }

  quitAndInstall(isSilent, isForceRunAfter) {
    this.installCalls.push({ isSilent, isForceRunAfter });
  }
}

class FakeTimers {
  constructor() {
    this.timeouts = new Map();
    this.intervals = new Map();
    this.nextHandle = 1;
  }

  setTimeout(callback, delayMs) {
    const handle = this.nextHandle;
    this.nextHandle += 1;
    this.timeouts.set(handle, { callback, delayMs });
    return handle;
  }

  clearTimeout(handle) {
    this.timeouts.delete(handle);
  }

  setInterval(callback, delayMs) {
    const handle = this.nextHandle;
    this.nextHandle += 1;
    this.intervals.set(handle, { callback, delayMs });
    return handle;
  }

  clearInterval(handle) {
    this.intervals.delete(handle);
  }

  runTimeouts() {
    const pending = [...this.timeouts.values()];
    this.timeouts.clear();
    for (const timeout of pending) {
      timeout.callback();
    }
  }
}

function createUpdaterForTest({ isPackaged = true, autoUpdateSetting = null, jobsRunning = false } = {}) {
  const database = openDatabase(':memory:');
  const settingsRepository = createSettingsRepository(database);
  if (autoUpdateSetting !== null) {
    settingsRepository.set(AUTO_UPDATE_SETTING, autoUpdateSetting);
  }
  const autoUpdater = new FakeAutoUpdater();
  const timers = new FakeTimers();
  const sentStatuses = [];
  const updater = createAppUpdater({
    autoUpdater,
    isPackaged,
    currentVersion: '0.2.1',
    settingsRepository,
    hasRunningJobs: () => jobsRunning,
    onStatusChange: (status) => sentStatuses.push(status),
    timers,
    now: () => new Date(CHECKED_AT),
  });
  return { updater, autoUpdater, timers, settingsRepository, sentStatuses };
}

test('automatic updates are on by default: first check after 10 s, then every 6 h', () => {
  const { updater, autoUpdater, timers } = createUpdaterForTest();
  updater.start();
  assert.equal(updater.getStatus().autoUpdate, true);
  assert.equal(autoUpdater.autoDownload, true);
  assert.equal(autoUpdater.autoInstallOnAppQuit, true);

  const timeoutDelays = [...timers.timeouts.values()].map((timeout) => timeout.delayMs);
  const intervalDelays = [...timers.intervals.values()].map((interval) => interval.delayMs);
  assert.deepEqual(timeoutDelays, [FIRST_CHECK_DELAY_MS]);
  assert.deepEqual(intervalDelays, [CHECK_INTERVAL_MS]);
});

test('automatic mode downloads by itself and reports each step', async () => {
  const { updater, autoUpdater, timers, sentStatuses } = createUpdaterForTest();
  autoUpdater.nextVersionFound = '0.2.2';
  updater.start();
  timers.runTimeouts();
  await Promise.resolve();

  assert.equal(autoUpdater.checkCount, 1);
  assert.equal(autoUpdater.downloadCount, 1);
  assert.equal(updater.getStatus().state, 'ready');
  const states = sentStatuses.map((status) => status.state);
  assert.deepEqual(states, ['checking', 'downloading', 'downloading', 'ready']);
});

test('an automatic check is skipped while an update waits for a restart', async () => {
  const { updater, autoUpdater, timers } = createUpdaterForTest();
  autoUpdater.nextVersionFound = '0.2.2';
  updater.start();
  timers.runTimeouts();
  await Promise.resolve();
  assert.equal(updater.getStatus().state, 'ready');

  const repeatCheck = [...timers.intervals.values()][0];
  repeatCheck.callback();
  assert.equal(autoUpdater.checkCount, 1);
});

test('manual mode: no automatic checks, nothing installs on quit, Download by button', async () => {
  const { updater, autoUpdater, timers } = createUpdaterForTest({ autoUpdateSetting: 'false' });
  updater.start();
  assert.equal(timers.timeouts.size, 0);
  assert.equal(timers.intervals.size, 0);
  assert.equal(autoUpdater.autoDownload, false);
  assert.equal(autoUpdater.autoInstallOnAppQuit, false);

  autoUpdater.nextVersionFound = '0.2.2';
  const checkResult = await updater.checkNow();
  assert.equal(checkResult.ok, true);
  assert.equal(checkResult.status.state, 'available');
  assert.equal(autoUpdater.downloadCount, 0);

  const downloadResult = updater.downloadNow();
  assert.equal(downloadResult.ok, true);
  await Promise.resolve();
  assert.equal(autoUpdater.downloadCount, 1);
  assert.equal(updater.getStatus().state, 'ready');
});

test('Download before a check finds anything is refused', () => {
  const { updater } = createUpdaterForTest({ autoUpdateSetting: 'false' });
  const result = updater.downloadNow();
  assert.equal(result.ok, false);
  assert.equal(result.error, 'Check for updates first.');
});

test('switching automatic updates off and on saves the setting and the timers follow', () => {
  const { updater, autoUpdater, timers, settingsRepository } = createUpdaterForTest();
  updater.start();

  const offResult = updater.setAutoUpdate(false);
  assert.equal(offResult.ok, true);
  assert.equal(offResult.status.autoUpdate, false);
  assert.equal(settingsRepository.get(AUTO_UPDATE_SETTING), 'false');
  assert.equal(autoUpdater.autoDownload, false);
  assert.equal(timers.timeouts.size, 0);
  assert.equal(timers.intervals.size, 0);

  const onResult = updater.setAutoUpdate(true);
  assert.equal(onResult.status.autoUpdate, true);
  assert.equal(settingsRepository.get(AUTO_UPDATE_SETTING), 'true');
  assert.equal(autoUpdater.autoDownload, true);
  assert.equal(timers.timeouts.size, 1);
  assert.equal(timers.intervals.size, 1);
});

test('switching automatic updates on downloads a version that was only found', async () => {
  const { updater, autoUpdater } = createUpdaterForTest({ autoUpdateSetting: 'false' });
  updater.start();
  autoUpdater.nextVersionFound = '0.2.2';
  await updater.checkNow();
  updater.setAutoUpdate(true);
  await Promise.resolve();
  assert.equal(autoUpdater.downloadCount, 1);
  assert.equal(updater.getStatus().state, 'ready');
});

test('setAutoUpdate refuses anything but true or false', () => {
  const { updater } = createUpdaterForTest();
  const result = updater.setAutoUpdate('yes');
  assert.equal(result.ok, false);
});

test('Restart to update: refused before a download, refused during downloads, then silent install', async () => {
  const notReady = createUpdaterForTest();
  const earlyResult = notReady.updater.installNow();
  assert.equal(earlyResult.ok, false);
  assert.equal(earlyResult.error, 'No update has been downloaded yet.');

  const busy = createUpdaterForTest({ jobsRunning: true });
  busy.autoUpdater.nextVersionFound = '0.2.2';
  await busy.updater.checkNow();
  const busyResult = busy.updater.installNow();
  assert.equal(busyResult.ok, false);
  assert.match(busyResult.error, /current downloads/);
  assert.equal(busy.autoUpdater.installCalls.length, 0);

  const idle = createUpdaterForTest();
  idle.autoUpdater.nextVersionFound = '0.2.2';
  await idle.updater.checkNow();
  const installResult = idle.updater.installNow();
  assert.equal(installResult.ok, true);
  assert.deepEqual(idle.autoUpdater.installCalls, [{ isSilent: true, isForceRunAfter: true }]);
});

test('a failed check returns a readable message and sets the error status', async () => {
  const { updater, autoUpdater } = createUpdaterForTest();
  autoUpdater.checkForUpdates = async () => {
    const error = new Error('net::ERR_INTERNET_DISCONNECTED');
    autoUpdater.emit('error', error);
    throw error;
  };
  const result = await updater.checkNow();
  assert.equal(result.ok, false);
  assert.equal(result.error, 'Could not reach GitHub. Check the internet connection.');
  assert.equal(updater.getStatus().state, 'error');
});

test('started from the repository: no timers, and the buttons explain why', async () => {
  const { updater, autoUpdater, timers } = createUpdaterForTest({ isPackaged: false });
  updater.start();
  assert.equal(timers.timeouts.size, 0);
  const result = await updater.checkNow();
  assert.equal(result.ok, false);
  assert.match(result.error, /installed app/);
  assert.equal(autoUpdater.checkCount, 0);
  assert.equal(updater.getStatus().state, 'unavailable');
});
