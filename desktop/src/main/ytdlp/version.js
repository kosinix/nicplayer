// Reads and updates the bundled yt-dlp. YouTube changes often break yt-dlp,
// so the UI offers an "Update yt-dlp" button that runs `yt-dlp -U`.

import { binaries } from '../binaries.js';
import { runProcess } from '../process-utils.js';

/** Returns { ok: true, version } or { ok: false, error }. */
export async function getYtDlpVersion() {
  let result;
  try {
    result = await runProcess(binaries.ytDlp, ['--version'], { timeoutMs: 30_000 });
  } catch (error) {
    return { ok: false, error: `Could not run yt-dlp: ${error.message}` };
  }
  if (result.exitCode !== 0) {
    return { ok: false, error: `yt-dlp --version failed: ${result.stderr.trim()}` };
  }
  return { ok: true, version: result.stdout.trim() };
}

/**
 * Runs `yt-dlp -U` (self-update of the standalone exe), then reads the new version.
 * Returns { ok: true, version, output } or { ok: false, error }.
 */
export async function updateYtDlp() {
  let updateResult;
  try {
    updateResult = await runProcess(binaries.ytDlp, ['--update'], { timeoutMs: 180_000 });
  } catch (error) {
    return { ok: false, error: `Could not run the yt-dlp update: ${error.message}` };
  }

  const output = `${updateResult.stdout}\n${updateResult.stderr}`.trim();
  if (updateResult.exitCode !== 0) {
    return { ok: false, error: `yt-dlp update failed:\n${output}` };
  }

  const versionResult = await getYtDlpVersion();
  if (!versionResult.ok) {
    return { ok: false, error: `Updated, but could not read the new version: ${versionResult.error}` };
  }
  return { ok: true, version: versionResult.version, output };
}
