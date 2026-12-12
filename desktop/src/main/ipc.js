// IPC handlers: the only entry points from the UI into the main process.
// Every handler checks its inputs (the renderer is treated as untrusted) and
// returns a plain result object ({ ok: true, ... } or { ok: false, error }),
// so the UI always receives a readable message instead of an exception.
//
// Keep IPC_CHANNELS in sync with CHANNELS in src/preload/preload.cjs.

import { dialog, ipcMain, shell } from 'electron';
import { fetchVideoInfo } from './ytdlp/fetch-info.js';
import { searchVideos } from './ytdlp/search-videos.js';
import { getAudioStreamUrl } from './ytdlp/stream-url.js';

const RELEASES_PAGE_URL = 'https://github.com/kosinix/nicplayer/releases';

export const IPC_CHANNELS = {
  // Download
  fetchInfo: 'info:fetch',
  searchVideos: 'search:youtube',
  getPreviewStreamUrl: 'search:stream-url',
  enqueueDownload: 'jobs:enqueue',
  cancelJob: 'jobs:cancel',
  retryJob: 'jobs:retry',
  dismissJob: 'jobs:dismiss',
  clearFinishedJobs: 'jobs:clear-finished',
  listJobs: 'jobs:list',
  // Library
  listTracks: 'tracks:list',
  updateTrackTags: 'tracks:update-tags',
  deleteTrack: 'tracks:delete',
  getLibraryStats: 'library:stats',
  // Playlists
  listPlaylists: 'playlists:list',
  getPlaylist: 'playlists:get',
  createPlaylist: 'playlists:create',
  renamePlaylist: 'playlists:rename',
  deletePlaylist: 'playlists:delete',
  addTracksToPlaylist: 'playlists:add-tracks',
  removeTrackFromPlaylist: 'playlists:remove-track',
  moveTrackInPlaylist: 'playlists:move-track',
  // Settings and yt-dlp
  getSettings: 'settings:get',
  chooseLibraryDirectory: 'settings:choose-library-directory',
  setMaxConcurrentJobs: 'settings:set-max-concurrent-jobs',
  setPlayseshSkipRemoves: 'settings:set-playsesh-skip-removes',
  setDownloadFormat: 'settings:set-download-format',
  getYtDlpVersion: 'ytdlp:version',
  updateYtDlp: 'ytdlp:update',
  // App updates (electron-updater)
  getAppUpdateStatus: 'app-update:status',
  checkForAppUpdate: 'app-update:check',
  downloadAppUpdate: 'app-update:download',
  installAppUpdate: 'app-update:install',
  setAutoAppUpdate: 'app-update:set-auto',
  openAppReleasePage: 'app-update:open-release-page',
  // Phone sync (LAN server, pairing, firewall)
  getPhoneSyncStatus: 'phone:status',
  createPairingCode: 'phone:create-pairing-code',
  unpairDevice: 'phone:unpair',
  setLanSettings: 'phone:set-lan-settings',
  retryLanServer: 'phone:retry-server',
  checkFirewall: 'phone:check-firewall',
  addFirewallRule: 'phone:add-firewall-rule',
  // main -> renderer events
  jobUpdated: 'jobs:updated',
  trackAdded: 'tracks:added',
  phoneChanged: 'phone:changed',
  appUpdateStatusChanged: 'app-update:status-changed',
  ytDlpVersionChanged: 'ytdlp:version-changed',
  showView: 'app:show-view',
};

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

