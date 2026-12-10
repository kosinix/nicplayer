// Talking to the computer: pairing, and "Sync now" (docs/handoff.md section 7.3).
//
// Sync now, in this order:
//   1. send     plays/likes (POST /events) and playlist edits (POST /playlists),
//               so the computer has them before it answers with its versions
//   2. check    GET /manifest: songs and playlists, merged into the phone's
//   3. remove   files of songs deleted on the computer (setting, default on);
//               the song playing right now keeps its file until a later sync
//   4. download new and changed songs, one at a time, resumable
//
// A lost connection (or a lost pairing) stops the whole sync: everything done so
// far is kept and the next sync continues. A problem with one song or one batch
// is listed and the sync goes on.
//
// Everything here must be started from the page (a tap, or the app opening with
// the permission already granted): Chrome's Local Network Access never covers a
// service worker, and shows its prompt only after a user gesture.

import {
  DesktopRequestError,
  fetchManifest,
  fetchTrackArt,
  openTrackAudio,
  pairWithDesktop,
  sendEvents,
  sendPlaylists,
} from './desktop-client.js';
import { measureClockOffset } from './clock-offset.js';
import { deletePendingEvents, getSetting, readPendingEvents, setSetting } from './database.js';
import { queryLocalNetworkPermission } from './local-network-permission.js';
import {
  PhoneStorageFullError,
  deletePartialAudio,
  deleteTemporaryFiles,
  finishPartialAudio,
  getPartialAudioSize,
  saveArtFile,
  streamIntoPartialAudio,
} from './track-files.js';
import { forgetArtUrl } from './art-urls.js';
import { chooseDownloadStart, interpretDownloadResponse } from './resume-download.js';
import { MAX_EVENTS_PER_REQUEST, MAX_PLAYLISTS_PER_REQUEST, planDeletions, splitIntoBatches } from './sync-plan.js';
import { playlistsToPush } from './playlist-records.js';
import { listTracksMissingArt } from './library-records.js';

// Error kinds after which nothing else can work in this sync.
const KINDS_THAT_STOP_THE_SYNC = ['unreachable', 'timeout', 'unpaired', 'permission-denied', 'storage-full'];

// The progress bar is redrawn at most this often while bytes arrive.
const PROGRESS_REDRAW_INTERVAL_MS = 250;

/**
 * Turns any error into { kind, message } for the screens. A request that got no
 * answer is checked against the Local Network Access permission, because a
 * blocked permission looks exactly like an unreachable computer to the page.
 */
export async function describeSyncError(error) {
  if (error instanceof PhoneStorageFullError) {
    return { kind: 'storage-full', message: error.message };
  }
  if (!(error instanceof DesktopRequestError)) {
    return { kind: 'other', message: error.message };
  }
  if (error.kind === 'unreachable') {
    const permission = await queryLocalNetworkPermission();
    if (permission.state === 'denied') {
      return {
        kind: 'permission-denied',
        message: 'Chrome is blocking this app from reaching devices on your Wi-Fi (Local network access is off).',
      };
    }
  }
  return { kind: error.kind, message: error.message };
}

function stopsTheSync(description) {
  return KINDS_THAT_STOP_THE_SYNC.includes(description.kind);
}

/** Asks the browser not to clear our songs when the phone runs low on space (once). */
async function requestPersistentStorage() {
  const alreadyAsked = await getSetting('storagePersisted', null);
  if (alreadyAsked === true) {
    return;
  }
  if (typeof navigator.storage?.persist !== 'function') {
    return;
  }
  const granted = await navigator.storage.persist();
  await setSetting('storagePersisted', granted);
}

/** Keeps the screen on during a sync (the page must stay open for it to continue). */
async function requestScreenWakeLock() {
  if (navigator.wakeLock === undefined) {
    return null;
  }
  try {
    return await navigator.wakeLock.request('screen');
  } catch {
    // Not allowed right now (e.g. battery saver). The sync still works.
    return null;
  }
}

function songWord(count) {
  if (count === 1) {
    return 'song';
  }
  return 'songs';
}

/** What the last sync did, for the Sync screen. */
function emptySyncSummary() {
  return {
    sentEventCount: 0,
    sentPlaylistCount: 0,
    downloadedCount: 0,
    removedCount: 0,
    postponedCount: 0,
    notes: [], // short sentences about things worth knowing (not errors)
  };
}

