// The settings the Settings screen can change. Stored as strings in the
// settings table (key/value). Every function returns { ok: true, ... } or
// { ok: false, error }.

import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { AUDIO_FORMATS, DEFAULT_AUDIO_FORMAT, isAudioFormatKey } from '../audio-formats.js';

export const DEFAULT_MAX_CONCURRENT_JOBS = 3;
export const MAX_ALLOWED_CONCURRENT_JOBS = 10;

// Playsesh (phone): when on, a song skipped 3-30 seconds in is taken out of the
// current Playsesh (pwa/js/playsesh-records.js isRemovingSkip). Default on.
// The phone receives the value in the manifest, so a change applies after its next sync.
const PLAYSESH_SKIP_REMOVES_SETTING = 'playsesh_skip_removes';

// 'm4a' (default) or 'mp3': the format new downloads are saved in.
const DOWNLOAD_FORMAT_SETTING = 'download_format';

/**
 * @param {object} dependencies
 * @param {object} dependencies.settingsRepository
 * @param {string} dependencies.defaultLibraryDirectory
 * @param {() => boolean} dependencies.hasRunningJobs
 */
export function createSettingsService({ settingsRepository, defaultLibraryDirectory, hasRunningJobs }) {
  function getLibraryDirectory() {
    return settingsRepository.get('library_directory', defaultLibraryDirectory);
  }

  function getMaxConcurrentJobs() {
    const storedValue = Number(settingsRepository.get('max_concurrent_jobs', DEFAULT_MAX_CONCURRENT_JOBS));
    const isValid = Number.isInteger(storedValue) && storedValue >= 1 && storedValue <= MAX_ALLOWED_CONCURRENT_JOBS;
    if (isValid) {
      return storedValue;
    }
    return DEFAULT_MAX_CONCURRENT_JOBS;
  }

  function getPlayseshSkipRemoves() {
    const storedValue = settingsRepository.get(PLAYSESH_SKIP_REMOVES_SETTING, 'true');
    const isOff = storedValue === 'false';
    return !isOff;
  }

  function getDownloadFormat() {
    const storedValue = settingsRepository.get(DOWNLOAD_FORMAT_SETTING, DEFAULT_AUDIO_FORMAT);
    if (isAudioFormatKey(storedValue)) {
      return storedValue;
    }
    return DEFAULT_AUDIO_FORMAT;
  }

  function getSettings() {
    return {
      ok: true,
      settings: {
        libraryDirectory: getLibraryDirectory(),
        maxConcurrentJobs: getMaxConcurrentJobs(),
        maxAllowedConcurrentJobs: MAX_ALLOWED_CONCURRENT_JOBS,
        playseshSkipRemoves: getPlayseshSkipRemoves(),
        downloadFormat: getDownloadFormat(),
      },
    };
  }

  /**
   * New downloads go to the new folder. Tracks already in the library keep their
   * stored paths and keep playing; nothing is moved.
   */
  function setLibraryDirectory(directoryPath) {
    if (typeof directoryPath !== 'string' || directoryPath.trim() === '') {
      return { ok: false, error: 'No folder was chosen.' };
    }
    if (!path.isAbsolute(directoryPath)) {
      return { ok: false, error: 'The library folder must be a full path (for example C:\\Users\\you\\Music).' };
    }
    if (!existsSync(directoryPath)) {
      return { ok: false, error: `This folder does not exist: ${directoryPath}` };
    }
    if (!statSync(directoryPath).isDirectory()) {
      return { ok: false, error: `This is a file, not a folder: ${directoryPath}` };
    }
    // Running jobs build their work-folder path from the library folder; changing
    // it halfway would leave their partial files behind in the old folder.
    if (hasRunningJobs()) {
      return { ok: false, error: 'Wait for the current downloads to finish before changing the library folder.' };
    }
    settingsRepository.set('library_directory', directoryPath);
    return getSettings();
  }

  function setMaxConcurrentJobs(value) {
    const number = Number(value);
    if (!Number.isInteger(number)) {
      return { ok: false, error: 'The number of downloads at once must be a whole number.' };
    }
    if (number < 1) {
      return { ok: false, error: 'At least 1 download must be allowed at a time.' };
    }
    if (number > MAX_ALLOWED_CONCURRENT_JOBS) {
      return { ok: false, error: `At most ${MAX_ALLOWED_CONCURRENT_JOBS} downloads can run at once.` };
    }
    settingsRepository.set('max_concurrent_jobs', number);
    return getSettings();
  }

  function setPlayseshSkipRemoves(enabled) {
    if (typeof enabled !== 'boolean') {
      return { ok: false, error: 'The Playsesh skip switch must be on or off.' };
    }
    let storedValue = 'false';
    if (enabled) {
      storedValue = 'true';
    }
    settingsRepository.set(PLAYSESH_SKIP_REMOVES_SETTING, storedValue);
    return getSettings();
  }

  /** Downloads already in the queue keep the format they were added with. */
  function setDownloadFormat(value) {
    if (typeof value !== 'string') {
      return { ok: false, error: 'The download format must be text.' };
    }
    if (!isAudioFormatKey(value)) {
      const allowedFormats = Object.keys(AUDIO_FORMATS).join(', ');
      return { ok: false, error: `Unknown download format "${value}" (allowed: ${allowedFormats}).` };
    }
    settingsRepository.set(DOWNLOAD_FORMAT_SETTING, value);
    return getSettings();
  }

  /** The settings the phone receives in the manifest (section "phoneSettings"). */
  function getPhoneSettings() {
    return { playseshSkipRemoves: getPlayseshSkipRemoves() };
  }

  return {
    getDownloadFormat,
    getLibraryDirectory,
    getMaxConcurrentJobs,
    getPlayseshSkipRemoves,
    getPhoneSettings,
    getSettings,
    setDownloadFormat,
    setLibraryDirectory,
    setMaxConcurrentJobs,
    setPlayseshSkipRemoves,
  };
}
