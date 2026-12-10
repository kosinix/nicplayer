// Phone sync: a placeholder until Phase 3 (LAN server, pairing QR code).

import { createElement } from '../dom.js';

export function createPhoneSyncView() {
  const element = createElement('div', { className: 'view' }, [
    createElement('div', { className: 'view-header' }, [createElement('h1', { text: 'Phone sync' })]),
    createElement('div', {
      className: 'empty-state',
      text: 'Phone sync is not built yet. The next version adds a small server on your home network ' +
        'and a QR code to pair your Android phone, so it can copy your songs and play them offline.',
    }),
  ]);
  return { element, title: 'Phone sync', onShow() {} };
}