export class SyncService extends EventTarget {
  /**
   * @param {import('./library-store.js').LibraryStore} store
   * @param {object} player  the parts of the Player the sync needs
   * @param {() => string|null} player.currentTrackId   the song playing right now (null when paused)
   * @param {(trackId: string) => Promise<void>} player.removeTrack  takes a song out of the queue
   */
  constructor(store, player) {
    super();
    this.store = store;
    this.player = player;
    // 'idle' | 'pairing' | 'checking' | 'syncing'
    this.state = 'idle';
    // While syncing: 'sending' | 'checking' | 'removing' | 'downloading'
    this.step = null;
    // While downloading: { done, total, currentTitle, bytesDone, bytesTotal }
    this.progress = null;
    this.lastError = null; // { kind, message } that stopped the last sync
    this.lastFailures = []; // [{ title, message }] songs or batches that failed
    this.summary = null; // emptySyncSummary() of the last sync
    this.cancelRequested = false;
    this.lastProgressRedrawMs = 0;
  }

  notifyChange() {
    this.dispatchEvent(new Event('change'));
  }

  isBusy() {
    return this.state !== 'idle';
  }

  setState(state) {
    this.state = state;
    this.notifyChange();
  }

  setStep(step) {
    this.step = step;
    this.notifyChange();
  }

  /** POST /pair, then store the pairing. Returns true on success (else see lastError). */
  async pair(host, token, deviceName) {
    this.setState('pairing');
    this.lastError = null;
    try {
      const { deviceId, deviceKey } = await pairWithDesktop(host, token, deviceName);
      await this.store.setPairing({
        host,
        deviceId,
        deviceKey,
        deviceName,
        pairedAt: new Date().toISOString(),
      });
      return true;
    } catch (error) {
      this.lastError = await describeSyncError(error);
      return false;
    } finally {
      this.setState('idle');
    }
  }

  /** GET /manifest and merge it into the library (songs, playlists, clock offset). */
  async fetchAndApplyManifest() {
    const result = await fetchManifest(this.store.pairing);
    const clockOffsetMs = measureClockOffset(
      result.manifest.serverTime,
      result.requestStartedAtMs,
      result.responseReceivedAtMs,
    );
    await this.store.applyManifest(result.manifest, clockOffsetMs);
  }

  /**
   * A quiet look at the computer's song list when the app opens, so the Library
   * can show "N new songs · Sync now". Only when Local Network Access is already
   * granted (no prompt without a tap); any failure is silently ignored.
   */
  async checkQuietly() {
    if (!this.store.isPaired()) {
      return;
    }
    if (this.isBusy()) {
      return;
    }
    const permission = await queryLocalNetworkPermission();
    if (permission.state !== 'granted') {
      return;
    }

    this.setState('checking');
    try {
      await this.fetchAndApplyManifest();
    } catch (error) {
      console.info('Quiet check of the computer did not work (fine when away from home):', error.message);
    } finally {
      this.setState('idle');
    }
  }

  /** Stops after the song that is downloading now. */
  cancelDownloads() {
    this.cancelRequested = true;
    this.notifyChange();
  }

  /**
   * The whole sync. Returns true when it finished without a stopping error
   * (individual failures are in lastFailures).
   */
  async syncNow() {
    if (this.isBusy()) {
      return false;
    }
    if (!this.store.isPaired()) {
      this.lastError = { kind: 'unpaired', message: 'This phone is not paired with a computer yet.' };
      this.notifyChange();
      return false;
    }

    this.setState('syncing');
    this.lastError = null;
    this.lastFailures = [];
    this.summary = emptySyncSummary();
    this.cancelRequested = false;

    const wakeLock = await requestScreenWakeLock();
    try {
      await requestPersistentStorage();

      this.setStep('sending');
      await this.runPartOfSync('Plays and likes', () => this.sendPendingEvents());
      await this.runPartOfSync('Playlists', () => this.sendPlaylistEdits());

      this.setStep('checking');
      await this.fetchAndApplyManifest();

      this.setStep('removing');
      await this.removeSongsDeletedOnComputer();

      this.setStep('downloading');
      const trackIds = this.store.tracksToDownload().map((record) => record.id);
      await this.downloadTrackList(trackIds);
      await this.downloadMissingArt();

      await this.store.setLastSyncAt(new Date().toISOString());
      return true;
    } catch (error) {
      this.lastError = await describeSyncError(error);
      return false;
    } finally {
      if (wakeLock !== null) {
        await wakeLock.release().catch(() => {});
      }
      this.step = null;
      this.progress = null;
      this.cancelRequested = false;
      this.setState('idle');
    }
  }

