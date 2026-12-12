// Writes the user's Title and Artist into an MP3 or M4A without re-encoding it.
//
// "-c copy" copies the audio and the embedded cover art as they are (no second
// transcode).
//   MP3: "-map 0" keeps every stream, including the cover. ID3v2.3 is the version
//        most players read. Tested: the cover stays (attached_pic=1), the bitrate
//        is unchanged, and non-ASCII titles such as "Zoo Día — 動物園" are written correctly.
//   M4A: only the audio and the cover are mapped, because YouTube M4A files carry a
//        chapter text track ffmpeg cannot copy as a stream (chapters are still kept).
//        "+faststart" puts the index at the front so the phone can stream and seek.
//        Tested the same way: cover, bitrate and non-ASCII titles survive.

import { rename, rm } from 'node:fs/promises';
import { findAudioFormatByFilePath } from '../audio-formats.js';
import { binaries } from '../binaries.js';
import { runProcess } from '../process-utils.js';

function buildFormatArguments(format) {
  if (format.key === 'mp3') {
    return ['-map', '0', '-c', 'copy', '-id3v2_version', '3', '-f', 'mp3'];
  }
  return [
    '-map', '0:a',
    '-map', '0:v?',
    '-c', 'copy',
    '-disposition:v', 'attached_pic',
    '-movflags', '+faststart',
    '-f', format.ffmpegMuxer,
  ];
}

/**
 * Reads sourcePath, writes destinationPath with the new tags. The format (MP3 or
 * M4A) comes from destinationPath's extension.
 * ffmpeg writes to a ".partial" file first, renamed only on success, so a crash
 * never leaves a half-written file in the library.
 */
export async function writeTitleAndArtist({ sourcePath, destinationPath, title, artist }) {
  const format = findAudioFormatByFilePath(destinationPath);
  if (format === null) {
    throw new Error(`Cannot write tags into this kind of file: ${destinationPath}`);
  }
  const partialPath = `${destinationPath}.partial`;

  const ffmpegArguments = [
    '-hide_banner',
    '-loglevel', 'error',
    '-y',
    '-i', sourcePath,
    '-metadata', `title=${title}`,
    '-metadata', `artist=${artist}`,
    // The ".partial" extension does not tell ffmpeg the format, so these name it.
    ...buildFormatArguments(format),
    partialPath,
  ];

  const result = await runProcess(binaries.ffmpeg, ffmpegArguments, { timeoutMs: 120_000 });
  if (result.exitCode !== 0) {
    await rm(partialPath, { force: true });
    throw new Error(`ffmpeg could not write the tags (exit code ${result.exitCode}): ${result.stderr.trim()}`);
  }

  await rename(partialPath, destinationPath);
}
