// Changes to tracks that are already in the library: editing Title/Artist and
// deleting. Every function returns { ok: true, ... } or { ok: false, error }.

import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { writeTitleAndArtist } from '../ffmpeg/write-tags.js';
import { sha256OfFile } from '../hash-file.js';

const MAX_TAG_LENGTH = 300;

function checkTagText(value, fieldName, { required }) {
  if (typeof value !== 'string') {
    return { ok: false, error: `${fieldName} must be text.` };
  }
  const trimmedValue = value.trim();
  if (required && trimmedValue === '') {
    return { ok: false, error: `${fieldName} cannot be empty.` };
  }
  if (trimmedValue.length > MAX_TAG_LENGTH) {
    return { ok: false, error: `${fieldName} is too long (at most ${MAX_TAG_LENGTH} characters).` };
  }
  return { ok: true, value: trimmedValue };
}

/**
 * @param {object} dependencies
 * @param {object} dependencies.tracksRepository
 * @param {object} dependencies.playlistsRepository
 * @param {(filePath: string) => Promise<void>} dependencies.moveFileToTrash
 *        shell.trashItem in the app; a stub in tests.
 */
export function createLibraryService({ tracksRepository, playlistsRepository, moveFileToTrash }) {
  // Track IDs whose tags are being written right now. Two edits of the same file
  // at once would both write "<id>.<ext>.partial", so the second one is refused.
  const tracksBeingEdited = new Set();

  async function updateTrackTags(trackId, tags) {
    const track = tracksRepository.findById(trackId);
    if (track === null) {
      return { ok: false, error: 'That track is not in the library.' };
    }
    if (track.deletedAt !== null) {
      return { ok: false, error: 'That track was deleted.' };
    }

    const titleCheck = checkTagText(tags?.title, 'Title', { required: true });
    if (!titleCheck.ok) {
      return titleCheck;
    }
    // An unknown artist is allowed (some videos have none), so it may be empty.
    const artistCheck = checkTagText(tags?.artist, 'Artist', { required: false });
    if (!artistCheck.ok) {
      return artistCheck;
    }

    const nothingChanged = titleCheck.value === track.title && artistCheck.value === track.artist;
    if (nothingChanged) {
      return { ok: true, track };
    }

    if (tracksBeingEdited.has(trackId)) {
      return { ok: false, error: 'This track is already being saved. Try again in a moment.' };
    }
    if (!existsSync(track.filePath)) {
      return { ok: false, error: `The audio file is missing: ${track.filePath}` };
    }

    tracksBeingEdited.add(trackId);
    try {
      // Source and destination are the same file: write-tags.js writes a
      // ".partial" copy first and renames it over the original only on success.
      await writeTitleAndArtist({
        sourcePath: track.filePath,
        destinationPath: track.filePath,
        title: titleCheck.value,
        artist: artistCheck.value,
      });

      // The file's bytes changed, so the phone must download it again: new hash.
      const newSha256 = await sha256OfFile(track.filePath);
      const newFileStats = await stat(track.filePath);
      tracksRepository.updateTags(trackId, {
        title: titleCheck.value,
        artist: artistCheck.value,
        sha256: newSha256,
        size: newFileStats.size,
      });
    } catch (error) {
      return { ok: false, error: `Could not save the new tags: ${error.message}` };
    } finally {
      tracksBeingEdited.delete(trackId);
    }

    return { ok: true, track: tracksRepository.findById(trackId) };
  }

  /**
   * Soft-deletes the track (the phone learns about it during sync), removes it
   * from desktop playlists, and moves its audio file and JPG to the Recycle Bin.
   */
  async function deleteTrack(trackId) {
    const track = tracksRepository.findById(trackId);
    if (track === null) {
      return { ok: false, error: 'That track is not in the library.' };
    }
    if (track.deletedAt !== null) {
      return { ok: false, error: 'That track was already deleted.' };
    }
    if (tracksBeingEdited.has(trackId)) {
      return { ok: false, error: 'This track is being saved right now. Try again in a moment.' };
    }

    // 1. Files first: if the Recycle Bin refuses, nothing has changed yet.
    const filesToTrash = [track.filePath];
    if (track.artPath !== null) {
      filesToTrash.push(track.artPath);
    }
    for (const filePath of filesToTrash) {
      const fileExists = existsSync(filePath);
      if (!fileExists) {
        // Already gone (deleted by hand): nothing to move.
        continue;
      }
      try {
        await moveFileToTrash(filePath);
      } catch (error) {
        return { ok: false, error: `Could not move ${filePath} to the Recycle Bin: ${error.message}` };
      }
    }

    // 2. Remove the track from every playlist that contains it.
    const playlistIds = playlistsRepository.listPlaylistIdsContainingTrack(trackId);
    for (const playlistId of playlistIds) {
      // listTrackIds already skips deleted tracks, but this track is not marked
      // deleted yet, so filter it out explicitly.
      const remainingTrackIds = playlistsRepository
        .listTrackIds(playlistId)
        .filter((id) => id !== trackId);
      playlistsRepository.replaceTrackIds(playlistId, remainingTrackIds);
    }

    // 3. Mark it deleted.
    tracksRepository.softDelete(trackId);
    return { ok: true };
  }

  function getLibraryStats() {
    const totals = tracksRepository.getTotals();
    return { ok: true, trackCount: totals.trackCount, totalBytes: totals.totalBytes };
  }

  return { updateTrackTags, deleteTrack, getLibraryStats };
}
