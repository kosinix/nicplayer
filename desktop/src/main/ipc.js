// IPC handlers: the only entry points from the UI into the main process.
// Every handler checks its inputs (the renderer is treated as untrusted) and
// returns a plain result object ({ ok: true, ... } or { ok: false, error }),
// so the UI always receives a readable message instead of an exception.

import { ipcMain } from 'electron';
import { fetchVideoInfo } from './ytdlp/fetch-info.js';
import { getYtDlpVersion, updateYtDlp } from './ytdlp/version.js';

export const IPC_CHANNELS = {
  fetchInfo: 'info:fetch',
  enqueueDownload: 'jobs:enqueue',
  cancelJob: 'jobs:cancel',
  retryJob: 'jobs:retry',
  listJobs: 'jobs:list',
  listTracks: 'tracks:list',
  getYtDlpVersion: 'ytdlp:version',
  updateYtDlp: 'ytdlp:update',
  // main -> renderer events
  jobUpdated: 'jobs:updated',
  trackAdded: 'tracks:added',
};

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

export function registerIpcHandlers({ downloadQueue, tracksRepository, getMainWindow }) {
  ipcMain.handle(IPC_CHANNELS.fetchInfo, async (event, url, options) => {
    if (!isNonEmptyString(url)) {
      return { ok: false, error: 'Paste a YouTube link first.' };
    }
    const splitArtistTitle = options?.splitArtistTitle !== false;
    return fetchVideoInfo(url, { splitArtistTitle });
  });

  ipcMain.handle(IPC_CHANNELS.enqueueDownload, (event, url, options) => {
    if (!isNonEmptyString(url)) {
      return { ok: false, error: 'Paste a YouTube link first.' };
    }
    return downloadQueue.enqueue(url, options ?? {});
  });

  ipcMain.handle(IPC_CHANNELS.cancelJob, async (event, jobId) => {
    if (!isNonEmptyString(jobId)) {
      return { ok: false, error: 'No download was specified to cancel.' };
    }
    return downloadQueue.cancel(jobId);
  });

  ipcMain.handle(IPC_CHANNELS.retryJob, (event, jobId) => {
    if (!isNonEmptyString(jobId)) {
      return { ok: false, error: 'No download was specified to retry.' };
    }
    return downloadQueue.retry(jobId);
  });

  ipcMain.handle(IPC_CHANNELS.listJobs, () => {
    return { ok: true, jobs: downloadQueue.listJobs() };
  });

  ipcMain.handle(IPC_CHANNELS.listTracks, () => {
    return { ok: true, tracks: tracksRepository.listActive() };
  });

  ipcMain.handle(IPC_CHANNELS.getYtDlpVersion, () => {
    return getYtDlpVersion();
  });

  ipcMain.handle(IPC_CHANNELS.updateYtDlp, async () => {
    // Windows cannot replace yt-dlp.exe while a download is using it.
    if (downloadQueue.hasRunningJobs()) {
      return { ok: false, error: 'Wait for the current downloads to finish before updating yt-dlp.' };
    }
    return updateYtDlp();
  });

  // Push queue changes to the window as they happen.
  function sendToWindow(channel, payload) {
    const mainWindow = getMainWindow();
    if (mainWindow === null || mainWindow.isDestroyed()) {
      return;
    }
    mainWindow.webContents.send(channel, payload);
  }

  downloadQueue.on('job-updated', (job) => sendToWindow(IPC_CHANNELS.jobUpdated, job));
  downloadQueue.on('track-added', (track) => sendToWindow(IPC_CHANNELS.trackAdded, track));
}
