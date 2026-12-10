// Playlists. The playlists themselves arrive with the full sync (Phase 5);
// until then this tab explains that.

import { createElement } from '../dom.js';

export function createPlaylistsView() {
  const element = createElement('section', { className: 'screen', attributes: { 'aria-label': 'Playlists' } }, [
    createElement('h1', { text: 'Playlists' }),
    createElement('div', { className: 'empty-state' }, [
      createElement('p', { text: 'Your playlists from the computer will appear here once full sync is added.' }),
      createElement('p', { className: 'muted', text: 'For now, play songs from the Library tab.' }),
    ]),
  ]);
  return { element, onShow: () => {} };
}
