// Short messages in the bottom-right corner ("Added to Road trip", errors).

import { createElement } from './dom.js';

const INFO_DURATION_MS = 3500;
const ERROR_DURATION_MS = 8000;

export function createToaster(toastArea) {
  function show(message, kind) {
    let className = 'toast';
    if (kind === 'error') {
      className = 'toast error';
    }
    const toast = createElement('div', {
      className,
      text: message,
      attributes: { role: kind === 'error' ? 'alert' : 'status' },
    });
    toastArea.append(toast);

    let durationMs = INFO_DURATION_MS;
    if (kind === 'error') {
      durationMs = ERROR_DURATION_MS;
    }
    setTimeout(() => toast.remove(), durationMs);
  }

  return {
    info(message) {
      show(message, 'info');
    },
    error(message) {
      show(message, 'error');
    },
  };
}
