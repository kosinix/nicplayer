// Electron main process entry point: opens the database, starts the download
// queue, registers the media protocol and IPC handlers, and opens the window.

import { app, BrowserWindow, dialog, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findMissingBinaries } from './binaries.js';
import { openDatabase } from './database/open-database.js';
import {
  createJobsRepository,
  createPlaylistsRepository,
  createSettingsRepository,
  createTracksRepository,
} from './database/repositories.js';
import { registerIpcHandlers } from './ipc.js';
import { DownloadQueue } from './jobs/download-queue.js';
import { createLibraryService } from './library/library-service.js';
import { handleMediaProtocol, registerMediaSchemeAsPrivileged } from './media/media-protocol.js';
import { createPlaylistService } from './playlists/playlist-service.js';
import { createSettingsService } from './settings/settings-service.js';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

// The preload must be CommonJS (.cjs): Electron cannot load an ES module
// preload when the renderer is sandboxed.
const preloadPath = path.join(currentDirectory, '..', 'preload', 'preload.cjs');
const rendererHtmlPath = path.join(currentDirectory, '..', 'renderer', 'index.html');

// Custom schemes must be registered before the app is ready (Electron rule).
registerMediaSchemeAsPrivileged();

// For testing only: NICPLAYER_USER_DATA_DIR points the app at a throwaway data
// folder (its own library.db and settings), so tests never touch the real library.
// Must be set before "ready". Normal starts do not set it.
const testUserDataDirectory = process.env.NICPLAYER_USER_DATA_DIR;
if (testUserDataDirectory !== undefined && testUserDataDirectory !== '') {
  app.setPath('userData', testUserDataDirectory);
}

let mainWindow = null;

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#121316',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadFile(rendererHtmlPath);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

async function startApplication() {
  const missingBinaries = findMissingBinaries();
  if (missingBinaries.length > 0) {
    dialog.showErrorBox(
      'Missing programs',
      `These bundled programs were not found:\n\n${missingBinaries.join('\n')}\n\n` +
        'Run "npm run fetch-binaries" in the project folder, then start the app again.',
    );
    app.quit();
    return;
  }

  // %APPDATA%\nicplayer-desktop\library.db (the folder name comes from package.json "name").
  const databasePath = path.join(app.getPath('userData'), 'library.db');
  const database = openDatabase(databasePath);

  const settingsRepository = createSettingsRepository(database);
  const jobsRepository = createJobsRepository(database);
  const tracksRepository = createTracksRepository(database);
  const playlistsRepository = createPlaylistsRepository(database);

  // The settings service needs to ask the queue whether jobs are running, and the
  // queue needs the settings, so the queue is looked up when the question is asked.
  let downloadQueue = null;
  const settingsService = createSettingsService({
    settingsRepository,
    // Default: Music\nicplayer.
    defaultLibraryDirectory: path.join(app.getPath('music'), 'nicplayer'),
    hasRunningJobs: () => downloadQueue !== null && downloadQueue.hasRunningJobs(),
  });

  downloadQueue = new DownloadQueue({
    jobsRepository,
    tracksRepository,
    getLibraryDirectory: settingsService.getLibraryDirectory,
    getMaxConcurrentJobs: settingsService.getMaxConcurrentJobs,
  });

  const libraryService = createLibraryService({
    tracksRepository,
    playlistsRepository,
    moveFileToTrash: (filePath) => shell.trashItem(filePath),
  });
  const playlistService = createPlaylistService({ playlistsRepository, tracksRepository });

  handleMediaProtocol({ tracksRepository });

  registerIpcHandlers({
    downloadQueue,
    tracksRepository,
    libraryService,
    playlistService,
    settingsService,
    getMainWindow: () => mainWindow,
  });

  createMainWindow();
  await downloadQueue.start();
}

// Do NOT use a top-level `await app.whenReady()` here. With an ES module entry
// point, Electron waits for the module (including its top-level awaits) to finish
// loading before it emits "ready", so awaiting "ready" at the top level never
// resolves and the app hangs with no window. Verified on Electron 45.7.0.
app.whenReady().then(async () => {
  try {
    await startApplication();
  } catch (error) {
    dialog.showErrorBox('nicplayer could not start', error.stack ?? String(error));
    app.quit();
  }
});

app.on('activate', () => {
  const openWindowCount = BrowserWindow.getAllWindows().length;
  if (openWindowCount === 0) {
    createMainWindow();
  }
});

app.on('window-all-closed', () => {
  app.quit();
});
