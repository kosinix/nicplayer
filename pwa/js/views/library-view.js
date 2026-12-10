// Library (mockup "Phone: Library"): search, the "N new songs on your computer"
// banner, and the songs saved on this phone. Tap a song to play the list from
// there; ⋮ opens the song options.
//
// Phase 4 shows the Songs list only; Artists/Playlists tabs and radio come later.

import { createButton, createElement } from '../dom.js';
import { createIcon } from '../icons.js';
import { formatArtist, formatDuration } from '../format.js';
import { filterTracks } from '../library-records.js';
import { createArtwork, createIconButton, openTrackSheet, showToast } from '../ui-parts.js';

export function createLibraryView({ store, player, navigate }) {
  const searchInput = createElement('input', {
    className: 'search-input',
    attributes: { type: 'search', placeholder: 'Search songs and artists', 'aria-label': 'Search songs and artists' },
  });
  const banner = createButton(
    { className: 'banner', onClick: () => navigate('sync') },
    [createIcon('sync', 18), createElement('span', { className: 'banner-text' })],
  );
  const countElement = createElement('p', { className: 'muted' });
  const list = createElement('ol', { className: 'track-list' });
  const emptyMessage = createElement('div', { className: 'empty-state', attributes: { hidden: '' } });

  const element = createElement('section', { className: 'screen', attributes: { 'aria-label': 'Library' } }, [
    createElement('h1', { text: 'Library' }),
    createElement('div', { className: 'search' }, [createIcon('search', 18), searchInput]),
    banner,
    countElement,
    list,
    emptyMessage,
  ]);

  searchInput.addEventListener('input', render);

  function playNext(record) {
    player.playNext(record);
    showToast(`"${record.title}" plays next.`);
  }

  function showOptions(record) {
    let likeLabel = 'Like';
    if (record.liked) {
      likeLabel = 'Unlike';
    }
    openTrackSheet({
      record,
      actions: [
        { label: 'Play next', icon: 'next', onSelect: () => playNext(record) },
        { label: likeLabel, icon: 'heart', onSelect: () => store.toggleLiked(record.id) },
        { label: 'Remove from this phone', icon: 'trash', onSelect: () => removeFromPhone(record) },
      ],
    });
  }

  async function removeFromPhone(record) {
    await player.removeTrack(record.id);
    await store.removeFromPhone(record.id);
    showToast(`"${record.title}" was removed from this phone. It is still on your computer.`);
  }

  function createRow(record, visibleTracks, index) {
    const playArea = createElement(
      'button',
      {
        className: 'track-main',
        attributes: { type: 'button' },
        onClick: () => player.playList(visibleTracks, index),
      },
      [
        createArtwork(record, 'artwork-small'),
        createElement('div', { className: 'track-text' }, [
          createElement('div', { className: 'track-title', text: record.title }),
          createElement('div', { className: 'track-subtitle', text: formatArtist(record) }),
        ]),
        createElement('span', { className: 'track-duration', text: formatDuration(record.durationSec) }),
      ],
    );
    const current = player.current();
    const isCurrent = current !== null && current.id === record.id;

    return createElement('li', { className: isCurrent ? 'track-row is-current' : 'track-row' }, [
      playArea,
      createIconButton({ icon: 'more', label: `Options for ${record.title}`, onClick: () => showOptions(record) }),
    ]);
  }

  function renderBanner() {
    const newCount = store.tracksToDownload().length;
    banner.hidden = newCount === 0;
    const songWord = newCount === 1 ? 'song' : 'songs';
    banner.querySelector('.banner-text').textContent = `${newCount} new ${songWord} on your computer · Sync now`;
  }

  function render() {
    renderBanner();
    const savedTracks = store.savedTracks();
    const visibleTracks = filterTracks(savedTracks, searchInput.value);

    const songWord = savedTracks.length === 1 ? 'song' : 'songs';
    countElement.textContent = `${savedTracks.length} ${songWord} on this phone`;
    countElement.hidden = savedTracks.length === 0;

    const rows = visibleTracks.map((record, index) => createRow(record, visibleTracks, index));
    list.replaceChildren(...rows);

    if (savedTracks.length === 0) {
      emptyMessage.hidden = false;
      emptyMessage.replaceChildren(
        createElement('p', { text: 'No songs on this phone yet.' }),
        createButton({ className: 'button button-primary', text: 'Get songs from your computer', onClick: () => navigate('sync') }),
      );
      return;
    }
    if (visibleTracks.length === 0) {
      emptyMessage.hidden = false;
      emptyMessage.replaceChildren(createElement('p', { text: `No songs match "${searchInput.value.trim()}".` }));
      return;
    }
    emptyMessage.hidden = true;
  }

  store.addEventListener('change', render);
  player.addEventListener('change', (event) => {
    if (event.detail.kind === 'track') {
      render();
    }
  });

  return { element, onShow: render };
}
