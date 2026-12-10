// Absolute paths to the bundled executables (yt-dlp, ffmpeg, ffprobe, deno).
//
// - Run from the repository (npm start): desktop/bin, filled by
//   desktop/scripts/fetch-binaries.js.
// - Installed app: <install folder>/resources/bin. The installer copies desktop/bin
//   there (electron-builder "extraResources"). The app is installed per user under
//   %LOCALAPPDATA%\Programs, so the folder is writable and `yt-dlp -U` can update itself.
//
// Always use these absolute paths. Verified: when yt-dlp is given a relative
// "--js-runtimes deno:<path>" it cannot find Deno and silently loses YouTube formats.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

/**
 * True when this file runs from the installed app. electron-builder puts the app's
 * code inside resources/app.asar, so this file's path then contains "app.asar".
 * (Not app.isPackaged: this module is also loaded by plain-Node tests, without Electron.)
 */
function isRunningFromInstalledApp() {
  const pathParts = currentDirectory.split(path.sep);
  const isInsideAsar = pathParts.includes('app.asar');
  if (!isInsideAsar) {
    return false;
  }
  const hasResourcesPath = typeof process.resourcesPath === 'string';
  if (!hasResourcesPath) {
    return false;
  }
  return true;
}

function findBinDirectory() {
  if (isRunningFromInstalledApp()) {
    return path.join(process.resourcesPath, 'bin');
  }
  // src/main -> desktop/bin
  return path.resolve(currentDirectory, '..', '..', 'bin');
}

export const binDirectory = findBinDirectory();

export const binaries = {
  ytDlp: path.join(binDirectory, 'yt-dlp.exe'),
  ffmpeg: path.join(binDirectory, 'ffmpeg.exe'),
  ffprobe: path.join(binDirectory, 'ffprobe.exe'),
  deno: path.join(binDirectory, 'deno.exe'),
};

/** Returns the names of binaries that are missing (empty array = all present). */
export function findMissingBinaries() {
  const missingNames = [];
  for (const [name, binaryPath] of Object.entries(binaries)) {
    if (!existsSync(binaryPath)) {
      missingNames.push(`${name} (${binaryPath})`);
    }
  }
  return missingNames;
}
