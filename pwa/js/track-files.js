// Song files on the phone, in the Origin Private File System (OPFS):
//   tracks/<id>.mp3
//   art/<id>.jpg
//
// OPFS is private to this site, needs no permission prompt and survives offline.
// Files are written under a temporary name first and only renamed to their real
// name once they are complete (and, for MP3s, once their SHA-256 matches the
// manifest), so a half-written file is never mistaken for a finished one.
//
// MP3s are streamed into tracks/<id>.mp3.partial (never held whole in memory) and
// committed to disk every few MB, so a download that is cut off keeps what had
// arrived and the next sync can continue it (see resume-download.js).

import { sha256Hex } from './sha256.js';

// How often a streaming download is committed to disk. OPFS writes go to a
// hidden copy that only replaces the file on close(); closing and reopening every
// few MB keeps the progress if the app is closed or the phone sleeps mid-song.
const COMMIT_EVERY_BYTES = 2 * 1024 * 1024;

/** The phone has no room left for songs. Stops the whole sync (other songs would fail too). */
export class PhoneStorageFullError extends Error {
  constructor() {
    super('The phone is out of storage space for songs. Remove some songs or free up space, then sync again.');
    this.name = 'PhoneStorageFullError';
  }
}

const TRACKS_DIRECTORY = 'tracks';
const ART_DIRECTORY = 'art';
const TEMPORARY_SUFFIX = '.partial';

async function getSubdirectory(name) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(name, { create: true });
}

// Always "<id>.mp3", also for M4A songs: the name is only a storage key, and keeping
// it fixed means songs saved before M4A existed need no migration. Playback does
// not depend on it (see player.js).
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
      throw new PhoneStorageFullError();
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

function partialAudioFileName(trackId) {
  return `${audioFileName(trackId)}${TEMPORARY_SUFFIX}`;
}

/** Size of tracks/<id>.mp3.partial in bytes, or null when there is none. */
export async function getPartialAudioSize(trackId) {
  const directory = await getSubdirectory(TRACKS_DIRECTORY);
  const file = await readFileIfPresent(directory, partialAudioFileName(trackId));
  if (file === null) {
    return null;
  }
  return file.size;
}

export async function deletePartialAudio(trackId) {
  const directory = await getSubdirectory(TRACKS_DIRECTORY);
  await removeFileIfPresent(directory, partialAudioFileName(trackId));
}

/** Turns a failed OPFS write into the error the sync shows. */
function describeWriteError(error, trackId) {
  if (error.name === 'QuotaExceededError') {
    return new PhoneStorageFullError();
  }
  return new Error(`Could not save the song ${trackId} on the phone: ${error.message}`);
}

/**
 * Streams a song download into tracks/<id>.mp3.partial.
 *
 * @param {string} trackId
 * @param {object} options
 * @param {'write-from-start'|'append'} options.mode  empty the partial file first, or add to its end
 * @param {() => Promise<{ done: boolean, value?: Uint8Array }>} options.readChunk
 *        the next piece of the download (desktop-client.js); throws when the connection is lost
 * @param {(bytesInFile: number) => void} [options.onProgress]
 * @returns {Promise<number>} the size of the partial file afterwards
 *
 * When reading fails (connection lost), what arrived so far is KEPT on disk and
 * the reading error is thrown, so the next sync can resume.
 */
