// Preload script: the only bridge between the sandboxed UI and the main process.
// It must stay CommonJS because sandboxed preloads cannot be ES modules, and it
// cannot require local files, so the channel names are repeated here
// (keep them in sync with IPC_CHANNELS in src/main/ipc.js).
//
// Each function maps to exactly one IPC channel. All of them resolve to
// { ok: true, ... } or { ok: false, error }.

const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = {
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

// Subscribes to a main -> renderer event and returns a function that unsubscribes.
// The raw IPC event object is not passed on, so the UI never sees Electron internals.
function subscribe(channel, callback) {
  const listener = (event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const desktopApi = {
  // --- Download -------------------------------------------------------------

  /** options: { splitArtistTitle } */
  fetchInfo(url, options) {
    return ipcRenderer.invoke(CHANNELS.fetchInfo, url, options);
  },
  /** Searches YouTube. Resolves to { ok, results: [{ videoId, url, title, channel, durationSec, isLive }] }. */
  searchVideos(query) {
    return ipcRenderer.invoke(CHANNELS.searchVideos, query);
  },
  /** The direct audio URL for previewing a search result. Resolves to { ok, streamUrl }. */
  getPreviewStreamUrl(videoId) {
    return ipcRenderer.invoke(CHANNELS.getPreviewStreamUrl, videoId);
  },
  /** options: { title, artist, splitArtistTitle, embedArt, cropArtToSquare, saveArtAsJpg } */
  enqueueDownload(url, options) {
    return ipcRenderer.invoke(CHANNELS.enqueueDownload, url, options);
  },
  cancelJob(jobId) {
    return ipcRenderer.invoke(CHANNELS.cancelJob, jobId);
  },
  retryJob(jobId) {
    return ipcRenderer.invoke(CHANNELS.retryJob, jobId);
  },
  /** Removes one finished, failed or cancelled job from the list. */
  dismissJob(jobId) {
    return ipcRenderer.invoke(CHANNELS.dismissJob, jobId);
  },
  /** Removes all done and cancelled jobs. Resolves to { ok, deletedCount }. */
  clearFinishedJobs() {
    return ipcRenderer.invoke(CHANNELS.clearFinishedJobs);
  },
  listJobs() {
    return ipcRenderer.invoke(CHANNELS.listJobs);
  },

  // --- Library --------------------------------------------------------------

  listTracks() {
    return ipcRenderer.invoke(CHANNELS.listTracks);
  },
  /** tags: { title, artist }. Resolves to { ok, track }. */
  updateTrackTags(trackId, tags) {
    return ipcRenderer.invoke(CHANNELS.updateTrackTags, trackId, tags);
  },
  /** Soft-deletes the track and moves its files to the Recycle Bin. */
  deleteTrack(trackId) {
    return ipcRenderer.invoke(CHANNELS.deleteTrack, trackId);
  },
  /** Resolves to { ok, trackCount, totalBytes }. */
  getLibraryStats() {
    return ipcRenderer.invoke(CHANNELS.getLibraryStats);
  },

  // --- Playlists ------------------------------------------------------------

  playlists: {
    /** Resolves to { ok, playlists: [{ id, name, origin, trackCount, ... }] }. */
    list() {
      return ipcRenderer.invoke(CHANNELS.listPlaylists);
    },
    /** Resolves to { ok, playlist, tracks }. */
    get(playlistId) {
      return ipcRenderer.invoke(CHANNELS.getPlaylist, playlistId);
    },
    create(name) {
      return ipcRenderer.invoke(CHANNELS.createPlaylist, name);
    },
    rename(playlistId, newName) {
      return ipcRenderer.invoke(CHANNELS.renamePlaylist, playlistId, newName);
    },
    delete(playlistId) {
      return ipcRenderer.invoke(CHANNELS.deletePlaylist, playlistId);
    },
    /** Resolves to { ok, addedCount, skippedCount }. */
    addTracks(playlistId, trackIds) {
      return ipcRenderer.invoke(CHANNELS.addTracksToPlaylist, playlistId, trackIds);
    },
    removeTrackAt(playlistId, index) {
      return ipcRenderer.invoke(CHANNELS.removeTrackFromPlaylist, playlistId, index);
    },
    moveTrack(playlistId, fromIndex, toIndex) {
      return ipcRenderer.invoke(CHANNELS.moveTrackInPlaylist, playlistId, fromIndex, toIndex);
    },
  },

  // --- Settings and yt-dlp --------------------------------------------------

  /**
   * Resolves to { ok, settings: { libraryDirectory, maxConcurrentJobs, maxAllowedConcurrentJobs,
   * playseshSkipRemoves, downloadFormat } }.
   */
  getSettings() {
    return ipcRenderer.invoke(CHANNELS.getSettings);
  },
  /** Opens a folder picker. Resolves like getSettings, or { ok: false, cancelled: true }. */
  chooseLibraryDirectory() {
    return ipcRenderer.invoke(CHANNELS.chooseLibraryDirectory);
  },
  setMaxConcurrentJobs(value) {
    return ipcRenderer.invoke(CHANNELS.setMaxConcurrentJobs, value);
  },
  /** true: songs skipped 3-30 s in leave their Playsesh on the phone. Resolves like getSettings. */
  setPlayseshSkipRemoves(enabled) {
    return ipcRenderer.invoke(CHANNELS.setPlayseshSkipRemoves, enabled);
  },
  /** 'm4a' or 'mp3': the format new downloads are saved in. Resolves like getSettings. */
  setDownloadFormat(format) {
    return ipcRenderer.invoke(CHANNELS.setDownloadFormat, format);
  },
  getYtDlpVersion() {
    return ipcRenderer.invoke(CHANNELS.getYtDlpVersion);
  },
  updateYtDlp() {
    return ipcRenderer.invoke(CHANNELS.updateYtDlp);
  },

  // --- App updates ----------------------------------------------------------

  appUpdate: {
    /**
     * Resolves to { ok, status: { state, currentVersion, newVersion, percent, error,
     * lastCheckedAt, autoUpdate } }. state: 'unavailable' | 'idle' | 'checking' |
     * 'up-to-date' | 'available' | 'downloading' | 'ready' | 'error'.
     */
    getStatus() {
      return ipcRenderer.invoke(CHANNELS.getAppUpdateStatus);
    },
    /** Asks GitHub for a newer version. Resolves like getStatus, or { ok: false, error }. */
    check() {
      return ipcRenderer.invoke(CHANNELS.checkForAppUpdate);
    },
    /** Manual mode: downloads the version a check found. */
    download() {
      return ipcRenderer.invoke(CHANNELS.downloadAppUpdate);
    },
    /** Quits, installs the downloaded update and starts the app again. */
    installNow() {
      return ipcRenderer.invoke(CHANNELS.installAppUpdate);
    },
    /** true = check and download by itself; false = only by button. */
    setAutoUpdate(autoUpdate) {
      return ipcRenderer.invoke(CHANNELS.setAutoAppUpdate, autoUpdate);
    },
    /** Opens the new version's GitHub release page in the browser. */
    openReleasePage() {
      return ipcRenderer.invoke(CHANNELS.openAppReleasePage);
    },
  },

  // --- Phone sync -----------------------------------------------------------

  phone: {
    /**
     * Resolves to { ok, status: { server: { status, port, error }, port, lanAddress,
     * lanAddressSource, lanAddressCandidates, addressOverride, pwaUrl, devices, firewallCommand } }.
     */
    getStatus() {
      return ipcRenderer.invoke(CHANNELS.getPhoneSyncStatus);
    },
    /** Resolves to { ok, pairingUrl, qrCodeDataUrl, hostAndPort, expiresAt, lifetimeMinutes }. */
    createPairingCode() {
      return ipcRenderer.invoke(CHANNELS.createPairingCode);
    },
    unpairDevice(deviceId) {
      return ipcRenderer.invoke(CHANNELS.unpairDevice, deviceId);
    },
    /** changes: { port?, addressOverride?, pwaUrl? }. Resolves like getStatus. */
    setLanSettings(changes) {
      return ipcRenderer.invoke(CHANNELS.setLanSettings, changes);
    },
    /** Tries to start the server again. Resolves like getStatus. */
    retryServer() {
      return ipcRenderer.invoke(CHANNELS.retryLanServer);
    },
    /** Resolves to { ok, state: 'ok'|'missing'|'disabled'|'wrong-port'|'not-private'|'blocked', message }. */
    checkFirewall() {
      return ipcRenderer.invoke(CHANNELS.checkFirewall);
    },
    /** Shows a Windows permission prompt. Resolves like checkFirewall, or { ok: false, cancelled }. */
    addFirewallRule() {
      return ipcRenderer.invoke(CHANNELS.addFirewallRule);
    },
  },

  // --- Events ---------------------------------------------------------------

  onJobProgress(callback) {
    return subscribe(CHANNELS.jobUpdated, callback);
  },
  onTrackAdded(callback) {
    return subscribe(CHANNELS.trackAdded, callback);
  },
  /** callback({ type: 'device-paired' | 'device-seen' | 'playlists-changed', ... }) */
  onPhoneChanged(callback) {
    return subscribe(CHANNELS.phoneChanged, callback);
  },
  /** callback(status): same shape as appUpdate.getStatus().status */
  onAppUpdateStatus(callback) {
    return subscribe(CHANNELS.appUpdateStatusChanged, callback);
  },
  /** callback({ version }): yt-dlp was updated in the background. */
  onYtDlpVersionChanged(callback) {
    return subscribe(CHANNELS.ytDlpVersionChanged, callback);
  },
  /** callback(viewName): the main process asks to show a screen (the menu). */
  onShowView(callback) {
    return subscribe(CHANNELS.showView, callback);
  },
};

contextBridge.exposeInMainWorld('nicplayer', desktopApi);
