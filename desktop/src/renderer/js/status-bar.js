// The status bar under the content (mockup footer). Track count and disk usage
// are real; the phone and LAN items are placeholders until Phase 3.

import { createButton, createElement } from './dom.js';
import { formatBytes } from './format.js';

export function createStatusBar(statusBarElement, { api, library }) {
  const phoneStatus = createElement('span', {}, [
    createElement('span', { className: 'status-dot', attributes: { 'aria-hidden': 'true' } }),
    'Phone: not paired',
  ]);
  const lanStatus = createElement('span', { text: 'LAN server: off (coming in the next version)' });
  const libraryStatus = createElement('span', { text: '' });
  const qrButton = createButton({
    className: 'link-button status-bar-end',
    text: 'Show pairing QR code',
    attributes: { title: 'Pairing arrives with phone sync in the next version.' },
  });
  qrButton.disabled = true;

  statusBarElement.replaceChildren(phoneStatus, lanStatus, libraryStatus, qrButton);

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

  library.addEventListener('change', refreshLibraryStats);
  refreshLibraryStats();
}
