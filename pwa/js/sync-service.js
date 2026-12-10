// Talking to the computer: pairing, checking its song list, downloading songs.
//
// This is the Phase 4 version: the user picks what to download. Phase 5 turns it
// into the full sync (diff, resume, deletions, playlists both ways, events).
//
// Everything here must be started from a tap in the page: Chrome only shows the
// Local Network Access prompt after a user gesture, and never for a service worker.

import { DesktopRequestError, fetchManifest, fetchTrackArt, fetchTrackAudio, pairWithDesktop } from './desktop-client.js';
import { measureClockOffset } from './clock-offset.js';
import { getSetting, setSetting } from './database.js';
import { queryLocalNetworkPermission } from './local-network-permission.js';
import { deleteTemporaryFiles, saveArtFile, saveAudioFile } from './track-files.js';
import { forgetArtUrl } from './art-urls.js';

/**
 * Turns any error into { kind, message } for the screens. A request that got no
 * answer is checked against the Local Network Access permission, because a
 * blocked permission looks exactly like an unreachable computer to the page.
 */
export async function describeSyncError(error) {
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

/** Keeps the screen on during downloads (the page must stay open for them to continue). */
async function requestScreenWakeLock() {
  if (navigator.wakeLock === undefined) {
    return null;
  }
  try {
    return await navigator.wakeLock.request('screen');
  } catch {
    // Not allowed right now (e.g. battery saver). Downloads still work.
    return null;
  }
}

export class SyncService extends EventTarget {
  /** @param {import('./library-store.js').LibraryStore} store */
  constructor(store) {
    super();
    this.store = store;
    // 'idle' | 'pairing' | 'checking' | 'downloading'
    this.state = 'idle';
    this.progress = null; // { done, total, currentTitle }
    this.lastError = null; // { kind, message }
    this.lastFailures = []; // [{ title, message }] from the last download run
    this.cancelRequested = false;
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

  /** GET /manifest and merge it into the library. Returns true on success. */
  async checkComputer() {
    if (!this.store.isPaired()) {
      this.lastError = { kind: 'unpaired', message: 'This phone is not paired with a computer yet.' };
      this.notifyChange();
      return false;
    }

    this.setState('checking');
    this.lastError = null;
    try {
      await requestPersistentStorage();
      const result = await fetchManifest(this.store.pairing);
      const clockOffsetMs = measureClockOffset(
        result.manifest.serverTime,
        result.requestStartedAtMs,
        result.responseReceivedAtMs,
      );
      await this.store.applyManifest(result.manifest, clockOffsetMs);
      return true;
    } catch (error) {
      this.lastError = await describeSyncError(error);
      return false;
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
   * Downloads songs one at a time. A song that fails is skipped (and listed in
   * lastFailures); losing the computer or the pairing stops the whole run.
   */
  async downloadTracks(trackIds) {
    if (this.isBusy()) {
      return;
    }
    this.setState('downloading');
    this.lastError = null;
    this.lastFailures = [];
    this.cancelRequested = false;

    const wakeLock = await requestScreenWakeLock();
    try {
      await deleteTemporaryFiles();
      for (let index = 0; index < trackIds.length; index += 1) {
        if (this.cancelRequested) {
          break;
        }
        const record = this.store.getRecord(trackIds[index]);
        if (record === null) {
          continue;
        }
        this.progress = { done: index, total: trackIds.length, currentTitle: record.title };
        this.notifyChange();

        const shouldStop = await this.downloadOneTrack(record);
        if (shouldStop) {
          break;
        }
      }
    } finally {
      if (wakeLock !== null) {
        await wakeLock.release().catch(() => {});
      }
      this.progress = null;
      this.cancelRequested = false;
      this.setState('idle');
    }
  }

  /** Returns true when the whole run must stop (computer gone, phone unpaired). */
  async downloadOneTrack(record) {
    const pairing = this.store.pairing;
    try {
      const audioBytes = await fetchTrackAudio(pairing, record.id);
      await saveAudioFile(record.id, audioBytes, record.sha256);

      let savedArt = false;
      if (record.hasArt) {
        savedArt = await this.downloadArt(record);
      }

      // Re-read the record: it may have changed (e.g. liked) while downloading.
      const currentRecord = this.store.getRecord(record.id) ?? record;
      await this.store.updateRecord({
        ...currentRecord,
        savedSha256: record.sha256,
        savedArt,
        savedAt: new Date().toISOString(),
      });
      return false;
    } catch (error) {
      const description = await describeSyncError(error);
      const stopsTheRun = ['unreachable', 'timeout', 'unpaired', 'permission-denied'].includes(description.kind);
      if (stopsTheRun) {
        this.lastError = description;
        return true;
      }
      this.lastFailures.push({ title: record.title, message: description.message });
      return false;
    }
  }

  /** Album art is nice to have: a failure here does not fail the song. */
  async downloadArt(record) {
    try {
      const artBytes = await fetchTrackArt(this.store.pairing, record.id);
      await saveArtFile(record.id, artBytes);
      // An older copy of this art may be on screen as an object URL; make the next look-up read the new file.
      await forgetArtUrl(record.id);
      return true;
    } catch (error) {
      console.warn(`Album art for ${record.id} was not saved:`, error);
      return false;
    }
  }
}
