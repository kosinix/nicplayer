// Parses the lines yt-dlp prints while downloading.
//
// We pass yt-dlp templates that start each machine-readable line with a "NIC-" marker
// (see download-audio.js), so these lines are easy to tell apart from normal messages:
//   NIC-DL|  42.0%|   3.10MiB/s|00:05          download progress        (stdout)
//   NIC-PP|ExtractAudio|started                  post-processor progress  (stderr!)
//   NIC-META|{"id": "...", "duration": 19, ...}  video metadata as JSON   (stdout)
//   NIC-FILE|C:\...\<id>.mp3                      final file path          (stdout)
//
// Verified with yt-dlp 2026.12.06: post-processor progress is written to STDERR, so both
// streams must be parsed. Lines without a marker on stderr are real warnings/errors.

export const DOWNLOAD_PROGRESS_TEMPLATE =
  'download:NIC-DL|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s';
export const POSTPROCESS_PROGRESS_TEMPLATE =
  'postprocess:NIC-PP|%(progress.postprocessor)s|%(progress.status)s';
export const METADATA_PRINT_TEMPLATE =
  'after_move:NIC-META|%(.{id,title,uploader,duration,webpage_url})j';
export const FILE_PATH_PRINT_TEMPLATE = 'after_move:NIC-FILE|%(filepath)s';

function parsePercent(percentText) {
  const numberText = percentText.trim().replace('%', '');
  const percent = Number.parseFloat(numberText);
  if (Number.isNaN(percent)) {
    return null;
  }
  return percent;
}

// yt-dlp prints "NA" or "Unknown" when it cannot estimate speed or ETA.
function cleanOptionalField(fieldText) {
  const trimmedField = fieldText.trim();
  if (trimmedField === '' || trimmedField === 'NA' || trimmedField.startsWith('Unknown')) {
    return null;
  }
  return trimmedField;
}

/**
 * Turns one output line into a small object:
 *   { type: 'download', percent, speed, eta }
 *   { type: 'postprocess', postprocessor, status }
 *   { type: 'metadata', metadata }
 *   { type: 'file', filePath }
 *   { type: 'text', text }        any other line
 */
export function parseYtDlpLine(line) {
  const trimmedLine = line.trim();

  if (trimmedLine.startsWith('NIC-DL|')) {
    const fields = trimmedLine.split('|');
    return {
      type: 'download',
      percent: parsePercent(fields[1] ?? ''),
      speed: cleanOptionalField(fields[2] ?? ''),
      eta: cleanOptionalField(fields[3] ?? ''),
    };
  }

  if (trimmedLine.startsWith('NIC-PP|')) {
    const fields = trimmedLine.split('|');
    return {
      type: 'postprocess',
      postprocessor: fields[1] ?? '',
      status: fields[2] ?? '',
    };
  }

  if (trimmedLine.startsWith('NIC-META|')) {
    const jsonText = trimmedLine.slice('NIC-META|'.length);
    try {
      return { type: 'metadata', metadata: JSON.parse(jsonText) };
    } catch {
      return { type: 'text', text: trimmedLine };
    }
  }

  if (trimmedLine.startsWith('NIC-FILE|')) {
    return { type: 'file', filePath: trimmedLine.slice('NIC-FILE|'.length) };
  }

  return { type: 'text', text: trimmedLine };
}

/**
 * Splits a stream of text chunks into complete lines.
 * Chunks from a child process can end in the middle of a line, so we keep the
 * unfinished part until the next chunk arrives.
 */
export function createLineSplitter(onLine) {
  let unfinishedLine = '';

  function push(chunkText) {
    const combinedText = unfinishedLine + chunkText;
    const lines = combinedText.split(/\r?\n|\r/);
    unfinishedLine = lines.pop();
    for (const line of lines) {
      if (line.trim() !== '') {
        onLine(line);
      }
    }
  }

  function flush() {
    if (unfinishedLine.trim() !== '') {
      onLine(unfinishedLine);
    }
    unfinishedLine = '';
  }

  return { push, flush };
}
