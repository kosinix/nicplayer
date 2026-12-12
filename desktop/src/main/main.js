// Electron main process entry point: opens the database, starts the download
// queue, registers the media protocol and IPC handlers, and opens the window.

import { app, BrowserWindow, dialog, Menu, shell } from 'electron';
// electron-updater is CommonJS: its named exports are reached through the default import.
import electronUpdater from 'electron-updater';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAboutBoxOptions, buildAppMenuTemplate } from './app-menu.js';
import { buildTextContextMenuTemplate } from './text-context-menu.js';
import { findMissingBinaries } from './binaries.js';
import { openDatabase } from './database/open-database.js';
import {
  createDevicesRepository,
  createJobsRepository,
  createPlayEventsRepository,
  createPlaylistsRepository,
  createSettingsRepository,
  createTracksRepository,
} from './database/repositories.js';
import { registerIpcHandlers, showViewInWindow } from './ipc.js';
import { DownloadQueue } from './jobs/download-queue.js';
import { createPairingTokenStore } from './lan/device-auth.js';
import { addFirewallRule, buildAddRuleCommand, checkFirewall } from './lan/firewall.js';
import { createLanServer } from './lan/lan-server.js';
import { createPhoneSyncService } from './lan/phone-sync-service.js';
import { createLibraryService } from './library/library-service.js';
import { handleMediaProtocol, registerMediaSchemeAsPrivileged } from './media/media-protocol.js';
import { createPlaylistService } from './playlists/playlist-service.js';
import { createSettingsService } from './settings/settings-service.js';
import { createAppUpdater } from './updates/app-updater.js';
import { getYtDlpVersion, updateYtDlp } from './ytdlp/version.js';
import { createYtDlpVersionService } from './ytdlp/ytdlp-version-service.js';

const { autoUpdater } = electronUpdater;

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

// The preload must be CommonJS (.cjs): Electron cannot load an ES module
// preload when the renderer is sandboxed.
const preloadPath = path.join(currentDirectory, '..', 'preload', 'preload.cjs');
const rendererHtmlPath = path.join(currentDirectory, '..', 'renderer', 'index.html');

// Custom schemes must be registered before the app is ready (Electron rule).
registerMediaSchemeAsPrivileged();

// The data folder (library.db, settings, paired phones) is always
// %APPDATA%\nicplayer-desktop, whether the app runs from the repository or is
// installed. Electron would otherwise name it after the app ("nicplayer" once
// installed, via electron-builder's productName) and the installed app would
// start with an empty library and unpaired phones.
const USER_DATA_FOLDER_NAME = 'nicplayer-desktop';

// For testing only: NICPLAYER_USER_DATA_DIR points the app at a throwaway data
// folder (its own library.db and settings), so tests never touch the real library.
// Must be set before "ready". Normal starts do not set it.
const testUserDataDirectory = process.env.NICPLAYER_USER_DATA_DIR;
const hasTestUserDataDirectory = testUserDataDirectory !== undefined && testUserDataDirectory !== '';
if (hasTestUserDataDirectory) {
  app.setPath('userData', testUserDataDirectory);
} else {
  const normalUserDataDirectory = path.join(app.getPath('appData'), USER_DATA_FOLDER_NAME);
  app.setPath('userData', normalUserDataDirectory);
}

/** What to do about missing binaries: differs between the repository and the installed app. */
function buildMissingBinariesAdvice() {
  if (app.isPackaged) {
    return 'The installation is incomplete. Install nicplayer again.';
  }
  return 'Run "npm run fetch-binaries" in the project folder, then start the app again.';
}

let mainWindow = null;
// Set once the app has started; stopped when the app quits.
let lanServer = null;
// Set once the app has started (the menu's "Check for updates" uses it).
let appUpdater = null;

function showAboutBox() {
  const aboutBoxOptions = buildAboutBoxOptions(app.getVersion());
  if (mainWindow === null) {
    dialog.showMessageBox(aboutBoxOptions);
    return;
  }
  // Attached to the window, so it stays on top of it and blocks it while open.
  dialog.showMessageBox(mainWindow, aboutBoxOptions);
}

function checkForUpdatesFromMenu() {
  showViewInWindow(mainWindow, 'settings');
  if (appUpdater === null) {
    return;
  }
  // The result also arrives in Settings as a status change, so it is not shown here.
  appUpdater.checkNow();
}

