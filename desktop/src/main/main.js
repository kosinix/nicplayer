// Electron main process entry point: opens the database, starts the download
// queue, registers IPC handlers and opens the window.

import { app, BrowserWindow, dialog } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findMissingBinaries } from './binaries.js';
import { openDatabase } from './database/open-database.js';
import {
  createJobsRepository,
  createSettingsRepository,
  createTracksRepository,
} from './database/repositories.js';
import { registerIpcHandlers } from './ipc.js';
import { DownloadQueue } from './jobs/download-queue.js';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

// The preload must be CommonJS (.cjs): Electron cannot load an ES module
// preload when the renderer is sandboxed.
const preloadPath = path.join(currentDirectory, '..', 'preload', 'preload.cjs');
const rendererHtmlPath = path.join(currentDirectory, '..', 'renderer', 'index.html');

const DEFAULT_MAX_CONCURRENT_JOBS = 3;

let mainWindow = null;

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    backgroundColor: '#111111',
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

  // Defaults: Music\nicplayer and 3 parallel jobs. Both can be changed in Settings later (Phase 2).
  const defaultLibraryDirectory = path.join(app.getPath('music'), 'nicplayer');
  function getLibraryDirectory() {
    return settingsRepository.get('library_directory', defaultLibraryDirectory);
  }
  function getMaxConcurrentJobs() {
    const storedValue = Number(settingsRepository.get('max_concurrent_jobs', DEFAULT_MAX_CONCURRENT_JOBS));
    if (Number.isInteger(storedValue) && storedValue >= 1) {
      return storedValue;
    }
    return DEFAULT_MAX_CONCURRENT_JOBS;
  }

  const downloadQueue = new DownloadQueue({
    jobsRepository,
    tracksRepository,
    getLibraryDirectory,
    getMaxConcurrentJobs,
  });

  registerIpcHandlers({
    downloadQueue,
    tracksRepository,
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
