// The left sidebar: app name, screen buttons, the app update badge (only while
// a new version is available or ready), and the yt-dlp version box with its
// "Check for update" link.

import { createButton, createElement } from './dom.js';
import { createIcon } from './icons.js';

const NAVIGATION_ITEMS = [
  { viewName: 'download', label: 'Download', icon: 'download' },
  { viewName: 'library', label: 'Library', icon: 'library' },
  { viewName: 'playlists', label: 'Playlists', icon: 'playlists' },
  { viewName: 'phone', label: 'Phone sync', icon: 'phone' },
  { viewName: 'settings', label: 'Settings', icon: 'settings' },
];

export function createSidebar(sidebarElement, { onNavigate, onCheckForUpdate, onAppUpdateBadge }) {
  const brand = createElement('div', { className: 'sidebar-brand' }, [createIcon('music', 28), 'nicplayer']);

  const buttonsByViewName = new Map();
  const navigationButtons = NAVIGATION_ITEMS.map((item) => {
    const button = createButton(
      { className: 'nav-button', onClick: () => onNavigate(item.viewName) },
      [createIcon(item.icon, 18), item.label],
    );
    buttonsByViewName.set(item.viewName, button);
    return button;
  });

  const versionText = createElement('div', { text: 'yt-dlp …' });
  const updateLink = createButton({ className: 'link-button', text: 'Check for update', onClick: checkForUpdate });
  const updateMessage = createElement('div', { className: 'sidebar-ytdlp-message' });
  const ytDlpBox = createElement('div', { className: 'sidebar-ytdlp' }, [versionText, updateLink, updateMessage]);

  const appUpdateBadge = createButton({ className: 'button button-primary sidebar-update-badge', text: '', onClick: onAppUpdateBadge });
  appUpdateBadge.hidden = true;

  sidebarElement.replaceChildren(
    brand,
    ...navigationButtons,
    createElement('div', { className: 'sidebar-spacer' }),
    appUpdateBadge,
    ytDlpBox,
  );

  async function checkForUpdate() {
    updateLink.disabled = true;
    updateMessage.textContent = 'Checking…';
    try {
      const result = await onCheckForUpdate();
      if (result.ok) {
        updateMessage.textContent = '';
      } else {
        updateMessage.textContent = result.error;
      }
    } finally {
      updateLink.disabled = false;
    }
  }

  return {
    setActiveView(viewName) {
      for (const [name, button] of buttonsByViewName) {
        if (name === viewName) {
          button.setAttribute('aria-current', 'page');
        } else {
          button.removeAttribute('aria-current');
        }
      }
    },
    showYtDlpVersion(text) {
      versionText.textContent = text;
    },
    showUpdateMessage(text) {
      updateMessage.textContent = text;
    },
    /** Shows the badge for 'ready' (and 'available' in manual mode); hides it otherwise. */
    showAppUpdateStatus(status) {
      if (status.state === 'ready') {
        appUpdateBadge.textContent = 'Restart to update';
        appUpdateBadge.title = `Install nicplayer ${status.newVersion}`;
        appUpdateBadge.hidden = false;
        return;
      }
      if (status.state === 'available') {
        appUpdateBadge.textContent = `Version ${status.newVersion} available`;
        appUpdateBadge.title = 'Open Settings to download it';
        appUpdateBadge.hidden = false;
        return;
      }
      appUpdateBadge.hidden = true;
    },
  };
}
