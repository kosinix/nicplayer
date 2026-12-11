// The app update status shown in Settings and in the sidebar, as plain data.
// No Electron import here, so tests/app-update.test.js can check every step.
//
// status = {
//   state:          'unavailable' | 'idle' | 'checking' | 'up-to-date' | 'available'
//                   | 'downloading' | 'ready' | 'error'
//   currentVersion: the running app's version, e.g. '0.2.1'
//   newVersion:     the version found on GitHub, or null
//   percent:        download progress 0-100 while downloading, else null
//   error:          a readable message when state is 'error', else null
//   lastCheckedAt:  ISO time of the last finished check, or null
//   autoUpdate:     true = check and download by itself; false = only by button
// }
//
// 'unavailable' means the app runs from the repository (npm start): updates
// only work in the installed app.

export function createInitialStatus({ currentVersion, autoUpdate, isPackaged }) {
  let state = 'idle';
  if (!isPackaged) {
    state = 'unavailable';
  }
  return {
    state,
    currentVersion,
    newVersion: null,
    percent: null,
    error: null,
    lastCheckedAt: null,
    autoUpdate,
  };
}

/**
 * Returns the status after one event. The old status is not changed.
 * Events: { type: 'checking' } | { type: 'not-available', at }
 *       | { type: 'available', version, at } | { type: 'download-started' }
 *       | { type: 'progress', percent } | { type: 'downloaded', version }
 *       | { type: 'error', message } | { type: 'auto-update-changed', autoUpdate }
 */
export function nextUpdateStatus(status, event) {
  const nextStatus = { ...status };

  if (event.type === 'auto-update-changed') {
    nextStatus.autoUpdate = event.autoUpdate;
    return nextStatus;
  }

  // In the repository nothing else can happen.
  if (status.state === 'unavailable') {
    return nextStatus;
  }

  if (event.type === 'checking') {
    nextStatus.state = 'checking';
    nextStatus.error = null;
    return nextStatus;
  }

  if (event.type === 'not-available') {
    nextStatus.state = 'up-to-date';
    nextStatus.newVersion = null;
    nextStatus.percent = null;
    nextStatus.lastCheckedAt = event.at;
    return nextStatus;
  }

  if (event.type === 'available') {
    nextStatus.newVersion = event.version;
    nextStatus.lastCheckedAt = event.at;
    // With automatic updates the download starts at once (autoDownload).
    if (status.autoUpdate) {
      nextStatus.state = 'downloading';
      nextStatus.percent = 0;
    } else {
      nextStatus.state = 'available';
      nextStatus.percent = null;
    }
    return nextStatus;
  }

  if (event.type === 'download-started') {
    nextStatus.state = 'downloading';
    nextStatus.percent = 0;
    nextStatus.error = null;
    return nextStatus;
  }

  if (event.type === 'progress') {
    nextStatus.state = 'downloading';
    nextStatus.percent = Math.round(event.percent);
    return nextStatus;
  }

  if (event.type === 'downloaded') {
    nextStatus.state = 'ready';
    nextStatus.newVersion = event.version;
    nextStatus.percent = null;
    return nextStatus;
  }

  if (event.type === 'error') {
    // A downloaded update stays ready even if a later step fails.
    if (status.state === 'ready') {
      return nextStatus;
    }
    nextStatus.state = 'error';
    nextStatus.percent = null;
    nextStatus.error = event.message;
    return nextStatus;
  }

  return nextStatus;
}

/** True while a check or download is going on, or an update waits for a restart. */
export function isBusyOrReady(status) {
  const busyStates = ['checking', 'downloading', 'ready'];
  return busyStates.includes(status.state);
}

const NETWORK_ERROR_MARKERS = [
  'ERR_INTERNET_DISCONNECTED',
  'ERR_NAME_NOT_RESOLVED',
  'ERR_NETWORK_CHANGED',
  'ERR_CONNECTION_',
  'ERR_TIMED_OUT',
  'ENOTFOUND',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
];

function getFirstLine(text) {
  const lines = text.split('\n');
  return lines[0].trim();
}

/** Turns an electron-updater error into one plain sentence for the UI. */
export function describeUpdateError(error) {
  if (error === null || error === undefined) {
    return 'The update failed for an unknown reason.';
  }
  const code = error.code ?? '';
  const message = String(error.message ?? error);

  if (code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS') {
    return 'No published release was found on GitHub yet.';
  }
  if (code === 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND') {
    return 'Could not find the newest release on GitHub.';
  }
  if (code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND') {
    return 'The newest release has no update file (latest.yml). Download the installer from the website instead.';
  }
  if (code === 'ERR_CHECKSUM_MISMATCH') {
    return 'The downloaded update was damaged. It will be downloaded again at the next check.';
  }
  const mentionsChecksum = message.includes('checksum mismatch');
  if (mentionsChecksum) {
    return 'The downloaded update was damaged. It will be downloaded again at the next check.';
  }

  const statusCode = error.statusCode;
  if (statusCode === 403) {
    return 'GitHub is limiting update checks right now. Try again in an hour.';
  }
  if (statusCode === 429) {
    return 'GitHub is limiting update checks right now. Try again in an hour.';
  }
  if (typeof statusCode === 'number' && statusCode >= 500) {
    return `GitHub had a problem (error ${statusCode}). Try again later.`;
  }

  for (const marker of NETWORK_ERROR_MARKERS) {
    if (message.includes(marker)) {
      return 'Could not reach GitHub. Check the internet connection.';
    }
  }

  return `The update failed: ${getFirstLine(message)}`;
}
