// Step 2 of the download flow: one yt-dlp process downloads the audio, saves it as
// M4A (no re-encode when YouTube offers AAC, which is usual) or converts it to MP3,
// embeds metadata and square album art, and writes the square art as a JPG.
//
// Every flag below was checked against the yt-dlp 2026.12.06 README and tested with
// a real download (see docs/completed.MD). Notes on the non-obvious ones:
//   --print implies --quiet, so --progress is needed to keep progress lines.
//   --progress-delta 0.5 limits progress lines to two per second.
//   The --ppa crop runs inside ThumbnailsConvertor, which happens BEFORE
//   EmbedThumbnail, so both the embedded art and the .jpg are square (verified 360x360).

import { spawn } from 'node:child_process';
import path from 'node:path';
import { AUDIO_FORMATS } from '../audio-formats.js';
import { binaries } from '../binaries.js';
import { explainYtDlpFailure, killProcessTree, summarizeYtDlpErrors } from '../process-utils.js';
import { buildCommonYtDlpArguments } from './common-arguments.js';
import {
  DOWNLOAD_PROGRESS_TEMPLATE,
  FILE_PATH_PRINT_TEMPLATE,
  METADATA_PRINT_TEMPLATE,
  POSTPROCESS_PROGRESS_TEMPLATE,
  createLineSplitter,
  parseYtDlpLine,
} from './output-lines.js';

// Crops the thumbnail to a centered square: width = height = the shorter side.
const SQUARE_CROP_POSTPROCESSOR_ARGUMENT =
  `ThumbnailsConvertor+FFmpeg_o:-c:v mjpeg -vf crop="'min(iw,ih)':'min(iw,ih)'"`;

// Post-processors that mean "we are converting now, not downloading".
const CONVERTING_POSTPROCESSORS = new Set(['ExtractAudio', 'Metadata', 'EmbedThumbnail', 'MoveFiles']);

export class DownloadCancelledError extends Error {
  constructor() {
    super('The download was cancelled.');
    this.name = 'DownloadCancelledError';
  }
}

/**
 * The album-art flags, from the three checkboxes on the Download screen.
 * artOptions = { embedArt, cropArtToSquare, saveArtAsJpg } (all booleans).
 */
export function buildAlbumArtArguments(artOptions) {
  const needsThumbnail = artOptions.embedArt || artOptions.saveArtAsJpg;
  if (!needsThumbnail) {
    return [];
  }

  const artArguments = [];
  if (artOptions.embedArt) {
    artArguments.push('--embed-thumbnail');
  }
  // We always write the JPG into the work folder (that is what --embed-thumbnail
  // reads too). Whether it is kept in the library is decided by the queue.
  artArguments.push('--write-thumbnail', '--convert-thumbnails', 'jpg');
  if (artOptions.cropArtToSquare) {
    artArguments.push('--postprocessor-args', SQUARE_CROP_POSTPROCESSOR_ARGUMENT);
  }
  return artArguments;
}

function buildDownloadArguments(videoUrl, workDirectory, artOptions, audioFormat) {
  const outputTemplate = path.join(workDirectory, '%(id)s.%(ext)s');
  const format = AUDIO_FORMATS[audioFormat];
  return [
    ...buildCommonYtDlpArguments(),
    '--no-playlist',
    '--format', format.ytDlpFormat,
    '--extract-audio',
    '--audio-format', format.key,
    '--audio-quality', '0',
    '--embed-metadata',
    ...buildAlbumArtArguments(artOptions),
    '--newline',
    '--progress',
    '--progress-delta', '0.5',
    '--progress-template', DOWNLOAD_PROGRESS_TEMPLATE,
    '--progress-template', POSTPROCESS_PROGRESS_TEMPLATE,
    '--print', METADATA_PRINT_TEMPLATE,
    '--print', FILE_PATH_PRINT_TEMPLATE,
    '--output', outputTemplate,
    videoUrl,
  ];
}

/**
 * Starts a download. audioFormat is a key of AUDIO_FORMATS ('m4a' or 'mp3').
 * Returns { completion, cancel }.
 *   completion: Promise resolving to { filePath, metadata, warnings }
 *               or rejecting with DownloadCancelledError / Error.
 *   cancel():   stops yt-dlp and everything it started.
 * onProgress receives { stage: 'downloading' | 'converting', percent, speed, eta }.
 */
export function startAudioDownload({ videoUrl, workDirectory, artOptions, audioFormat, onProgress }) {
  const downloadArguments = buildDownloadArguments(videoUrl, workDirectory, artOptions, audioFormat);
  const child = spawn(binaries.ytDlp, downloadArguments, {
    windowsHide: true,
  });

  let finalFilePath = null;
  let metadata = null;
  let wasCancelled = false;
  const stderrTextLines = [];

  function handleLine(line) {
    const parsed = parseYtDlpLine(line);

    if (parsed.type === 'download') {
      onProgress({ stage: 'downloading', percent: parsed.percent, speed: parsed.speed, eta: parsed.eta });
      return;
    }
    if (parsed.type === 'postprocess') {
      const isConvertingStep = CONVERTING_POSTPROCESSORS.has(parsed.postprocessor);
      if (isConvertingStep) {
        onProgress({ stage: 'converting', percent: 100, speed: null, eta: null });
      }
      return;
    }
    if (parsed.type === 'metadata') {
      metadata = parsed.metadata;
      return;
    }
    if (parsed.type === 'file') {
      finalFilePath = parsed.filePath;
      return;
    }
    // Plain text: on stderr these are warnings or errors and go into the job's log.
    stderrTextLines.push(parsed.text);
  }

  const stdoutSplitter = createLineSplitter(handleLine);
  const stderrSplitter = createLineSplitter(handleLine);
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (text) => stdoutSplitter.push(text));
  child.stderr.on('data', (text) => stderrSplitter.push(text));

  const completion = new Promise((resolve, reject) => {
    child.on('error', (error) => {
      reject(new Error(`Could not start yt-dlp: ${error.message}`));
    });

    child.on('close', (exitCode) => {
      stdoutSplitter.flush();
      stderrSplitter.flush();

      if (wasCancelled) {
        reject(new DownloadCancelledError());
        return;
      }
      if (exitCode !== 0) {
        const stderrText = stderrTextLines.join('\n');
        const friendlyMessage = explainYtDlpFailure(stderrText);
        if (friendlyMessage !== null) {
          reject(new Error(friendlyMessage));
          return;
        }
        const reason = summarizeYtDlpErrors(stderrText);
        reject(new Error(`yt-dlp failed (exit code ${exitCode}):\n${reason}`));
        return;
      }
      if (finalFilePath === null) {
        reject(new Error('yt-dlp finished but did not report the audio file path.'));
        return;
      }
      resolve({ filePath: finalFilePath, metadata, warnings: stderrTextLines });
    });
  });

  async function cancel() {
    wasCancelled = true;
    await killProcessTree(child.pid);
  }

  return { completion, cancel };
}
