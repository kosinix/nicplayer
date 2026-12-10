// Absolute paths to the bundled executables in desktop/bin
// (downloaded by desktop/scripts/fetch-binaries.js).
//
// Always use these absolute paths. Verified: when yt-dlp is given a relative
// "--js-runtimes deno:<path>" it cannot find Deno and silently loses YouTube formats.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

// src/main -> desktop/bin. (Packaged builds will point at process.resourcesPath in Phase 8.)
export const binDirectory = path.resolve(currentDirectory, '..', '..', 'bin');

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