  /**
   * Downloads chosen songs only ("Download to phone" on a song kept off the phone).
   * Returns true when it finished without a stopping error.
   */
  async downloadSongs(trackIds) {
    if (this.isBusy()) {
      return false;
    }
    this.setState('syncing');
    this.lastError = null;
    this.lastFailures = [];
    this.summary = emptySyncSummary();
    this.cancelRequested = false;

    const wakeLock = await requestScreenWakeLock();
    try {
      this.setStep('downloading');
      await this.downloadTrackList(trackIds);
      return true;
    } catch (error) {
      this.lastError = await describeSyncError(error);
      return false;
    } finally {
      if (wakeLock !== null) {
        await wakeLock.release().catch(() => {});
      }
      this.step = null;
      this.progress = null;
      this.cancelRequested = false;
      this.setState('idle');
    }
  }

  /**
   * Runs one part of the sync. A connection problem is thrown on (it stops the
   * sync); any other problem is listed and the sync goes on.
   */
  async runPartOfSync(label, work) {
    try {
      await work();
    } catch (error) {
      const description = await describeSyncError(error);
      if (stopsTheSync(description)) {
        throw error;
      }
      this.lastFailures.push({ title: label, message: description.message });
    }
  }

  // -------------------------------------------------------------------------
  // 1. Send
  // -------------------------------------------------------------------------

  /** POST /events in batches; each batch is deleted from the phone once the computer has it. */
  async sendPendingEvents() {
    while (true) {
      const { keys, events } = await readPendingEvents(MAX_EVENTS_PER_REQUEST);
      if (keys.length === 0) {
        return;
      }
      await sendEvents(this.store.pairing, events);
      await deletePendingEvents(keys);
      this.summary.sentEventCount += keys.length;
      this.notifyChange();

      const wasLastBatch = keys.length < MAX_EVENTS_PER_REQUEST;
      if (wasLastBatch) {
        return;
      }
    }
  }

