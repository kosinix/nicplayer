// App updates from GitHub Releases, with electron-updater.
//
// How a new version reaches the user:
//   1. "npm run release" + the release workflow put the installer and latest.yml
//      into a DRAFT release. electron-updater ignores drafts.
//   2. The owner checks the installer and clicks Publish.
//   3. The app reads latest.yml from the newest published release. When its
//      version is newer, it downloads the installer (checked against the SHA-512
//      in latest.yml) and shows "Restart to update" in the sidebar.
//   4. "Restart to update" (or simply quitting the app) runs the installer
//      silently; it replaces the app and starts it again.
//
// Two modes, setting "auto_update_app" (default on):
//   - automatic: checks 10 seconds after start and every 6 hours, downloads by
//     itself, and installs when the app quits.
//   - manual: nothing happens until the user clicks "Check for updates", then
//     "Download", then "Restart to update".
//
// Updates only work in the installed app; started with "npm start" the status is
// 'unavailable'. electron-updater, timers and settings are passed in so
// tests/app-update.test.js can drive this with fakes.

import {
  createInitialStatus,
  describeUpdateError,
  isBusyOrReady,
  nextUpdateStatus,
} from './update-status.js';

export const AUTO_UPDATE_SETTING = 'auto_update_app';
export const FIRST_CHECK_DELAY_MS = 10 * 1000;
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

const NOT_INSTALLED_MESSAGE = 'Updates work only in the installed app, not when started with "npm start".';

const defaultTimers = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle),
  setInterval: (callback, delayMs) => setInterval(callback, delayMs),
  clearInterval: (handle) => clearInterval(handle),
};

/**
 * @param {object} dependencies
 * @param {object} dependencies.autoUpdater       electron-updater's autoUpdater
 * @param {boolean} dependencies.isPackaged       app.isPackaged
 * @param {string} dependencies.currentVersion    app.getVersion()
 * @param {object} dependencies.settingsRepository
 * @param {() => boolean} dependencies.hasRunningJobs
 * @param {(status: object) => void} dependencies.onStatusChange
 * @param {object} [dependencies.timers]
 * @param {() => Date} [dependencies.now]
 */
