// Entry point of the UI. Runs sandboxed: it can only reach the main process
// through window.nicplayer (src/preload/preload.cjs).
//
// Builds the shared pieces (player, library store, toasts), the sidebar, the
// player bar, the status bar and the five screens, then shows the Download screen.
// Every screen is created once and kept, so switching screens keeps scroll
// position, search text and so on.

import { AppUpdateStore } from './app-update-store.js';
import { LibraryStore } from './library-store.js';
import { PhoneStatusStore } from './phone-status-store.js';
import { Player } from './player.js';
import { createPlayerBar } from './player-bar.js';
import { createSidebar } from './sidebar.js';
import { createStatusBar } from './status-bar.js';
import { createToaster } from './toast.js';
import { createDownloadView } from './views/download-view.js';
import { createLibraryView } from './views/library-view.js';
import { createPhoneSyncView } from './views/phone-sync-view.js';
import { createPlaylistsView } from './views/playlists-view.js';
import { createSettingsView } from './views/settings-view.js';

const api = window.nicplayer;

const toast = createToaster(document.getElementById('toast-area'));
const player = new Player();

// While audio is actually playing (not paused), <html> carries .audio-is-playing:
// the CSS animates the equalizer icon of the current song only then.
player.addEventListener('statechange', () => {
  document.documentElement.classList.toggle('audio-is-playing', player.isPlaying);
});

const library = new LibraryStore(api);
const phoneStatus = new PhoneStatusStore(api);
const appUpdates = new AppUpdateStore(api);
// App-wide events, e.g. 'playlists-changed'.
const events = new EventTarget();

const viewContainer = document.getElementById('view-container');
const views = new Map();
let activeViewName = null;

/** Lets the view being left stop what only makes sense on screen (e.g. a preview). */
function notifyViewHidden(nextViewName) {
  if (activeViewName === nextViewName) {
    return;
  }
  const previousView = views.get(activeViewName);
  if (previousView === undefined) {
    return;
  }
  if (typeof previousView.onHide !== 'function') {
    return;
  }
  previousView.onHide();
}

function navigate(viewName) {
  const view = views.get(viewName);
  if (view === undefined) {
    return;
  }
  notifyViewHidden(viewName);
  for (const [name, otherView] of views) {
    otherView.element.hidden = name !== viewName;
  }
  activeViewName = viewName;
  sidebar.setActiveView(viewName);
  viewContainer.scrollTop = 0;
  view.onShow();
}

// "Check for update" exists in the sidebar and in Settings; both use this.
async function checkForYtDlpUpdate() {
  const result = await api.updateYtDlp();
  if (result.ok) {
    sidebar.showYtDlpVersion(`yt-dlp ${result.version}`);
    toast.info(`yt-dlp is up to date (${result.version}).`);
  }
  return result;
}

// The sidebar badge: "Restart to update" installs at once; "Version X available"
// (manual mode) opens Settings, where the Download button is.
async function onAppUpdateBadge() {
  const status = appUpdates.status;
  if (status === null) {
    return;
  }
  if (status.state !== 'ready') {
    navigate('settings');
    return;
  }
  const result = await api.appUpdate.installNow();
  if (!result.ok) {
    toast.error(result.error);
  }
}

const context = { api, player, library, phoneStatus, appUpdates, toast, events, navigate, checkForYtDlpUpdate };

const sidebar = createSidebar(document.getElementById('sidebar'), {
  onNavigate: navigate,
  onCheckForUpdate: checkForYtDlpUpdate,
  onAppUpdateBadge,
});
appUpdates.addEventListener('change', () => {
  sidebar.showAppUpdateStatus(appUpdates.status);
});
createPlayerBar(document.getElementById('player-bar'), player, { toast });
createStatusBar(document.getElementById('status-bar'), { api, library, phoneStatus });

views.set('download', createDownloadView(context));
views.set('library', createLibraryView(context));
views.set('playlists', createPlaylistsView(context));
views.set('phone', createPhoneSyncView(context));
views.set('settings', createSettingsView(context));
for (const view of views.values()) {
  view.element.hidden = true;
  viewContainer.append(view.element);
}

// ---------------------------------------------------------------------------
// Keyboard and clipboard
// ---------------------------------------------------------------------------

function isTypingTarget(target) {
  if (target instanceof HTMLInputElement) {
    const nonTextTypes = ['checkbox', 'range', 'button', 'radio'];
    return !nonTextTypes.includes(target.type);
  }
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

// Ctrl+V anywhere outside a text box: open the Download screen with the link.
document.addEventListener('paste', (event) => {
  if (isTypingTarget(event.target)) {
    return;
  }
  const pastedText = event.clipboardData.getData('text').trim();
  if (pastedText === '') {
    return;
  }
  event.preventDefault();
  navigate('download');
  views.get('download').handlePastedText(pastedText);
});

// Space plays/pauses, unless the user is typing or a button/dialog has focus
// (Space already "clicks" a focused button).
document.addEventListener('keydown', (event) => {
  if (event.key !== ' ') {
    return;
  }
  if (isTypingTarget(event.target)) {
    return;
  }
  const focusIsOnAControl = event.target instanceof HTMLButtonElement;
  const dialogIsOpen = document.querySelector('dialog[open]') !== null;
  if (focusIsOnAControl || dialogIsOpen) {
    return;
  }
  event.preventDefault();
  player.togglePlayPause();
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

api.onTrackAdded(() => {
  library.reload();
});

// After an app update the main process updates yt-dlp again in the background.
api.onYtDlpVersionChanged(({ version }) => {
  sidebar.showYtDlpVersion(`yt-dlp ${version}`);
  toast.info(`yt-dlp was updated to ${version}.`);
});

// The top menu's "Check for updates" opens Settings.
api.onShowView((viewName) => {
  navigate(viewName);
});

// The phone sent new or changed playlists: the Playlists screen reloads.
phoneStatus.addEventListener('phone-activity', (event) => {
  if (event.detail.type === 'playlists-changed') {
    events.dispatchEvent(new CustomEvent('playlists-changed'));
  }
});

async function start() {
  navigate('download');
  phoneStatus.reload();
  appUpdates.reload();
  await library.reload();

  const versionResult = await api.getYtDlpVersion();
  if (versionResult.ok) {
    sidebar.showYtDlpVersion(`yt-dlp ${versionResult.version}`);
  } else {
    sidebar.showYtDlpVersion('yt-dlp: not available');
    sidebar.showUpdateMessage(versionResult.error);
  }
}

start();

// For debugging in DevTools only.
window.nicplayerDebug = { player, library, get activeViewName() { return activeViewName; } };
