// Entry point of the phone app: builds the screens, handles the pairing link,
// registers the service worker and shows "A new version is ready".

// First, so its "beforeinstallprompt" listener is added before anything else runs.
import './install-prompt.js';
import { AppUpdater } from './app-update.js';
import { createButton, createElement } from './dom.js';
import { createIcon } from './icons.js';
import { LibraryStore } from './library-store.js';
import { SyncService } from './sync-service.js';
import { Player } from './player.js';
import { addressWithoutPairingQuery, readPairingLink } from './pairing-link.js';
import { createLibraryView } from './views/library-view.js';
import { createPlaylistsView } from './views/playlists-view.js';
import { createPlaylistView } from './views/playlist-view.js';
import { createPlayseshView } from './views/playsesh-view.js';
import { createSyncView } from './views/sync-view.js';
import { createPairingView, createPermissionHelpView, createWelcomeView } from './views/pairing-views.js';
import { createMiniPlayer } from './views/mini-player.js';
import { createNowPlayingView } from './views/now-playing-view.js';

const TABS = [
  { screen: 'library', label: 'Library', icon: 'library' },
  { screen: 'playlists', label: 'Playlists', icon: 'playlists' },
  { screen: 'sync', label: 'Sync', icon: 'sync' },
];

// Screens that belong to a tab without being one (the tab stays shown and selected).
const TAB_OF_SCREEN = {
  playlist: 'playlists',
  playsesh: 'playlists',
};

/** The tab a screen belongs to, or null for screens without the tab bar. */
function tabForScreen(screenName) {
  const isTabScreen = TABS.some((tab) => tab.screen === screenName);
  if (isTabScreen) {
    return screenName;
  }
  const parentTab = TAB_OF_SCREEN[screenName];
  if (parentTab !== undefined) {
    return parentTab;
  }
  return null;
}

/** The "A new version is ready. Restart" bar above the mini player; hidden until a version waits. */
function createUpdateBanner(updater) {
  const restartButton = createButton({ className: 'button button-primary update-banner-button', text: 'Restart' });
  const banner = createElement('div', { className: 'update-banner', attributes: { role: 'status', hidden: '' } }, [
    createIcon('download', 20),
    createElement('span', { className: 'update-banner-text', text: 'A new version is ready.' }),
    restartButton,
  ]);

  restartButton.addEventListener('click', () => {
    const isApplying = updater.applyUpdate();
    if (!isApplying) {
      // The waiting version is gone (another tab applied it): a plain reload loads it.
      location.reload();
      return;
    }
    restartButton.disabled = true;
    restartButton.textContent = 'Restarting…';
  });

  function showIfReady() {
    banner.hidden = !updater.isUpdateReady;
  }
  updater.addEventListener('ready', showIfReady);
  showIfReady();
  return banner;
}

/** Shows a message instead of the app when something it needs is missing. */
function showUnsupportedBrowser(message) {
  const screenArea = document.getElementById('screen-area');
  screenArea.replaceChildren(
    createElement('section', { className: 'screen screen-centered' }, [
      createElement('h1', { text: 'This browser cannot run nicplayer' }),
      createElement('p', { text: message }),
      createElement('p', { className: 'muted', text: 'Open this page in Chrome for Android, version 142 or newer.' }),
    ]),
  );
}

function checkBrowserSupport() {
  if (typeof indexedDB === 'undefined') {
    return 'IndexedDB (the app\'s database) is not available.';
  }
  if (typeof navigator.storage?.getDirectory !== 'function') {
    return 'The private file storage (OPFS) for songs is not available.';
  }
  return null;
}

