// The status bar under the content (mockup footer): paired phone and when it was
// last seen, the LAN address, track count and disk usage, and the pairing QR button.

import { createButton, createElement } from './dom.js';
import { formatBytes, formatTimeAgo } from './format.js';
import { showPairingDialog } from './pairing-dialog.js';

// A phone seen this recently counts as "connected" (green dot).
const RECENTLY_SEEN_MS = 10 * 60 * 1000;

export function createStatusBar(statusBarElement, { api, library, phoneStatus }) {
  const phoneDot = createElement('span', { className: 'status-dot', attributes: { 'aria-hidden': 'true' } });
  const phoneText = createElement('span', { text: 'Phone: …' });
  const phoneStatusItem = createElement('span', {}, [phoneDot, phoneText]);
  const lanStatus = createElement('span', { text: 'LAN: …' });
  const libraryStatus = createElement('span', { text: '' });
  const qrButton = createButton({
    className: 'link-button status-bar-end',
    text: 'Show pairing QR code',
    onClick: () => showPairingDialog({ api, phoneStatus }),
  });

  statusBarElement.replaceChildren(phoneStatusItem, lanStatus, libraryStatus, qrButton);

  async function refreshLibraryStats() {
    const result = await api.getLibraryStats();
    if (!result.ok) {
      libraryStatus.textContent = 'Library size unknown';
      return;
    }
    let songsText = `${result.trackCount} songs`;
    if (result.trackCount === 1) {
      songsText = '1 song';
    }
    libraryStatus.textContent = `${songsText} · ${formatBytes(result.totalBytes)} on disk`;
  }

  function showPhoneStatus() {
    const status = phoneStatus.status;
    if (status === null) {
      phoneText.textContent = 'Phone: status unknown';
      lanStatus.textContent = '';
      return;
    }

    // The phone seen most recently.
    const devices = [...status.devices];
    devices.sort((first, second) => String(second.lastSeenAt).localeCompare(String(first.lastSeenAt)));
    if (devices.length === 0) {
      phoneText.textContent = 'Phone: not paired';
      phoneDot.classList.remove('connected');
    } else {
      const device = devices[0];
      phoneText.textContent = `Phone: ${device.name} · last seen ${formatTimeAgo(device.lastSeenAt)}`;
      const seenRecently = Date.now() - Date.parse(device.lastSeenAt) < RECENTLY_SEEN_MS;
      phoneDot.classList.toggle('connected', seenRecently);
    }

    lanStatus.removeAttribute('title');
    if (status.server.status === 'running') {
      if (status.lanAddress === null) {
        lanStatus.textContent = 'LAN: no Wi-Fi/Ethernet connection';
      } else {
        lanStatus.textContent = `LAN: ${status.lanAddress}:${status.server.port}`;
      }
    } else if (status.server.status === 'error') {
      lanStatus.textContent = 'LAN server: could not start';
      lanStatus.title = status.server.error;
    } else {
      lanStatus.textContent = 'LAN server: off';
    }
  }

  library.addEventListener('change', refreshLibraryStats);
  phoneStatus.addEventListener('change', showPhoneStatus);
  refreshLibraryStats();
  showPhoneStatus();
}
