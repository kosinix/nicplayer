// Helpers for running the bundled command-line programs.
// Arguments are always passed as an array (no shell), so titles, paths and URLs
// never need shell quoting.

import { spawn } from 'node:child_process';

/**
 * Runs a program and collects its output.
 * Resolves with { exitCode, stdout, stderr } even when the exit code is not 0;
 * rejects only when the program cannot be started at all or times out.
 */
export function runProcess(programPath, programArguments, { timeoutMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(programPath, programArguments, { windowsHide: true });
    let standardOutput = '';
    let standardError = '';
    let timedOut = false;

    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      killProcessTree(child.pid);
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (text) => {
      standardOutput += text;
    });
    child.stderr.on('data', (text) => {
      standardError += text;
    });

    child.on('error', (error) => {
      clearTimeout(timeoutHandle);
      reject(new Error(`Could not start ${programPath}: ${error.message}`));
    });

    child.on('close', (exitCode) => {
      clearTimeout(timeoutHandle);
      if (timedOut) {
        reject(new Error(`${programPath} did not finish within ${Math.round(timeoutMs / 1000)} seconds.`));
        return;
      }
      resolve({ exitCode, stdout: standardOutput, stderr: standardError });
    });
  });
}

/**
 * Stops a process AND the processes it started.
 * yt-dlp.exe starts ffmpeg.exe (and is itself a launcher for a second process), so
 * killing only the top process would leave the others running and holding files open.
 * taskkill /T kills the whole tree; /F forces it.
 */
export function killProcessTree(processId) {
  if (processId === undefined) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const killer = spawn('taskkill', ['/PID', String(processId), '/T', '/F'], { windowsHide: true });
    // taskkill fails harmlessly if the process already exited; we resolve either way.
    killer.on('close', () => resolve());
    killer.on('error', () => resolve());
  });
}

/**
 * Returns a plain-language message for yt-dlp failures we recognize, or null.
 * Callers show this instead of yt-dlp's raw output when it is not null.
 *
 * Recognized so far:
 *   YouTube rate-limiting this internet connection. Seen with yt-dlp 2026.12.06:
 *     WARNING: [youtube] <id>: Unable to download webpage: HTTP Error 429: Too Many Requests
 *     ERROR: [youtube] <id>: Sign in to confirm you're not a bot. Use --cookies-from-browser ...
 *   It hits every video, not just one, and usually clears up by itself.
 */
export function explainYtDlpFailure(stderrText) {
  const asksToConfirmNotABot = stderrText.includes('confirm you') && stderrText.includes('not a bot');
  if (asksToConfirmNotABot) {
    return YOUTUBE_IS_BLOCKING_MESSAGE;
  }

  const hasTooManyRequests = stderrText.includes('HTTP Error 429');
  if (hasTooManyRequests) {
    return YOUTUBE_IS_BLOCKING_MESSAGE;
  }

  return null;
}

const YOUTUBE_IS_BLOCKING_MESSAGE =
  'YouTube is temporarily blocking downloads from your internet connection because it received too many ' +
  'requests from it. This is not a problem with this video or with nicplayer, and it usually clears up ' +
  'by itself within a few hours. Please try again later, or try a different network (for example, your ' +
  "phone's hotspot).";

/**
 * Picks the most useful lines from yt-dlp's stderr for an error message:
 * the "ERROR:" lines if there are any, otherwise the last few lines.
 */
export function summarizeYtDlpErrors(stderrText) {
  const lines = stderrText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

  const errorLines = lines.filter((line) => line.startsWith('ERROR:'));
  if (errorLines.length > 0) {
    return errorLines.join('\n');
  }
  const lastLines = lines.slice(-5);
  return lastLines.join('\n');
}
