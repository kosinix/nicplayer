// The app's state: the pairing, the track records and the playlists, kept in
// memory and in IndexedDB. Screens read from here and listen for its "change" event.

import {
  addPendingEvent,
  clearPendingEvents,
  clearTracks,
  getAllPlaylists,
  getAllTracks,
  getSetting,
  putPlaylist,
  putTrack,
  putTracks,
  replaceAllPlaylists,
  setSetting,
} from './database.js';
import { correctedNowIso } from './clock-offset.js';
import {
  isDeletedOnComputer,
  isSavedOnPhone,
  listSavedTracks,
  listTracksKeptOffPhone,
  listTracksToDownload,
  mergeManifestTracks,
  withDefaultPhoneFields,
} from './library-records.js';
import {
  buildLikedSongsPlaylist,
  checkPlaylistName,
  editPlaylist,
  isLikedSongsPlaylistId,
  listVisiblePlaylists,
  markPushed,
  mergeManifestPlaylists,
  newPhonePlaylist,
} from './playlist-records.js';
import { appendWithoutDuplicates, moveItem, removeAtIndex } from './playlist-order.js';
import { deleteAllTrackFiles, deleteTrackFiles } from './track-files.js';
import { forgetArtUrl } from './art-urls.js';

export class LibraryStore extends EventTarget {
  constructor() {
    super();
    this.records = [];
    this.playlists = [];
    this.pairing = null;
    this.clockOffsetMs = null;
    this.lastManifestAt = null;
    this.lastSyncAt = null;
    this.removeDeletedSongs = true;
  }

  notifyChange() {
    this.dispatchEvent(new Event('change'));
  }

  async load() {
    const storedRecords = await getAllTracks();
    this.records = storedRecords.map(withDefaultPhoneFields);
    this.playlists = await getAllPlaylists();
    this.pairing = await getSetting('pairing');
    this.clockOffsetMs = await getSetting('clockOffsetMs');
    this.lastManifestAt = await getSetting('lastManifestAt');
    this.lastSyncAt = await getSetting('lastSyncAt');
    this.removeDeletedSongs = await getSetting('removeDeletedSongs', true);
    this.notifyChange();
  }

  isPaired() {
    return this.pairing !== null;
  }

  getRecord(trackId) {
    const record = this.records.find((candidate) => candidate.id === trackId);
    if (record === undefined) {
      return null;
    }
    return record;
  }

  /** Songs that can be played (songs deleted on the computer are hidden when they will be removed). */
  savedTracks() {
    return listSavedTracks(this.records, { hideDeleted: this.removeDeletedSongs });
  }

  /** Songs Sync now will download. */
  tracksToDownload() {
    return listTracksToDownload(this.records);
  }

  /** Songs the user chose to keep on the computer only. */
  tracksKeptOffPhone() {
    return listTracksKeptOffPhone(this.records);
  }

  /** True when the song can be played on this phone (and is not about to be removed). */
  isPlayable(trackId) {
    const record = this.getRecord(trackId);
    if (record === null) {
      return false;
    }
    if (!isSavedOnPhone(record)) {
      return false;
    }
    const isHiddenBecauseDeleted = this.removeDeletedSongs && isDeletedOnComputer(record);
    return !isHiddenBecauseDeleted;
  }

  /** The current time on the computer's clock (for events and playlist edits). */
  nowIso() {
    return correctedNowIso(this.clockOffsetMs);
  }

  /**
   * Stores a new pairing. Pairing with a DIFFERENT computer removes the songs,
   * playlists and unsent plays of the old one: they belong to that computer's library.
   */
  async setPairing(pairing) {
    const previousPairing = this.pairing;
    const isDifferentComputer = previousPairing !== null && previousPairing.host !== pairing.host;
    if (isDifferentComputer) {
      await deleteAllTrackFiles();
      await clearTracks();
      await replaceAllPlaylists([]);
      await clearPendingEvents();
      this.records = [];
      this.playlists = [];
      this.lastManifestAt = null;
      this.lastSyncAt = null;
      await setSetting('lastManifestAt', null);
      await setSetting('lastSyncAt', null);
    }
    await setSetting('pairing', pairing);
    this.pairing = pairing;
    this.notifyChange();
  }