export async function streamIntoPartialAudio(trackId, { mode, readChunk, onProgress = () => {} }) {
  const directory = await getSubdirectory(TRACKS_DIRECTORY);
  const handle = await directory.getFileHandle(partialAudioFileName(trackId), { create: true });

  const keepExistingData = mode === 'append';
  let position = 0;
  if (keepExistingData) {
    const existingFile = await handle.getFile();
    position = existingFile.size;
  }

  let writable;
  try {
    writable = await handle.createWritable({ keepExistingData });
    await writable.seek(position);
  } catch (error) {
    throw describeWriteError(error, trackId);
  }

  let bytesSinceCommit = 0;
  while (true) {
    let chunk;
    try {
      chunk = await readChunk();
    } catch (readError) {
      // Keep what arrived: close() (not abort()) commits it to the partial file.
      await writable.close().catch(() => {});
      throw readError;
    }
    if (chunk.done) {
      break;
    }

    try {
      await writable.write(chunk.value);
      position += chunk.value.byteLength;
      bytesSinceCommit += chunk.value.byteLength;

      if (bytesSinceCommit >= COMMIT_EVERY_BYTES) {
        await writable.close();
        writable = await handle.createWritable({ keepExistingData: true });
        await writable.seek(position);
        bytesSinceCommit = 0;
      }
    } catch (writeError) {
      await writable.abort().catch(() => {});
      throw describeWriteError(writeError, trackId);
    }
    onProgress(position);
  }

  try {
    await writable.close();
  } catch (error) {
    throw describeWriteError(error, trackId);
  }
  return position;
}

/**
 * Checks the finished partial file against the manifest and renames it to
 * tracks/<id>.mp3. A damaged file is deleted (the next try starts from zero).
 */
export async function finishPartialAudio(trackId, expectedSha256, expectedSize) {
  const directory = await getSubdirectory(TRACKS_DIRECTORY);
  const temporaryName = partialAudioFileName(trackId);
  const temporaryHandle = await directory.getFileHandle(temporaryName);
  const writtenFile = await temporaryHandle.getFile();

  if (writtenFile.size !== expectedSize) {
    await removeFileIfPresent(directory, temporaryName);
    throw new Error(`The song arrived incomplete (${writtenFile.size} of ${expectedSize} bytes). Sync again to retry.`);
  }

  // Hash what is actually on disk, so a bad write is caught too. Web Crypto has
  // no streaming hash, so the file is read whole (a few MB for an MP3).
  const writtenBytes = await writtenFile.arrayBuffer();
  const actualSha256 = await sha256Hex(writtenBytes);
  if (actualSha256 !== expectedSha256) {
    await removeFileIfPresent(directory, temporaryName);
    throw new Error('The song arrived damaged (its checksum does not match). Sync again to retry.');
  }

  // move() onto an existing name is not guaranteed to replace it everywhere, so remove the old copy first.
  await removeFileIfPresent(directory, audioFileName(trackId));
  await temporaryHandle.move(audioFileName(trackId));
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

/** Removes a song's MP3 (and any half download of it) and JPG from the phone. */
export async function deleteTrackFiles(trackId) {
  const tracksDirectory = await getSubdirectory(TRACKS_DIRECTORY);
  const artDirectory = await getSubdirectory(ART_DIRECTORY);
  await removeFileIfPresent(tracksDirectory, audioFileName(trackId));
  await removeFileIfPresent(tracksDirectory, partialAudioFileName(trackId));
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

/**
 * Removes leftover *.partial files from interrupted downloads, except the MP3
 * partials of the songs in `keepAudioFor` (they can still be resumed).
 * Art partials are always removed: art is small and downloaded whole.
 * @param {Set<string>} keepAudioFor  track IDs
 */
export async function deleteTemporaryFiles(keepAudioFor = new Set()) {
  const namesToKeep = new Set();
  for (const trackId of keepAudioFor) {
    namesToKeep.add(partialAudioFileName(trackId));
  }

  for (const directoryName of [TRACKS_DIRECTORY, ART_DIRECTORY]) {
    const directory = await getSubdirectory(directoryName);
    const leftoverNames = [];
    for await (const name of directory.keys()) {
      if (!name.endsWith(TEMPORARY_SUFFIX)) {
        continue;
      }
      const isResumable = directoryName === TRACKS_DIRECTORY && namesToKeep.has(name);
      if (isResumable) {
        continue;
      }
      leftoverNames.push(name);
    }
    for (const name of leftoverNames) {
      await removeFileIfPresent(directory, name);
    }
  }
}
