// Writes the user's Title and Artist into an MP3 without re-encoding it.
//
// "-c copy" copies the audio and the embedded cover art as they are (no second
// transcode); "-map 0" keeps every stream, including the cover. ID3v2.3 is the
// version most players read. Tested: the cover stays (attached_pic=1), the bitrate
// is unchanged, and non-ASCII titles such as "Zoo Día — 動物園" are written correctly.

import { rename, rm } from 'node:fs/promises';
import { binaries } from '../binaries.js';
import { runProcess } from '../process-utils.js';

/**
 * Reads sourcePath, writes destinationPath with the new tags.
 * ffmpeg writes to a ".partial" file first, renamed only on success, so a crash
 * never leaves a half-written MP3 in the library.
 */
export async function writeTitleAndArtist({ sourcePath, destinationPath, title, artist }) {
  const partialPath = `${destinationPath}.partial`;

  const ffmpegArguments = [
    '-hide_banner',
    '-loglevel', 'error',
    '-y',
    '-i', sourcePath,
    '-map', '0',
    '-c', 'copy',
    '-metadata', `title=${title}`,
    '-metadata', `artist=${artist}`,
    '-id3v2_version', '3',
    // The ".partial" extension does not tell ffmpeg the format, so name it.
    '-f', 'mp3',
    partialPath,
  ];

  const result = await runProcess(binaries.ffmpeg, ffmpegArguments, { timeoutMs: 120_000 });
  if (result.exitCode !== 0) {
    await rm(partialPath, { force: true });
    throw new Error(`ffmpeg could not write the tags (exit code ${result.exitCode}): ${result.stderr.trim()}`);
  }

  await rename(partialPath, destinationPath);
}
