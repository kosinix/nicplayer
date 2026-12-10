// Arguments every yt-dlp call needs: where ffmpeg and Deno are.
// Both flags verified against the yt-dlp 2026.12.06 README:
//   --ffmpeg-location PATH           path to the binary or its containing directory
//   --js-runtimes RUNTIME[:PATH]     e.g. "deno:C:\...\deno.exe"

import { binaries, binDirectory } from '../binaries.js';

export function buildCommonYtDlpArguments() {
  return [
    '--ffmpeg-location', binDirectory,
    '--js-runtimes', `deno:${binaries.deno}`,
    // Never read the user's global yt-dlp config files; behavior must be predictable.
    '--ignore-config',
    // Plain text output for parsing. (--no-colors is a deprecated alias of this.)
    '--color', 'never',
  ];
}
