// Playlists tab (mockup "Phone: Playlists", without the radio row until Phase 6):
// every playlist with its song count and where it was made, and "New playlist".
// Tap a playlist to open it (playlist-view.js).

import { createButton, createElement } from '../dom.js';
import { createIcon } from '../icons.js';
import { describeOrigin } from '../playlist-records.js';
import { openTextDialog } from '../ui-parts.js';

function songCountText(count) {
  if (count === 1) {
    return '1 song';
  }
  return `${count} songs`;
}

export function createPlaylistsView({ store, openPlaylist }) {
  const newButton = createButton(
    { className: 'button button-small', onClick: askForNewPlaylist },
    [createIcon('plus', 16), createElement('span', { text: 'New playlist' })],
  );
  const list = createElement('ol', { className: 'track-list' });
  const emptyMessage = createElement('div', { className: 'empty-state', attributes: { hidden: '' } }, [
    createElement('p', { text: 'No playlists yet.' }),
    createElement('p', {
      className: 'muted',
      text: 'Playlists made on your computer arrive with Sync. You can also make one here, or use "Add to playlist" on a song.',
    }),
  ]);

  const element = createElement('section', { className: 'screen', attributes: { 'aria-label': 'Playlists' } }, [
    createElement('div', { className: 'section-row' }, [createElement('h1', { text: 'Playlists' }), newButton]),
    list,
    emptyMessage,
  ]);

  function askForNewPlaylist() {
    openTextDialog({
      title: 'New playlist',
      fieldLabel: 'Name',
      confirmLabel: 'Create',
      onConfirm: async (name) => {
        const created = await store.createPlaylist(name);
        if (created.ok) {
          openPlaylist(created.playlist.id);
        }
        return created;
      },
    });
  }

  function createRow(playlist) {
    const tracks = store.playlistTracks(playlist);
    const savedCount = tracks.filter((record) => store.isPlayable(record.id)).length;

    let details = `${songCountText(tracks.length)} · ${describeOrigin(playlist.origin)}`;
    if (savedCount < tracks.length) {
      details += ` · ${savedCount} on this phone`;
    }
    if (playlist.changedOnPhone) {
      details += ' · waiting to sync';
    }

    let iconName = 'playlists';
    if (playlist.isCore === true) {
      iconName = 'heartFilled';
    }

    const button = createElement(
      'button',
      { className: 'track-main', attributes: { type: 'button' }, onClick: () => openPlaylist(playlist.id) },
      [
        createElement('div', { className: 'artwork artwork-small' }, [createIcon(iconName, 22)]),
        createElement('div', { className: 'track-text' }, [
          createElement('div', { className: 'track-title', text: playlist.name }),
          createElement('div', { className: 'track-subtitle', text: details }),
        ]),
      ],
    );
    return createElement('li', { className: 'track-row' }, [button]);
  }

  function render() {
    // Liked Songs first (only when some song is liked), then the ordinary playlists.
    const playlists = store.playlistsForPlaylistsTab();
    list.replaceChildren(...playlists.map(createRow));
    emptyMessage.hidden = playlists.length > 0;
  }

  store.addEventListener('change', render);

  return { element, onShow: render };
}