export function registerIpcHandlers({
  downloadQueue,
  tracksRepository,
  libraryService,
  playlistService,
  settingsService,
  phoneSyncService,
  phoneChangeListeners,
  ytDlpVersionService,
  ytDlpVersionListeners,
  appUpdater,
  appUpdateListeners,
  getMainWindow,
}) {
  // -------------------------------------------------------------------------
  // Download
  // -------------------------------------------------------------------------

  ipcMain.handle(IPC_CHANNELS.fetchInfo, async (event, url, options) => {
    if (!isNonEmptyString(url)) {
      return { ok: false, error: 'Paste a YouTube link first.' };
    }
    const splitArtistTitle = options?.splitArtistTitle !== false;
    return fetchVideoInfo(url, { splitArtistTitle });
  });

  ipcMain.handle(IPC_CHANNELS.searchVideos, async (event, query) => {
    if (typeof query !== 'string') {
      return { ok: false, error: 'The search must be text.' };
    }
    if (query.trim() === '') {
      return { ok: false, error: 'Type some words to search for.' };
    }
    return searchVideos(query);
  });

  ipcMain.handle(IPC_CHANNELS.getPreviewStreamUrl, async (event, videoId) => {
    return getAudioStreamUrl(videoId);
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

  ipcMain.handle(IPC_CHANNELS.dismissJob, (event, jobId) => {
    if (!isNonEmptyString(jobId)) {
      return { ok: false, error: 'No download was specified to remove.' };
    }
    return downloadQueue.dismiss(jobId);
  });

  ipcMain.handle(IPC_CHANNELS.clearFinishedJobs, () => {
    return downloadQueue.clearFinished();
  });

  ipcMain.handle(IPC_CHANNELS.listJobs, () => {
    return { ok: true, jobs: downloadQueue.listJobs() };
  });

  // -------------------------------------------------------------------------
  // Library
  // -------------------------------------------------------------------------

  ipcMain.handle(IPC_CHANNELS.listTracks, () => {
    return { ok: true, tracks: tracksRepository.listActive() };
  });

  ipcMain.handle(IPC_CHANNELS.updateTrackTags, async (event, trackId, tags) => {
    if (!isNonEmptyString(trackId)) {
      return { ok: false, error: 'No track was specified.' };
    }
    return libraryService.updateTrackTags(trackId, tags);
  });

  ipcMain.handle(IPC_CHANNELS.deleteTrack, async (event, trackId) => {
    if (!isNonEmptyString(trackId)) {
      return { ok: false, error: 'No track was specified.' };
    }
    return libraryService.deleteTrack(trackId);
  });

  ipcMain.handle(IPC_CHANNELS.getLibraryStats, () => {
    return libraryService.getLibraryStats();
  });

  // -------------------------------------------------------------------------
  // Playlists (the service checks every argument)
  // -------------------------------------------------------------------------

  ipcMain.handle(IPC_CHANNELS.listPlaylists, () => {
    return playlistService.listPlaylists();
  });

  ipcMain.handle(IPC_CHANNELS.getPlaylist, (event, playlistId) => {
    return playlistService.getPlaylist(playlistId);
  });

  ipcMain.handle(IPC_CHANNELS.createPlaylist, (event, name) => {
    return playlistService.createPlaylist(name);
  });

  ipcMain.handle(IPC_CHANNELS.renamePlaylist, (event, playlistId, newName) => {
    return playlistService.renamePlaylist(playlistId, newName);
  });

  ipcMain.handle(IPC_CHANNELS.deletePlaylist, (event, playlistId) => {
    return playlistService.deletePlaylist(playlistId);
  });

  ipcMain.handle(IPC_CHANNELS.addTracksToPlaylist, (event, playlistId, trackIds) => {
    return playlistService.addTracks(playlistId, trackIds);
  });

  ipcMain.handle(IPC_CHANNELS.removeTrackFromPlaylist, (event, playlistId, index) => {
    return playlistService.removeTrackAt(playlistId, index);
  });

  ipcMain.handle(IPC_CHANNELS.moveTrackInPlaylist, (event, playlistId, fromIndex, toIndex) => {
    return playlistService.moveTrack(playlistId, fromIndex, toIndex);
  });

  // -------------------------------------------------------------------------
  // Settings and yt-dlp
  // -------------------------------------------------------------------------

  ipcMain.handle(IPC_CHANNELS.getSettings, () => {
    return settingsService.getSettings();
  });

  // The folder picker runs here, in the main process, so the renderer never
  // sends a path of its own choosing.
  ipcMain.handle(IPC_CHANNELS.chooseLibraryDirectory, async () => {
    const mainWindow = getMainWindow();
    const currentDirectory = settingsService.getLibraryDirectory();
    const pickerResult = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose the library folder',
      defaultPath: currentDirectory,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (pickerResult.canceled || pickerResult.filePaths.length === 0) {
      return { ok: false, cancelled: true, error: 'No folder was chosen.' };
    }
    return settingsService.setLibraryDirectory(pickerResult.filePaths[0]);
  });

  ipcMain.handle(IPC_CHANNELS.setMaxConcurrentJobs, (event, value) => {
    const result = settingsService.setMaxConcurrentJobs(value);
    if (result.ok) {
      // A higher limit may let waiting jobs start right away.
      downloadQueue.startWaitingJobs();
    }
    return result;
  });

  ipcMain.handle(IPC_CHANNELS.setPlayseshSkipRemoves, (event, enabled) => {
    return settingsService.setPlayseshSkipRemoves(enabled);
  });

  ipcMain.handle(IPC_CHANNELS.setDownloadFormat, (event, format) => {
    return settingsService.setDownloadFormat(format);
  });

  ipcMain.handle(IPC_CHANNELS.getYtDlpVersion, () => {
    return ytDlpVersionService.getVersion();
  });

  // The service refuses while downloads run (Windows cannot replace yt-dlp.exe
  // while a download is using it) or while another update runs.
  ipcMain.handle(IPC_CHANNELS.updateYtDlp, async () => {
    return ytDlpVersionService.update();
  });

  // -------------------------------------------------------------------------
  // App updates (the updater checks its own state)
  // -------------------------------------------------------------------------

  ipcMain.handle(IPC_CHANNELS.getAppUpdateStatus, () => {
    return { ok: true, status: appUpdater.getStatus() };
  });

  ipcMain.handle(IPC_CHANNELS.checkForAppUpdate, async () => {
    return appUpdater.checkNow();
  });

  ipcMain.handle(IPC_CHANNELS.downloadAppUpdate, () => {
    return appUpdater.downloadNow();
  });

  ipcMain.handle(IPC_CHANNELS.installAppUpdate, () => {
    return appUpdater.installNow();
  });

  ipcMain.handle(IPC_CHANNELS.setAutoAppUpdate, (event, autoUpdate) => {
    return appUpdater.setAutoUpdate(autoUpdate);
  });

  // The address is built here from the updater's own status, so the renderer
  // can never make the app open an address of its choosing.
  ipcMain.handle(IPC_CHANNELS.openAppReleasePage, async () => {
    const status = appUpdater.getStatus();
    let pageUrl = RELEASES_PAGE_URL;
    if (status.newVersion !== null) {
      pageUrl = `${RELEASES_PAGE_URL}/tag/v${encodeURIComponent(status.newVersion)}`;
    }
    await shell.openExternal(pageUrl);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Phone sync (the service checks every argument)
  // -------------------------------------------------------------------------

  ipcMain.handle(IPC_CHANNELS.getPhoneSyncStatus, () => {
    return phoneSyncService.getStatus();
  });

  ipcMain.handle(IPC_CHANNELS.createPairingCode, () => {
    return phoneSyncService.createPairingCode();
  });

  ipcMain.handle(IPC_CHANNELS.unpairDevice, (event, deviceId) => {
    return phoneSyncService.unpairDevice(deviceId);
  });

  ipcMain.handle(IPC_CHANNELS.setLanSettings, (event, changes) => {
    return phoneSyncService.setLanSettings(changes);
  });

  ipcMain.handle(IPC_CHANNELS.retryLanServer, () => {
    return phoneSyncService.retryServer();
  });

  ipcMain.handle(IPC_CHANNELS.checkFirewall, () => {
    return phoneSyncService.checkFirewall();
  });

  ipcMain.handle(IPC_CHANNELS.addFirewallRule, () => {
    return phoneSyncService.addFirewallRule();
  });

  // -------------------------------------------------------------------------
  // Push queue changes to the window as they happen.
  // -------------------------------------------------------------------------

  function sendToWindow(channel, payload) {
    const mainWindow = getMainWindow();
    if (mainWindow === null || mainWindow.isDestroyed()) {
      return;
    }
    mainWindow.webContents.send(channel, payload);
  }

  downloadQueue.on('job-updated', (job) => sendToWindow(IPC_CHANNELS.jobUpdated, job));
  downloadQueue.on('track-added', (track) => sendToWindow(IPC_CHANNELS.trackAdded, track));
  // A phone paired, synced, or sent playlist changes: { type, ... }.
  phoneChangeListeners.push((change) => sendToWindow(IPC_CHANNELS.phoneChanged, change));
  appUpdateListeners.push((status) => sendToWindow(IPC_CHANNELS.appUpdateStatusChanged, status));
  // yt-dlp was updated in the background (after an app update): { version }.
  ytDlpVersionListeners.push((version) => sendToWindow(IPC_CHANNELS.ytDlpVersionChanged, { version }));
}

/** Asks the window to switch to a screen ('settings', ...). */
export function showViewInWindow(mainWindow, viewName) {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send(IPC_CHANNELS.showView, viewName);
}