  /** Called after a successful GET /manifest: songs and playlists. */
  async applyManifest(manifest, clockOffsetMs) {
    const fetchedAt = new Date().toISOString();

    let missingDeletedAt = fetchedAt;
    if (typeof manifest.serverTime === 'string') {
      missingDeletedAt = manifest.serverTime;
    }
    const mergedRecords = mergeManifestTracks(this.records, manifest.tracks, missingDeletedAt);
    // Memory before the database, so a like tapped during the write is not lost.
    this.records = mergedRecords;
    await putTracks(mergedRecords);

    if (Array.isArray(manifest.playlists)) {
      const mergedPlaylists = mergeManifestPlaylists(this.playlists, manifest.playlists);
      this.playlists = mergedPlaylists;
      await replaceAllPlaylists(mergedPlaylists);
    }

    await setSetting('lastManifestAt', fetchedAt);
    this.lastManifestAt = fetchedAt;

    if (clockOffsetMs !== null) {
      await setSetting('clockOffsetMs', clockOffsetMs);
      this.clockOffsetMs = clockOffsetMs;
    }
    this.notifyChange();
  }

  async setLastSyncAt(isoTime) {
    await setSetting('lastSyncAt', isoTime);
    this.lastSyncAt = isoTime;
    this.notifyChange();
  }

  async setRemoveDeletedSongs(enabled) {
    await setSetting('removeDeletedSongs', enabled);
    this.removeDeletedSongs = enabled;
    this.notifyChange();
  }

  // -------------------------------------------------------------------------
  // Songs
  // -------------------------------------------------------------------------

  /** Replaces one record (after a download, a like, ...). */
  async updateRecord(updatedRecord) {
    this.records = this.records.map((record) => {
      if (record.id === updatedRecord.id) {
        return updatedRecord;
      }
      return record;
    });
    this.notifyChange();
    await putTrack(updatedRecord);
  }

  /** Changes some fields of a record (re-read first, so other changes are kept). */
  async changeRecord(trackId, changes) {
    const record = this.getRecord(trackId);
    if (record === null) {
      return;
    }
    await this.updateRecord({ ...record, ...changes });
  }

  /**
   * "Remove from this phone": deletes the song's files and keeps it off the phone,
   * so Sync now does not download it again (the computer keeps it).
   */
  async removeFromPhone(trackId) {
    await deleteTrackFiles(trackId);
    await forgetArtUrl(trackId);
    await this.changeRecord(trackId, {
      savedSha256: null,
      savedArt: false,
      savedAt: null,
      partialSha256: null,
      keepOffPhone: true,
    });
  }

  /** "Don't download": Sync now leaves the song on the computer only. */
  async keepOffPhone(trackId) {
    await this.changeRecord(trackId, { keepOffPhone: true });
  }

  /** Undoes keepOffPhone: the next sync (or a download now) brings the song back. */
  async allowOnPhone(trackId) {
    await this.changeRecord(trackId, { keepOffPhone: false });
  }

  /** Deletes the files of a song the computer deleted (the record stays, as a tombstone). */
  async deleteFilesOfDeletedSong(trackId) {
    await deleteTrackFiles(trackId);
    await forgetArtUrl(trackId);
    await this.changeRecord(trackId, {
      savedSha256: null,
      savedArt: false,
      savedAt: null,
      partialSha256: null,
    });
  }

  /** Like / unlike. Liking also queues a "like" event for the computer. */
  async toggleLiked(trackId) {
    const record = this.getRecord(trackId);
    if (record === null) {
      return;
    }
    const isNowLiked = !record.liked;
    // likedAt orders the Liked Songs playlist (newest first).
    let likedAt = null;
    if (isNowLiked) {
      likedAt = this.nowIso();
    }
    await this.updateRecord({ ...record, liked: isNowLiked, likedAt });
    if (isNowLiked) {
      await this.recordEvent(trackId, 'like');
    }
  }

  /** Queues a play/skip/complete/like event; Sync now sends them to the computer. */
  async recordEvent(trackId, eventName) {
    await addPendingEvent({ trackId, event: eventName, at: this.nowIso() });
  }

  // -------------------------------------------------------------------------
  // Playlists
  // -------------------------------------------------------------------------

  /** The ordinary playlists (made here or on the computer), sorted by name. Not Liked Songs. */
  visiblePlaylists() {
    return listVisiblePlaylists(this.playlists);
  }

  /** The Liked Songs core playlist, or null when no song is liked. */
  likedSongsPlaylist() {
    return buildLikedSongsPlaylist(this.records);
  }

  /** What the Playlists tab lists: Liked Songs (when there are any) first, then the others. */
  playlistsForPlaylistsTab() {
    const playlists = [];
    const likedSongs = this.likedSongsPlaylist();
    if (likedSongs !== null) {
      playlists.push(likedSongs);
    }
    playlists.push(...this.visiblePlaylists());
    return playlists;
  }

  getPlaylist(playlistId) {
    if (isLikedSongsPlaylistId(playlistId)) {
      return this.likedSongsPlaylist();
    }
    const playlist = this.playlists.find((candidate) => candidate.id === playlistId);
    if (playlist === undefined) {
      return null;
    }
    return playlist;
  }

