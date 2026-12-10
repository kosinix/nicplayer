// Small UI pieces used by several screens: album art, toast, the song options
// sheet. Text from outside (titles, error messages) is set with textContent only.

import { createButton, createElement } from './dom.js';
import { createIcon } from './icons.js';
import { getArtUrl } from './art-urls.js';

/**
 * Album art: a music-note placeholder at once, replaced by the JPG from OPFS
 * when it has loaded. sizeClass: 'artwork-small' | 'artwork-large'.
 */
export function createArtwork(record, sizeClass) {
  const container = createElement('div', { className: `artwork ${sizeClass}` }, [createIcon('music', 22)]);
  if (record === null) {
    return container;
  }

  getArtUrl(record)
    .then((url) => {
      if (url === null) {
        return;
      }
      const image = createElement('img', { attributes: { src: url, alt: '', draggable: 'false' } });
      image.addEventListener('load', () => container.replaceChildren(image));
    })
    .catch(() => {
      // The placeholder stays.
    });
  return container;
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

const TOAST_VISIBLE_MS = 3500;
let toastTimer = null;

export function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, TOAST_VISIBLE_MS);
}

// ---------------------------------------------------------------------------
// Song options sheet (⋮ on a song)
// ---------------------------------------------------------------------------

/**
 * Opens a bottom sheet with a title and a list of actions.
 * @param {object} options
 * @param {object} options.record                the song
 * @param {Array<{ label: string, icon: string, onSelect: () => void }>} options.actions
 */
export function openTrackSheet({ record, actions }) {
  const dialog = createElement('dialog', { className: 'sheet', attributes: { 'aria-label': 'Song options' } });

  const header = createElement('div', { className: 'sheet-header' }, [
    createArtwork(record, 'artwork-small'),
    createElement('div', { className: 'sheet-header-text' }, [
      createElement('div', { className: 'track-title', text: record.title }),
      createElement('div', { className: 'track-subtitle', text: record.artist || 'Unknown artist' }),
    ]),
  ]);
  dialog.append(header);

  for (const action of actions) {
    const button = createButton(
      {
        className: 'sheet-action',
        onClick: () => {
          dialog.close();
          action.onSelect();
        },
      },
      [createIcon(action.icon, 20), createElement('span', { text: action.label })],
    );
    dialog.append(button);
  }

  // Tapping the dim area outside the sheet closes it.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => dialog.remove());

  document.body.append(dialog);
  dialog.showModal();
}

/** A round icon button. */
export function createIconButton({ icon, label, onClick, className = 'icon-button', size = 22 }) {
  return createButton({ className, label, onClick }, [createIcon(icon, size)]);
}
