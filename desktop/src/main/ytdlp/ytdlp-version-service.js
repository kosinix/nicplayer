// Keeps yt-dlp from going backwards after an app update.
//
// "Update yt-dlp" replaces resources\bin\yt-dlp.exe in the installed app. An app
// update reinstalls the app and puts back the yt-dlp.exe that was bundled when that
// installer was built, which can be OLDER than the one the user had updated to.
//
// So this service remembers the newest yt-dlp version it has ever seen (setting
// "ytdlp_last_known_version"). At startup, restoreIfDowngraded() compares the
// yt-dlp.exe on disk with that version and runs `yt-dlp --update` when it is older.
//
// Every function returns { ok: true, ... } or { ok: false, error }.

export const LAST_KNOWN_VERSION_SETTING = 'ytdlp_last_known_version';

/**
 * Splits a yt-dlp version ("2026.12.06" or "2026.12.06.1") into numbers.
 * Returns null when the text is not made of dot-separated numbers.
 */
function parseVersionParts(versionText) {
  if (typeof versionText !== 'string') {
    return null;
  }
  const trimmedText = versionText.trim();
  if (trimmedText === '') {
    return null;
  }
  const textParts = trimmedText.split('.');
  const numberParts = [];
  for (const textPart of textParts) {
    const isWholeNumber = /^\d+$/.test(textPart);
    if (!isWholeNumber) {
      return null;
    }
    numberParts.push(Number(textPart));
  }
  return numberParts;
}

/**
 * Compares two yt-dlp versions. Returns a negative number when a is older than b,
 * 0 when they are the same, a positive number when a is newer.
 * Returns null when either version cannot be read.
 * A missing part counts as 0, so 2026.12.06 is older than 2026.12.06.1.
 */
export function compareYtDlpVersions(versionA, versionB) {
  const partsA = parseVersionParts(versionA);
  const partsB = parseVersionParts(versionB);
  if (partsA === null) {
    return null;
  }
  if (partsB === null) {
    return null;
  }
  const longestLength = Math.max(partsA.length, partsB.length);
  for (let index = 0; index < longestLength; index += 1) {
    const partA = partsA[index] ?? 0;
    const partB = partsB[index] ?? 0;
    if (partA !== partB) {
      return partA - partB;
    }
  }
  return 0;
}

/**
 * @param {object} dependencies
 * @param {object} dependencies.settingsRepository
 * @param {() => Promise<object>} dependencies.readVersion  getYtDlpVersion from version.js
 * @param {() => Promise<object>} dependencies.runUpdate    updateYtDlp from version.js
 * @param {() => boolean} dependencies.hasRunningJobs
 */
export function createYtDlpVersionService({ settingsRepository, readVersion, runUpdate, hasRunningJobs }) {
  // True while `yt-dlp --update` runs, from the button or from the startup check.
  let isUpdating = false;

  function getLastKnownVersion() {
    return settingsRepository.get(LAST_KNOWN_VERSION_SETTING, '');
  }

  /** Stores the version only if it is newer than the one remembered. */
  function rememberVersion(version) {
    const lastKnownVersion = getLastKnownVersion();
    if (lastKnownVersion === '') {
      settingsRepository.set(LAST_KNOWN_VERSION_SETTING, version);
      return;
    }
    const comparison = compareYtDlpVersions(version, lastKnownVersion);
    if (comparison === null) {
      // An unreadable stored value is replaced; an unreadable new one is ignored.
      const storedIsReadable = parseVersionParts(lastKnownVersion) !== null;
      if (!storedIsReadable) {
        settingsRepository.set(LAST_KNOWN_VERSION_SETTING, version);
      }
      return;
    }
    if (comparison > 0) {
      settingsRepository.set(LAST_KNOWN_VERSION_SETTING, version);
    }
  }

  async function getVersion() {
    const result = await readVersion();
    if (result.ok) {
      rememberVersion(result.version);
    }
    return result;
  }

  async function runUpdateOnce() {
    isUpdating = true;
    try {
      const result = await runUpdate();
      if (result.ok) {
        rememberVersion(result.version);
      }
      return result;
    } finally {
      isUpdating = false;
    }
  }

  /** The "Check for update" button. */
  async function update() {
    if (isUpdating) {
      return { ok: false, error: 'yt-dlp is already being updated. Wait a moment.' };
    }
    // Windows cannot replace yt-dlp.exe while a download is using it.
    if (hasRunningJobs()) {
      return { ok: false, error: 'Wait for the current downloads to finish before updating yt-dlp.' };
    }
    return runUpdateOnce();
  }

  /**
   * Called once at startup, before downloads start. Returns
   * { ok: true, restored: false, version } when nothing was needed,
   * { ok: true, restored: true, version, previousVersion } after an update, or
   * { ok: false, error }.
   */
  async function restoreIfDowngraded() {
    const lastKnownVersion = getLastKnownVersion();
    const currentResult = await readVersion();
    if (!currentResult.ok) {
      return { ok: false, error: currentResult.error };
    }
    const currentVersion = currentResult.version;

    if (lastKnownVersion === '') {
      rememberVersion(currentVersion);
      return { ok: true, restored: false, version: currentVersion };
    }

    const comparison = compareYtDlpVersions(currentVersion, lastKnownVersion);
    if (comparison === null) {
      rememberVersion(currentVersion);
      return { ok: true, restored: false, version: currentVersion };
    }
    if (comparison >= 0) {
      rememberVersion(currentVersion);
      return { ok: true, restored: false, version: currentVersion };
    }

    // The app update brought back an older yt-dlp: update it again.
    if (isUpdating) {
      return { ok: false, error: 'yt-dlp is already being updated.' };
    }
    const updateResult = await runUpdateOnce();
    if (!updateResult.ok) {
      return { ok: false, error: updateResult.error };
    }
    return { ok: true, restored: true, version: updateResult.version, previousVersion: currentVersion };
  }

  return { getVersion, update, restoreIfDowngraded };
}