function setUpAppMenu() {
  const menuTemplate = buildAppMenuTemplate({ onCheckForUpdates: checkForUpdatesFromMenu, onAbout: showAboutBox });
  const appMenu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(appMenu);
}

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

  // Right-click in a text box: Cut, Copy, Paste, Select all.
  mainWindow.webContents.on('context-menu', (event, params) => {
    const template = buildTextContextMenuTemplate(params);
    if (template === null) {
      return;
    }
    const textMenu = Menu.buildFromTemplate(template);
    textMenu.popup({ window: mainWindow });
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
        buildMissingBinariesAdvice(),
    );
    app.quit();
    return;
  }

  // %APPDATA%\nicplayer-desktop\library.db (see USER_DATA_FOLDER_NAME).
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
    getDownloadFormat: settingsService.getDownloadFormat,
  });

  const libraryService = createLibraryService({
    tracksRepository,
    playlistsRepository,
    moveFileToTrash: (filePath) => shell.trashItem(filePath),
  });
  const playlistService = createPlaylistService({ playlistsRepository, tracksRepository });

  handleMediaProtocol({ tracksRepository });

  // --- LAN server for the phone (Phase 3) ---------------------------------
  const devicesRepository = createDevicesRepository(database);
  const playEventsRepository = createPlayEventsRepository(database);
  const pairingTokens = createPairingTokenStore();

  // The server needs the allowed origin from the phone sync service (a setting),
  // and the service controls the server, so the origin is looked up per request.
  let phoneSyncService = null;
  // Filled in by registerIpcHandlers: tells the window that phone data changed.
  const phoneChangeListeners = [];
  lanServer = createLanServer({
    tracksRepository,
    playlistsRepository,
    devicesRepository,
    playEventsRepository,
    pairingTokens,
    getAllowedOrigin: () => phoneSyncService.getAllowedOrigin(),
    runInTransaction: (work) => database.transaction(work)(),
    getPhoneSettings: settingsService.getPhoneSettings,
    onChange: (change) => {
      for (const listener of phoneChangeListeners) {
        listener(change);
      }
    },
  });
  phoneSyncService = createPhoneSyncService({
    settingsRepository,
    devicesRepository,
    lanServer,
    pairingTokens,
    getNetworkInterfaces: () => os.networkInterfaces(),
    firewall: {
      // The block-rule check looks for rules on this executable (electron.exe in
      // development, the packaged app's exe later).
      check: (port) => checkFirewall({ port, programPath: process.execPath }),
      addRule: (port) => addFirewallRule({ port, programPath: process.execPath }),
      buildCommand: (port) => buildAddRuleCommand(port, process.execPath),
    },
  });
  // A failure (e.g. port in use) is shown on the Phone sync screen; the rest of
  // the app works without the server.
  const serverStartResult = await phoneSyncService.startServer();
  if (!serverStartResult.ok) {
    console.error('[lan]', serverStartResult.error);
  }

  // --- yt-dlp version and app updates ----------------------------------------
  // Filled in by registerIpcHandlers: tell the window about new versions.
  const ytDlpVersionListeners = [];
  const appUpdateListeners = [];
  const ytDlpVersionService = createYtDlpVersionService({
    settingsRepository,
    readVersion: getYtDlpVersion,
    runUpdate: updateYtDlp,
    hasRunningJobs: () => downloadQueue.hasRunningJobs(),
  });
  appUpdater = createAppUpdater({
    autoUpdater,
    isPackaged: app.isPackaged,
    currentVersion: app.getVersion(),
    settingsRepository,
    hasRunningJobs: () => downloadQueue.hasRunningJobs(),
    onStatusChange: (status) => {
      for (const listener of appUpdateListeners) {
        listener(status);
      }
    },
  });

  registerIpcHandlers({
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
    getMainWindow: () => mainWindow,
  });

  setUpAppMenu();
  createMainWindow();

  // Downloads wait until yt-dlp is checked: an app update may have put back an
  // older yt-dlp.exe, and Windows cannot replace it while a download uses it.
  downloadQueue.holdNewJobs();
  await downloadQueue.start();
  appUpdater.start();
  await restoreYtDlpThenStartDownloads({ ytDlpVersionService, ytDlpVersionListeners, downloadQueue });
}

/**
 * After an app update, yt-dlp.exe is the one bundled in the installer, which can be
 * older than the one the user had updated to: update it again (see
 * ytdlp/ytdlp-version-service.js), then let the waiting downloads start.
 */
async function restoreYtDlpThenStartDownloads({ ytDlpVersionService, ytDlpVersionListeners, downloadQueue }) {
  try {
    const restoreResult = await ytDlpVersionService.restoreIfDowngraded();
    if (!restoreResult.ok) {
      console.error('[ytdlp] Could not check the yt-dlp version at startup:', restoreResult.error);
      return;
    }
    if (restoreResult.restored) {
      console.log(`[ytdlp] Updated yt-dlp ${restoreResult.previousVersion} -> ${restoreResult.version} after an app update.`);
      for (const listener of ytDlpVersionListeners) {
        listener(restoreResult.version);
      }
    }
  } finally {
    downloadQueue.releaseHeldJobs();
  }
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

// Close the phone server's port (and any download in progress) on exit.
app.on('will-quit', () => {
  if (lanServer !== null) {
    lanServer.stop();
  }
});

app.on('window-all-closed', () => {
  app.quit();
});
