// Preload script: the only bridge between the sandboxed UI and the main process.
// It must stay CommonJS because sandboxed preloads cannot be ES modules, and it
// cannot require local files, so the channel names are repeated here
// (keep them in sync with IPC_CHANNELS in src/main/ipc.js).
//
// Each function maps to exactly one IPC channel. All of them resolve to
// { ok: true, ... } or { ok: false, error }.

const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = {
  fetchInfo: 'info:fetch',
  enqueueDownload: 'jobs:enqueue',
  cancelJob: 'jobs:cancel',
  retryJob: 'jobs:retry',
  listJobs: 'jobs:list',
  listTracks: 'tracks:list',
  getYtDlpVersion: 'ytdlp:version',
  updateYtDlp: 'ytdlp:update',
  jobUpdated: 'jobs:updated',
  trackAdded: 'tracks:added',
};

// Subscribes to a main -> renderer event and returns a function that unsubscribes.
// The raw IPC event object is not passed on, so the UI never sees Electron internals.
function subscribe(channel, callback) {
  const listener = (event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const desktopApi = {
  /** options: { splitArtistTitle } */
  fetchInfo(url, options) {
    return ipcRenderer.invoke(CHANNELS.fetchInfo, url, options);
  },
  /** options: { title, artist, splitArtistTitle } */
  enqueueDownload(url, options) {
    return ipcRenderer.invoke(CHANNELS.enqueueDownload, url, options);
  },
  cancelJob(jobId) {
    return ipcRenderer.invoke(CHANNELS.cancelJob, jobId);
  },
  retryJob(jobId) {
    return ipcRenderer.invoke(CHANNELS.retryJob, jobId);
  },
  listJobs() {
    return ipcRenderer.invoke(CHANNELS.listJobs);
  },
  listTracks() {
    return ipcRenderer.invoke(CHANNELS.listTracks);
  },
  getYtDlpVersion() {
    return ipcRenderer.invoke(CHANNELS.getYtDlpVersion);
  },
  updateYtDlp() {
    return ipcRenderer.invoke(CHANNELS.updateYtDlp);
  },
  onJobProgress(callback) {
    return subscribe(CHANNELS.jobUpdated, callback);
  },
  onTrackAdded(callback) {
    return subscribe(CHANNELS.trackAdded, callback);
  },
};

contextBridge.exposeInMainWorld('nicplayer', desktopApi);