export function createAppUpdater({
  autoUpdater,
  isPackaged,
  currentVersion,
  settingsRepository,
  hasRunningJobs,
  onStatusChange,
  timers = defaultTimers,
  now = () => new Date(),
}) {
  let status = createInitialStatus({ currentVersion, autoUpdate: readAutoUpdateSetting(), isPackaged });
  let firstCheckTimer = null;
  let repeatCheckTimer = null;

  function readAutoUpdateSetting() {
    const storedValue = settingsRepository.get(AUTO_UPDATE_SETTING, 'true');
    const isOff = storedValue === 'false';
    return !isOff;
  }

  function applyEvent(event) {
    status = nextUpdateStatus(status, event);
    onStatusChange(getStatus());
  }

  function getStatus() {
    return { ...status };
  }

  // electron-updater reads these flags each time it needs them, so changing the
  // setting takes effect at once.
  function applyModeToUpdater(autoUpdate) {
    autoUpdater.autoDownload = autoUpdate;
    autoUpdater.autoInstallOnAppQuit = autoUpdate;
  }

  // --- electron-updater events -> status ------------------------------------

  autoUpdater.on('checking-for-update', () => {
    applyEvent({ type: 'checking' });
  });
  autoUpdater.on('update-not-available', () => {
    applyEvent({ type: 'not-available', at: now().toISOString() });
  });
  autoUpdater.on('update-available', (updateInfo) => {
    applyEvent({ type: 'available', version: updateInfo.version, at: now().toISOString() });
  });
  autoUpdater.on('download-progress', (progress) => {
    applyEvent({ type: 'progress', percent: progress.percent });
  });
  autoUpdater.on('update-downloaded', (updateInfo) => {
    applyEvent({ type: 'downloaded', version: updateInfo.version });
  });
  autoUpdater.on('error', (error) => {
    // electron-updater's own logger already printed the full error and stack.
    const readableMessage = describeUpdateError(error);
    console.error(`[updates] ${error?.code ?? 'no code'}: ${readableMessage}`);
    applyEvent({ type: 'error', message: readableMessage });
  });

  // --- Automatic checks -------------------------------------------------------

  function stopAutomaticChecks() {
    if (firstCheckTimer !== null) {
      timers.clearTimeout(firstCheckTimer);
      firstCheckTimer = null;
    }
    if (repeatCheckTimer !== null) {
      timers.clearInterval(repeatCheckTimer);
      repeatCheckTimer = null;
    }
  }

  function startAutomaticChecks(firstDelayMs) {
    stopAutomaticChecks();
    firstCheckTimer = timers.setTimeout(() => {
      firstCheckTimer = null;
      runAutomaticCheck();
    }, firstDelayMs);
    repeatCheckTimer = timers.setInterval(runAutomaticCheck, CHECK_INTERVAL_MS);
  }

  function runAutomaticCheck() {
    // Nothing to do while a check or download runs, or an update waits for a restart.
    if (isBusyOrReady(status)) {
      return;
    }
    // Errors also arrive as the 'error' event, which updates the status.
    autoUpdater.checkForUpdates().catch(() => {});
  }

  // --- Public API -------------------------------------------------------------

  /** Call once after the window is open. */
  function start() {
    if (!isPackaged) {
      return;
    }
    applyModeToUpdater(status.autoUpdate);
    if (status.autoUpdate) {
      startAutomaticChecks(FIRST_CHECK_DELAY_MS);
    }
  }

  /** "Check for updates". Resolves when the check (not the download) is done. */
  async function checkNow() {
    if (!isPackaged) {
      return { ok: false, error: NOT_INSTALLED_MESSAGE };
    }
    if (isBusyOrReady(status)) {
      return { ok: true, status: getStatus() };
    }
    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      return { ok: false, error: describeUpdateError(error) };
    }
    return { ok: true, status: getStatus() };
  }

  /** "Download" in manual mode, after a check found a new version. */
  function downloadNow() {
    if (!isPackaged) {
      return { ok: false, error: NOT_INSTALLED_MESSAGE };
    }
    if (status.state === 'downloading') {
      return { ok: true, status: getStatus() };
    }
    if (status.state === 'ready') {
      return { ok: true, status: getStatus() };
    }
    if (status.state !== 'available') {
      return { ok: false, error: 'Check for updates first.' };
    }
    applyEvent({ type: 'download-started' });
    // Errors also arrive as the 'error' event, which updates the status.
    autoUpdater.downloadUpdate().catch(() => {});
    return { ok: true, status: getStatus() };
  }

  /** "Restart to update". */
  function installNow() {
    if (!isPackaged) {
      return { ok: false, error: NOT_INSTALLED_MESSAGE };
    }
    if (status.state !== 'ready') {
      return { ok: false, error: 'No update has been downloaded yet.' };
    }
    if (hasRunningJobs()) {
      return { ok: false, error: 'Wait for the current downloads to finish, then restart to update.' };
    }
    // isSilent = true: the per-user installer runs without any window.
    // isForceRunAfter = true: nicplayer starts again when it is done.
    autoUpdater.quitAndInstall(true, true);
    return { ok: true, status: getStatus() };
  }

  /** The "Update automatically" switch in Settings. */
  function setAutoUpdate(autoUpdate) {
    if (typeof autoUpdate !== 'boolean') {
      return { ok: false, error: 'The automatic updates switch must be on or off.' };
    }
    settingsRepository.set(AUTO_UPDATE_SETTING, autoUpdate ? 'true' : 'false');
    applyEvent({ type: 'auto-update-changed', autoUpdate });

    if (!isPackaged) {
      return { ok: true, status: getStatus() };
    }
    applyModeToUpdater(autoUpdate);
    if (!autoUpdate) {
      stopAutomaticChecks();
      return { ok: true, status: getStatus() };
    }
    // Switched on: check soon, and fetch an update that was found but not downloaded.
    if (status.state === 'available') {
      downloadNow();
    }
    startAutomaticChecks(FIRST_CHECK_DELAY_MS);
    return { ok: true, status: getStatus() };
  }

  return { start, getStatus, checkNow, downloadNow, installNow, setAutoUpdate };
}
