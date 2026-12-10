// Song files on the phone, in the Origin Private File System (OPFS):
//   tracks/<id>.mp3
//   art/<id>.jpg
//
// OPFS is private to this site, needs no permission prompt and survives offline.
// Files are written under a temporary name first and only renamed to their real
// name once they are complete (and, for MP3s, once their SHA-256 matches the
// manifest), so a half-written file is never mistaken for a finished one.

import { sha256Hex } from './sha256.js';

const TRACKS_DIRECTORY = 'tracks';
const ART_DIRECTORY = 'art';
const TEMPORARY_SUFFIX = '.partial';

async function getSubdirectory(name) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(name, { create: true });
}

function audioFileName(trackId) {
  return `${trackId}.mp3`;
}

function artFileName(trackId) {
  return `${trackId}.jpg`;
}

/** Deletes a file; a file that is already gone is not an error. */
async function removeFileIfPresent(directory, fileName) {
  try {
    await directory.removeEntry(fileName);
  } catch (error) {
    if (error.name !== 'NotFoundError') {
      throw error;
    }
  }
}

/** Returns the File, or null when it is not there. */
async function readFileIfPresent(directory, fileName) {
  try {
    const handle = await directory.getFileHandle(fileName);
    return await handle.getFile();
  } catch (error) {
    if (error.name === 'NotFoundError') {
      return null;
    }
    throw error;
  }
}

/**
 * Writes `bytes` to <directory>/<fileName> safely:
 * temporary file -> (optional) hash check of what is on disk -> rename.
 */
async function writeFileSafely(directoryName, fileName, bytes, expectedSha256) {
  const directory = await getSubdirectory(directoryName);
  const temporaryName = `${fileName}${TEMPORARY_SUFFIX}`;

  const temporaryHandle = await directory.getFileHandle(temporaryName, { create: true });
  const writable = await temporaryHandle.createWritable();
  try {
    await writable.write(bytes);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    await removeFileIfPresent(directory, temporaryName);
    if (error.name === 'QuotaExceededError') {
      throw new Error('The phone is out of storage space for songs.');
    }
    throw new Error(`Could not save ${fileName} on the phone: ${error.message}`);
  }

  if (expectedSha256 !== null) {
    // Hash what was actually written, not the bytes in memory, so a bad write is caught too.
    const writtenFile = await temporaryHandle.getFile();
    const writtenBytes = await writtenFile.arrayBuffer();
    const actualSha256 = await sha256Hex(writtenBytes);
    if (actualSha256 !== expectedSha256) {
      await removeFileIfPresent(directory, temporaryName);
      throw new Error(`${fileName} arrived damaged (its checksum does not match). Try again.`);
    }
  }

  // move() onto an existing name is not guaranteed to replace it everywhere, so remove the old copy first.
  await removeFileIfPresent(directory, fileName);
  await temporaryHandle.move(fileName);
}

export async function saveAudioFile(trackId, bytes, expectedSha256) {
  await writeFileSafely(TRACKS_DIRECTORY, audioFileName(trackId), bytes, expectedSha256);
}

export async function saveArtFile(trackId, bytes) {
  // The manifest has no checksum for art; a broken JPG only shows the placeholder.
  await writeFileSafely(ART_DIRECTORY, artFileName(trackId), bytes, null);
}

/** The saved MP3 as a File, or null. */
export async function readAudioFile(trackId) {
  const directory = await getSubdirectory(TRACKS_DIRECTORY);
  return readFileIfPresent(directory, audioFileName(trackId));
}

/** The saved JPG as a File, or null. */
export async function readArtFile(trackId) {
  const directory = await getSubdirectory(ART_DIRECTORY);
  return readFileIfPresent(directory, artFileName(trackId));
}

/** Removes a song's MP3 and JPG from the phone. */
export async function deleteTrackFiles(trackId) {
  const tracksDirectory = await getSubdirectory(TRACKS_DIRECTORY);
  const artDirectory = await getSubdirectory(ART_DIRECTORY);
  await removeFileIfPresent(tracksDirectory, audioFileName(trackId));
  await removeFileIfPresent(artDirectory, artFileName(trackId));
}

/** Removes every song file (used when pairing with a different computer). */
export async function deleteAllTrackFiles() {
  const root = await navigator.storage.getDirectory();
  for (const directoryName of [TRACKS_DIRECTORY, ART_DIRECTORY]) {
    try {
      await root.removeEntry(directoryName, { recursive: true });
    } catch (error) {
      if (error.name !== 'NotFoundError') {
        throw error;
      }
    }
  }
}

/** Removes leftover *.partial files from an interrupted download. */
export async function deleteTemporaryFiles() {
  for (const directoryName of [TRACKS_DIRECTORY, ART_DIRECTORY]) {
    const directory = await getSubdirectory(directoryName);
    const leftoverNames = [];
    for await (const name of directory.keys()) {
      if (name.endsWith(TEMPORARY_SUFFIX)) {
        leftoverNames.push(name);
      }
    }
    for (const name of leftoverNames) {
      await removeFileIfPresent(directory, name);
    }
  }
}