  /** POST /playlists with every playlist changed on the phone. */
  async sendPlaylistEdits() {
    const items = playlistsToPush(this.store.playlists);
    const batches = splitIntoBatches(items, MAX_PLAYLISTS_PER_REQUEST);

    let keptComputerVersionCount = 0;
    let droppedTrackCount = 0;
    for (const batch of batches) {
      const results = await sendPlaylists(this.store.pairing, batch);
      await this.store.markPlaylistsPushed(batch);
      this.summary.sentPlaylistCount += batch.length;

      for (const result of results) {
        if (result.outcome === 'kept-computer-version') {
          keptComputerVersionCount += 1;
        }
        if (typeof result.droppedTrackCount === 'number') {
          droppedTrackCount += result.droppedTrackCount;
        }
      }
    }

    if (keptComputerVersionCount > 0) {
      this.summary.notes.push(
        `${keptComputerVersionCount} playlist ${keptComputerVersionCount === 1 ? 'edit was' : 'edits were'} older than the computer's version, so the computer's version was kept.`,
      );
    }
    if (droppedTrackCount > 0) {
      this.summary.notes.push(
        `${droppedTrackCount} ${songWord(droppedTrackCount)} in your playlists no longer exist on the computer and were left out.`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 3. Remove
  // -------------------------------------------------------------------------

  async removeSongsDeletedOnComputer() {
    const plan = planDeletions(this.store.records, {
      removeDeletedSongs: this.store.removeDeletedSongs,
      currentlyPlayingId: this.player.currentTrackId(),
    });

    for (const trackId of plan.idsToDelete) {
      // Not the song playing now, but it may be waiting in the queue.
      await this.player.removeTrack(trackId);
      await this.store.deleteFilesOfDeletedSong(trackId);
      this.summary.removedCount += 1;
    }

    this.summary.postponedCount = plan.idsPostponed.length;
    if (plan.idsPostponed.length > 0) {
      this.summary.notes.push('The song playing now was deleted on the computer. It will be removed at the next sync.');
    }
  }

  // -------------------------------------------------------------------------
  // 4. Download
  // -------------------------------------------------------------------------

  /** Downloads songs one at a time. Throws when the whole sync must stop. */
  async downloadTrackList(trackIds) {
    // Half downloads of songs still to download are kept, to be continued.
    const resumableIds = new Set();
    for (const trackId of trackIds) {
      const record = this.store.getRecord(trackId);
      if (record !== null && record.partialSha256 === record.sha256) {
        resumableIds.add(trackId);
      }
    }
    await deleteTemporaryFiles(resumableIds);

    for (let index = 0; index < trackIds.length; index += 1) {
      if (this.cancelRequested) {
        break;
      }
      const record = this.store.getRecord(trackIds[index]);
      if (record === null) {
        continue;
      }
      this.progress = {
        done: index,
        total: trackIds.length,
        currentTitle: record.title,
        bytesDone: 0,
        bytesTotal: record.size,
      };
      this.notifyChange();

      await this.downloadOneTrack(record);
    }
  }

  /** Throttled redraw while bytes arrive. */
  reportBytes(bytesDone) {
    if (this.progress === null) {
      return;
    }
    this.progress.bytesDone = bytesDone;
    const nowMs = Date.now();
    if (nowMs - this.lastProgressRedrawMs >= PROGRESS_REDRAW_INTERVAL_MS) {
      this.lastProgressRedrawMs = nowMs;
      this.notifyChange();
    }
  }

  /** Downloads one song. A failure of this song only is listed; a stopping error is thrown. */
  async downloadOneTrack(record) {
    try {
      await this.downloadAudio(record);

      // The MP3 is checked and in place: record it now, so losing the connection
      // during the art download does not throw the song away. Missing art is
      // fetched by a later sync (downloadMissingArt).
      await this.store.changeRecord(record.id, {
        savedSha256: record.sha256,
        savedArt: false,
        savedAt: new Date().toISOString(),
        partialSha256: null,
      });
      this.summary.downloadedCount += 1;

      if (record.hasArt) {
        const savedArt = await this.downloadArt(record);
        await this.store.changeRecord(record.id, { savedArt });
      }
    } catch (error) {
      const description = await describeSyncError(error);
      if (stopsTheSync(description)) {
        throw error;
      }
      this.lastFailures.push({ title: record.title, message: description.message });
    }
  }

  /** MP3 into tracks/<id>.mp3.partial (continuing a half download when possible), checked, renamed. */
  async downloadAudio(record) {
    if (typeof record.size !== 'number') {
      throw new Error('The computer did not say how big this song is.');
    }

    const partialSize = await getPartialAudioSize(record.id);
    const start = chooseDownloadStart({
      partialSize,
      partialSha256: record.partialSha256,
      expectedSha256: record.sha256,
      expectedSize: record.size,
    });
    if (start.discardPartial) {
      await deletePartialAudio(record.id);
    }
    // From now on, a partial file on disk belongs to this version of the song.
    await this.store.changeRecord(record.id, { partialSha256: record.sha256 });

    let requestedStart = start.startAt;
    let download = await openTrackAudio(this.store.pairing, record.id, requestedStart);
    let decision = interpretDownloadResponse({
      requestedStart,
      status: download.status,
      contentRange: download.contentRange,
      expectedSize: record.size,
    });

    if (decision.mode === 'restart') {
      console.info(`Starting ${record.id} again from the beginning: ${decision.reason}.`);
      await download.cancel();
      await deletePartialAudio(record.id);
      requestedStart = 0;
      download = await openTrackAudio(this.store.pairing, record.id, requestedStart);
      decision = interpretDownloadResponse({
        requestedStart,
        status: download.status,
        contentRange: download.contentRange,
        expectedSize: record.size,
      });
      if (decision.mode === 'restart') {
        await download.cancel();
        throw new Error(`The song could not be downloaded: ${decision.reason}.`);
      }
    }

    await streamIntoPartialAudio(record.id, {
      mode: decision.mode,
      readChunk: download.readChunk,
      onProgress: (bytesDone) => this.reportBytes(bytesDone),
    });

    try {
      await finishPartialAudio(record.id, record.sha256, record.size);
    } catch (error) {
      // The damaged partial file was deleted; the next try starts from zero.
      await this.store.changeRecord(record.id, { partialSha256: null });
      throw error;
    }
  }

  /** Album art of saved songs whose art did not arrive last time. */
  async downloadMissingArt() {
    const records = listTracksMissingArt(this.store.records);
    for (const record of records) {
      if (this.cancelRequested) {
        return;
      }
      const savedArt = await this.downloadArt(record);
      if (savedArt) {
        await this.store.changeRecord(record.id, { savedArt: true });
      }
    }
  }

  /** Album art is nice to have: a failure here does not fail the song (a lost connection still stops the sync). */
  async downloadArt(record) {
    try {
      const artBytes = await fetchTrackArt(this.store.pairing, record.id);
      await saveArtFile(record.id, artBytes);
      // An older copy of this art may be on screen as an object URL; make the next look-up read the new file.
      await forgetArtUrl(record.id);
      return true;
    } catch (error) {
      const description = await describeSyncError(error);
      if (stopsTheSync(description)) {
        throw error;
      }
      console.warn(`Album art for ${record.id} was not saved:`, error);
      return false;
    }
  }
}