  /** Song records of a playlist, in its order (songs this phone knows nothing about are left out). */
  playlistTracks(playlist) {
    const tracks = [];
    for (const trackId of playlist.trackIds) {
      const record = this.getRecord(trackId);
      if (record !== null) {
        tracks.push(record);
      }
    }
    return tracks;
  }

  async savePlaylist(updatedPlaylist) {
    // Memory first, then the database: a sync running at the same time then
    // always works from the newest playlists (see markPlaylistsPushed).
    const exists = this.playlists.some((playlist) => playlist.id === updatedPlaylist.id);
    if (exists) {
      this.playlists = this.playlists.map((playlist) => {
        if (playlist.id === updatedPlaylist.id) {
          return updatedPlaylist;
        }
        return playlist;
      });
    } else {
      this.playlists = [...this.playlists, updatedPlaylist];
    }
    this.notifyChange();
    await putPlaylist(updatedPlaylist);
  }

  /** Returns { ok: true, playlist } or { ok: false, error }. */
  async createPlaylist(name) {
    const nameCheck = checkPlaylistName(name);
    if (!nameCheck.ok) {
      return nameCheck;
    }
    const playlist = newPhonePlaylist({ id: crypto.randomUUID(), name: nameCheck.name, nowIso: this.nowIso() });
    await this.savePlaylist(playlist);
    return { ok: true, playlist };
  }

  /** Finds a playlist that can be edited. Returns { ok: true, playlist } or { ok: false, error }. */
  findEditablePlaylist(playlistId) {
    if (isLikedSongsPlaylistId(playlistId)) {
      return { ok: false, error: 'Liked Songs cannot be changed. Like or unlike a song instead.' };
    }
    const playlist = this.getPlaylist(playlistId);
    if (playlist === null) {
      return { ok: false, error: 'That playlist no longer exists.' };
    }
    if (playlist.deletedAt !== null) {
      return { ok: false, error: 'That playlist was deleted.' };
    }
    return { ok: true, playlist };
  }

  async renamePlaylist(playlistId, newName) {
    const found = this.findEditablePlaylist(playlistId);
    if (!found.ok) {
      return found;
    }
    const nameCheck = checkPlaylistName(newName);
    if (!nameCheck.ok) {
      return nameCheck;
    }
    const renamedPlaylist = editPlaylist(found.playlist, { name: nameCheck.name }, this.nowIso());
    await this.savePlaylist(renamedPlaylist);
    return { ok: true, playlist: renamedPlaylist };
  }

  /** Deleting keeps the record (with deletedAt) until the next sync has told the computer. */
  async deletePlaylist(playlistId) {
    const found = this.findEditablePlaylist(playlistId);
    if (!found.ok) {
      return found;
    }
    const nowIso = this.nowIso();
    const deletedPlaylist = editPlaylist(found.playlist, { deletedAt: nowIso }, nowIso);
    await this.savePlaylist(deletedPlaylist);
    return { ok: true };
  }

  /** Returns { ok: true, addedCount, skippedCount } or { ok: false, error }. */
  async addTracksToPlaylist(playlistId, trackIds) {
    const found = this.findEditablePlaylist(playlistId);
    if (!found.ok) {
      return found;
    }
    const result = appendWithoutDuplicates(found.playlist.trackIds, trackIds);
    if (result.addedCount > 0) {
      await this.savePlaylist(editPlaylist(found.playlist, { trackIds: result.trackIds }, this.nowIso()));
    }
    return { ok: true, addedCount: result.addedCount, skippedCount: result.skippedCount };
  }

  async removeTrackFromPlaylistAt(playlistId, index) {
    const found = this.findEditablePlaylist(playlistId);
    if (!found.ok) {
      return found;
    }
    const trackIds = removeAtIndex(found.playlist.trackIds, index);
    if (trackIds === null) {
      return { ok: false, error: 'That song is no longer in the playlist.' };
    }
    await this.savePlaylist(editPlaylist(found.playlist, { trackIds }, this.nowIso()));
    return { ok: true };
  }

  async movePlaylistTrack(playlistId, fromIndex, toIndex) {
    const found = this.findEditablePlaylist(playlistId);
    if (!found.ok) {
      return found;
    }
    const trackIds = moveItem(found.playlist.trackIds, fromIndex, toIndex);
    if (trackIds === null) {
      return { ok: false, error: 'That song cannot move further.' };
    }
    await this.savePlaylist(editPlaylist(found.playlist, { trackIds }, this.nowIso()));
    return { ok: true };
  }

  /** After POST /playlists was answered: those versions are on the computer now. */
  async markPlaylistsPushed(pushedItems) {
    const updatedPlaylists = markPushed(this.playlists, pushedItems);
    this.playlists = updatedPlaylists;
    await replaceAllPlaylists(updatedPlaylists);
    this.notifyChange();
  }
}