async function start() {
  const updater = new AppUpdater();
  const isReloadingIntoNewVersion = await updater.start();
  if (isReloadingIntoNewVersion) {
    return;
  }

  const unsupportedReason = checkBrowserSupport();
  if (unsupportedReason !== null) {
    showUnsupportedBrowser(unsupportedReason);
    return;
  }

  const store = new LibraryStore();
  await store.load();
  const player = new Player(document.getElementById('audio'), store);
  const sync = new SyncService(store, {
    // Only a song that is actually PLAYING keeps its file until a later sync; a
    // paused one is removed (and the player moves on), so it does not linger.
    currentTrackId: () => {
      const currentTrack = player.current();
      if (currentTrack === null) {
        return null;
      }
      if (!player.isPlaying()) {
        return null;
      }
      return currentTrack.id;
    },
    removeTrack: (trackId) => player.removeTrack(trackId),
  });

  // Keep the player's copies of songs in step with the store (titles, likes).
  store.addEventListener('change', () => {
    for (const track of player.queue.tracks) {
      const latestRecord = store.getRecord(track.id);
      if (latestRecord !== null && latestRecord !== track) {
        player.queue.updateTrack(latestRecord);
      }
    }
  });

  // --- Navigation --------------------------------------------------------

  const screenArea = document.getElementById('screen-area');
  const bottomTabs = document.getElementById('bottom-tabs');
  const screens = new Map();
  let currentScreenName = null;
  let previousScreenName = null;

  function navigate(screenName) {
    const screen = screens.get(screenName);
    if (screen === undefined) {
      throw new Error(`Unknown screen "${screenName}"`);
    }
    for (const [name, otherScreen] of screens) {
      otherScreen.element.hidden = name !== screenName;
    }
    if (currentScreenName !== screenName) {
      previousScreenName = currentScreenName;
    }
    currentScreenName = screenName;
    screen.onShow();
    screenArea.scrollTop = 0;

    const tabName = tabForScreen(screenName);
    const showsTabs = tabName !== null && store.isPaired();
    bottomTabs.hidden = !showsTabs;
    for (const button of bottomTabs.querySelectorAll('button')) {
      const isSelected = button.dataset.screen === tabName;
      button.classList.toggle('is-selected', isSelected);
      button.setAttribute('aria-current', isSelected ? 'page' : 'false');
    }
  }

  function navigateBack() {
    if (previousScreenName === null) {
      navigate(store.isPaired() ? 'library' : 'welcome');
      return;
    }
    navigate(previousScreenName);
  }

  // --- Screens -----------------------------------------------------------

  const playlistView = createPlaylistView({ store, player, navigate });
  function openPlaylist(playlistId) {
    playlistView.setPlaylist(playlistId);
    navigate('playlist');
  }

  const playseshView = createPlayseshView({ store, player, navigate, openPlaylist });
  function openPlaysesh(playseshId) {
    playseshView.setPlaysesh(playseshId);
    navigate('playsesh');
  }

  // syncView is created just below; startSync is only called later, from a tap.
  let syncView = null;
  function startSync() {
    navigate('sync');
    syncView.syncNow();
  }

  const context = { store, sync, player, navigate, openPlaylist, openPlaysesh, startSync, updater };
  syncView = createSyncView(context);
  const pairingView = createPairingView({
    ...context,
    afterPaired: () => {
      // Straight on to the first sync: the permission was just granted by the Pair tap.
      startSync();
    },
  });

  screens.set('welcome', createWelcomeView(context));
  screens.set('pairing', pairingView);
  screens.set('library', createLibraryView(context));
  screens.set('playlists', createPlaylistsView(context));
  screens.set('playlist', playlistView);
  screens.set('playsesh', playseshView);
  screens.set('sync', syncView);
  screens.set('permission-help', createPermissionHelpView({ navigate: navigateBack }));

  for (const screen of screens.values()) {
    screen.element.hidden = true;
    screenArea.append(screen.element);
  }

  for (const tab of TABS) {
    const button = createButton(
      { className: 'tab-button', attributes: { 'data-screen': tab.screen }, onClick: () => navigate(tab.screen) },
      [createIcon(tab.icon, 22), createElement('span', { text: tab.label })],
    );
    bottomTabs.append(button);
  }

  const nowPlaying = createNowPlayingView({ player, store });
  const miniPlayer = createMiniPlayer({ player, openNowPlaying: () => nowPlaying.open() });
  document.getElementById('update-banner-slot').append(createUpdateBanner(updater));
  document.getElementById('mini-player-slot').append(miniPlayer.element);
  document.body.append(nowPlaying.element);

  // --- First screen: the pairing link, if the page was opened from the QR code ---

  const pairingLink = readPairingLink(location.search);
  if (pairingLink.found) {
    // The token must not stay in the address bar or the history.
    history.replaceState(null, '', addressWithoutPairingQuery(location.href));
    pairingView.setLink(pairingLink);
    navigate('pairing');
    return;
  }

  if (store.isPaired()) {
    navigate('library');
    // "N new songs · Sync now" without a tap, when Chrome already allows it.
    sync.checkQuietly();
  } else {
    navigate('welcome');
  }
}

start().catch((error) => {
  console.error(error);
  showUnsupportedBrowser(`The app could not start: ${error.message}`);
});
