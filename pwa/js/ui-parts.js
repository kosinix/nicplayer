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
// Bottom sheets (song options, "Add to playlist", playlist options)
// ---------------------------------------------------------------------------

/**
 * Opens a bottom sheet with a header and a list of actions.
 * @param {object} options
 * @param {string} options.label                 for screen readers
 * @param {Node} options.header                  the top part
 * @param {Array<{ label: string, icon: string, onSelect: () => void }>} options.actions
 */
export function openActionSheet({ label, header, actions }) {
  const dialog = createElement('dialog', { className: 'sheet', attributes: { 'aria-label': label } });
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

/** A sheet header with a title and a smaller line under it. */
export function createSheetHeader({ title, subtitle, record = undefined }) {
  const parts = [];
  if (record !== undefined) {
    parts.push(createArtwork(record, 'artwork-small'));
  }
  parts.push(
    createElement('div', { className: 'sheet-header-text' }, [
      createElement('div', { className: 'track-title', text: title }),
      createElement('div', { className: 'track-subtitle', text: subtitle }),
    ]),
  );
  return createElement('div', { className: 'sheet-header' }, parts);
}

/**
 * Opens the song options sheet (⋮ on a song).
 * @param {object} options
 * @param {object} options.record                the song
 * @param {Array<{ label: string, icon: string, onSelect: () => void }>} options.actions
 */
export function openTrackSheet({ record, actions }) {
  const header = createSheetHeader({ title: record.title, subtitle: record.artist || 'Unknown artist', record });
  openActionSheet({ label: 'Song options', header, actions });
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

/**
 * Asks for a line of text (a playlist name).
 * @param {object} options
 * @param {string} options.title
 * @param {string} options.fieldLabel
 * @param {string} [options.initialValue]
 * @param {string} options.confirmLabel
 * @param {(text: string) => Promise<{ ok: boolean, error?: string }>} options.onConfirm
 *        runs on OK; the dialog stays open and shows `error` when it is not ok
 */
export function openTextDialog({ title, fieldLabel, initialValue = '', confirmLabel, onConfirm }) {
  const input = createElement('input', {
    className: 'text-input',
    attributes: { type: 'text', id: 'text-dialog-input', maxlength: '100', autocomplete: 'off', enterkeyhint: 'done' },
  });
  input.value = initialValue;
  const errorText = createElement('p', { className: 'dialog-error', attributes: { hidden: '', role: 'alert' } });
  const confirmButton = createElement('button', {
    className: 'button button-primary',
    text: confirmLabel,
    attributes: { type: 'submit' },
  });
  const cancelButton = createButton({ className: 'button', text: 'Cancel', onClick: () => dialog.close() });

  const form = createElement('form', { className: 'dialog-form', attributes: { method: 'dialog' } }, [
    createElement('h2', { className: 'dialog-title', text: title }),
    createElement('label', { className: 'field-label', text: fieldLabel, attributes: { for: 'text-dialog-input' } }),
    input,
    errorText,
    createElement('div', { className: 'dialog-buttons' }, [cancelButton, confirmButton]),
  ]);
  const dialog = createElement('dialog', { className: 'dialog' }, [form]);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    confirmButton.disabled = true;
    try {
      const result = await onConfirm(input.value);
      if (result.ok) {
        dialog.close();
        return;
      }
      errorText.textContent = result.error;
      errorText.hidden = false;
    } finally {
      confirmButton.disabled = false;
    }
  });
  dialog.addEventListener('close', () => dialog.remove());

  document.body.append(dialog);
  dialog.showModal();
  input.select();
}

/**
 * Asks "are you sure?". Resolves to true when the user confirmed.
 * @param {{ title: string, message: string, confirmLabel: string }} options
 */
export function openConfirmDialog({ title, message, confirmLabel }) {
  return new Promise((resolve) => {
    let confirmed = false;
    const dialog = createElement('dialog', { className: 'dialog' });
    const confirmButton = createButton({
      className: 'button button-danger',
      text: confirmLabel,
      onClick: () => {
        confirmed = true;
        dialog.close();
      },
    });
    const cancelButton = createButton({ className: 'button', text: 'Cancel', onClick: () => dialog.close() });
    dialog.append(
      createElement('div', { className: 'dialog-form' }, [
        createElement('h2', { className: 'dialog-title', text: title }),
        createElement('p', { className: 'muted', text: message }),
        createElement('div', { className: 'dialog-buttons' }, [cancelButton, confirmButton]),
      ]),
    );
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(confirmed);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** A round icon button. */
export function createIconButton({ icon, label, onClick, className = 'icon-button', size = 22 }) {
  return createButton({ className, label, onClick }, [createIcon(icon, size)]);
}
