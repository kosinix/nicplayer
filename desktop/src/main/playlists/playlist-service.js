// Manual playlists made on the desktop (origin = 'desktop').
// Every function checks its inputs and returns { ok: true, ... } or { ok: false, error }.

import { randomUUID } from 'node:crypto';
import { appendWithoutDuplicates, moveItem, removeAtIndex } from './playlist-order.js';

export const MAX_PLAYLIST_NAME_LENGTH = 100;

// Also used for playlists sent by the phone (lan/phone-changes.js).
export function checkPlaylistName(name) {
  if (typeof name !== 'string') {
    return { ok: false, error: 'The playlist name must be text.' };
  }
  const trimmedName = name.trim();
  if (trimmedName === '') {
    return { ok: false, error: 'Give the playlist a name.' };
  }
  if (trimmedName.length > MAX_PLAYLIST_NAME_LENGTH) {
    return { ok: false, error: `The name is too long (at most ${MAX_PLAYLIST_NAME_LENGTH} characters).` };
  }
  return { ok: true, name: trimmedName };
}

export function createPlaylistService({ playlistsRepository, tracksRepository }) {
  // Returns { ok: true, playlist } or { ok: false, error } for a playlist that exists.
  function findActivePlaylist(playlistId) {
    if (typeof playlistId !== 'string' || playlistId === '') {
      return { ok: false, error: 'No playlist was specified.' };
    }
    const playlist = playlistsRepository.findById(playlistId);
    if (playlist === null) {
      return { ok: false, error: 'That playlist does not exist.' };
    }
    if (playlist.deletedAt !== null) {
      return { ok: false, error: 'That playlist was deleted.' };
    }
    return { ok: true, playlist };
  }

  function listPlaylists() {
    const playlists = playlistsRepository.listActive();
    const playlistsWithCounts = playlists.map((playlist) => {
      const trackIds = playlistsRepository.listTrackIds(playlist.id);
      return { ...playlist, trackCount: trackIds.length };
    });
    return { ok: true, playlists: playlistsWithCounts };
  }

  /** The playlist plus its tracks (full track objects, in order). */
  function getPlaylist(playlistId) {
    const lookup = findActivePlaylist(playlistId);
    if (!lookup.ok) {
      return lookup;
    }
    const trackIds = playlistsRepository.listTrackIds(playlistId);
    const tracks = [];
    for (const trackId of trackIds) {
      const track = tracksRepository.findById(trackId);
      if (track !== null) {
        tracks.push(track);
      }
    }
    return { ok: true, playlist: lookup.playlist, tracks };
  }

  function createPlaylist(name) {
    const nameCheck = checkPlaylistName(name);
    if (!nameCheck.ok) {
      return nameCheck;
    }
    const playlistId = randomUUID();
    playlistsRepository.create({ id: playlistId, name: nameCheck.name, origin: 'desktop' });
    return { ok: true, playlist: playlistsRepository.findById(playlistId) };
  }

  function renamePlaylist(playlistId, newName) {
    const lookup = findActivePlaylist(playlistId);
    if (!lookup.ok) {
      return lookup;
    }
    const nameCheck = checkPlaylistName(newName);
    if (!nameCheck.ok) {
      return nameCheck;
    }
    playlistsRepository.rename(playlistId, nameCheck.name);
    return { ok: true, playlist: playlistsRepository.findById(playlistId) };
  }

  function deletePlaylist(playlistId) {
    const lookup = findActivePlaylist(playlistId);
    if (!lookup.ok) {
      return lookup;
    }
    // Soft delete: the phone removes it on its next sync. The tracks are kept.
    playlistsRepository.softDelete(playlistId);
    return { ok: true };
  }

  /** Adds tracks at the end. Songs already in the playlist are skipped. */
  function addTracks(playlistId, trackIds) {
    const lookup = findActivePlaylist(playlistId);
    if (!lookup.ok) {
      return lookup;
    }
    if (!Array.isArray(trackIds) || trackIds.length === 0) {
      return { ok: false, error: 'No songs were chosen to add.' };
    }
    for (const trackId of trackIds) {
      const track = tracksRepository.findById(trackId);
      if (track === null) {
        return { ok: false, error: `Track ${trackId} is not in the library.` };
      }
      if (track.deletedAt !== null) {
        return { ok: false, error: `"${track.title}" was deleted from the library.` };
      }
    }

    const currentTrackIds = playlistsRepository.listTrackIds(playlistId);
    const result = appendWithoutDuplicates(currentTrackIds, trackIds);
    if (result.addedCount > 0) {
      playlistsRepository.replaceTrackIds(playlistId, result.trackIds);
    }
    return { ok: true, addedCount: result.addedCount, skippedCount: result.skippedCount };
  }

  /** Removes the song at a position (0-based) in the playlist. */
  function removeTrackAt(playlistId, index) {
    const lookup = findActivePlaylist(playlistId);
    if (!lookup.ok) {
      return lookup;
    }
    const currentTrackIds = playlistsRepository.listTrackIds(playlistId);
    const newTrackIds = removeAtIndex(currentTrackIds, index);
    if (newTrackIds === null) {
      return { ok: false, error: 'That song is no longer in the playlist. Refresh and try again.' };
    }
    playlistsRepository.replaceTrackIds(playlistId, newTrackIds);
    return { ok: true };
  }

  /** Moves the song at fromIndex to toIndex (both 0-based). */
  function moveTrack(playlistId, fromIndex, toIndex) {
    const lookup = findActivePlaylist(playlistId);
    if (!lookup.ok) {
      return lookup;
    }
    const currentTrackIds = playlistsRepository.listTrackIds(playlistId);
    const newTrackIds = moveItem(currentTrackIds, fromIndex, toIndex);
    if (newTrackIds === null) {
      return { ok: false, error: 'That position is not in the playlist. Refresh and try again.' };
    }
    playlistsRepository.replaceTrackIds(playlistId, newTrackIds);
    return { ok: true };
  }

  return {
    listPlaylists,
    getPlaylist,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
    addTracks,
    removeTrackAt,
    moveTrack,
  };
}
