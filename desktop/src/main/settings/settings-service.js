// The settings the Settings screen can change. Stored as strings in the
// settings table (key/value). Every function returns { ok: true, ... } or
// { ok: false, error }.

import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_MAX_CONCURRENT_JOBS = 3;
export const MAX_ALLOWED_CONCURRENT_JOBS = 10;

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

  function getSettings() {
    return {
      ok: true,
      settings: {
        libraryDirectory: getLibraryDirectory(),
        maxConcurrentJobs: getMaxConcurrentJobs(),
        maxAllowedConcurrentJobs: MAX_ALLOWED_CONCURRENT_JOBS,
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

  return {
    getLibraryDirectory,
    getMaxConcurrentJobs,
    getSettings,
    setLibraryDirectory,
    setMaxConcurrentJobs,
  };
}
