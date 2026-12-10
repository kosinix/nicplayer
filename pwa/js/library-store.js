// The app's state: the pairing and the track records, kept in memory and in
// IndexedDB. Screens read from here and listen for its "change" event.

import {
  addPendingEvent,
  clearTracks,
  getAllTracks,
  getSetting,
  putTrack,
  putTracks,
  setSetting,
} from './database.js';
import { correctedNowIso } from './clock-offset.js';
import { listSavedTracks, listTracksToDownload, mergeManifestTracks } from './library-records.js';
import { deleteAllTrackFiles, deleteTrackFiles } from './track-files.js';
import { forgetArtUrl } from './art-urls.js';

export class LibraryStore extends EventTarget {
  constructor() {
    super();
    this.records = [];
    this.pairing = null;
    this.clockOffsetMs = null;
    this.lastManifestAt = null;
  }

  notifyChange() {
    this.dispatchEvent(new Event('change'));
  }

  async load() {
    this.records = await getAllTracks();
    this.pairing = await getSetting('pairing');
    this.clockOffsetMs = await getSetting('clockOffsetMs');
    this.lastManifestAt = await getSetting('lastManifestAt');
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

  savedTracks() {
    return listSavedTracks(this.records);
  }

  tracksToDownload() {
    return listTracksToDownload(this.records);
  }

  /** The current time on the computer's clock (for events and, later, playlists). */
  nowIso() {
    return correctedNowIso(this.clockOffsetMs);
  }

  /**
   * Stores a new pairing. Pairing with a DIFFERENT computer removes the songs of
   * the old one: their IDs and files belong to that computer's library.
   */
  async setPairing(pairing) {
    const previousPairing = this.pairing;
    const isDifferentComputer = previousPairing !== null && previousPairing.host !== pairing.host;
    if (isDifferentComputer) {
      await deleteAllTrackFiles();
      await clearTracks();
      this.records = [];
      this.lastManifestAt = null;
      await setSetting('lastManifestAt', null);
    }
    await setSetting('pairing', pairing);
    this.pairing = pairing;
    this.notifyChange();
  }

  /** Called after a successful GET /manifest. */
  async applyManifest(manifest, clockOffsetMs) {
    const mergedRecords = mergeManifestTracks(this.records, manifest.tracks);
    await putTracks(mergedRecords);
    this.records = mergedRecords;

    const fetchedAt = new Date().toISOString();
    await setSetting('lastManifestAt', fetchedAt);
    this.lastManifestAt = fetchedAt;

    if (clockOffsetMs !== null) {
      await setSetting('clockOffsetMs', clockOffsetMs);
      this.clockOffsetMs = clockOffsetMs;
    }
    this.notifyChange();
  }

  /** Replaces one record (after a download, a like, ...). */
  async updateRecord(updatedRecord) {
    await putTrack(updatedRecord);
    this.records = this.records.map((record) => {
      if (record.id === updatedRecord.id) {
        return updatedRecord;
      }
      return record;
    });
    this.notifyChange();
  }

  /** Deletes the song's files from this phone (the computer keeps it). */
  async removeFromPhone(trackId) {
    const record = this.getRecord(trackId);
    if (record === null) {
      return;
    }
    await deleteTrackFiles(trackId);
    await forgetArtUrl(trackId);
    await this.updateRecord({ ...record, savedSha256: null, savedArt: false, savedAt: null });
  }

  /** Like / unlike. Liking also queues a "like" event for the computer. */
  async toggleLiked(trackId) {
    const record = this.getRecord(trackId);
    if (record === null) {
      return;
    }
    const isNowLiked = !record.liked;
    await this.updateRecord({ ...record, liked: isNowLiked });
    if (isNowLiked) {
      await this.recordEvent(trackId, 'like');
    }
  }

  /** Queues a play/skip/complete/like event; Phase 5's sync sends them to the computer. */
  async recordEvent(trackId, eventName) {
    await addPendingEvent({ trackId, event: eventName, at: this.nowIso() });
  }
}
