// Playlists tab (mockup "Phone: Playlists", without the radio row until Phase 6):
// first the Playsesh section (automatic playlists of the songs you picked, most
// recent first, with "Start new"), then every playlist with its song count and
// where it was made, and "New playlist".
// Tap a playlist to open it (playlist-view.js), a Playsesh to open it (playsesh-view.js).

import { createButton, createElement } from '../dom.js';
import { createIcon } from '../icons.js';
import { describeOrigin } from '../playlist-records.js';
import { openTextDialog, showToast } from '../ui-parts.js';

// The Playsesh section shows this many until "Show all" is tapped.
const PLAYSESH_ROWS_SHOWN_AT_FIRST = 3;

function songCountText(count) {
  if (count === 1) {
    return '1 song';
  }
  return `${count} songs`;
}

export function createPlaylistsView({ store, player, openPlaylist, openPlaysesh }) {
  // --- Playsesh section -----------------------------------------------------

  let showAllPlayseshes = false;
  const startNewButton = createButton(
    { className: 'button button-small', onClick: startNewPlaysesh },
    [createIcon('plus', 16), createElement('span', { text: 'Start new' })],
  );
  const playseshList = createElement('ol', { className: 'track-list' });
  const showAllButton = createButton({
    className: 'link-button',
    onClick: () => {
      showAllPlayseshes = !showAllPlayseshes;
      render();
    },
  });
  const playseshEmptyMessage = createElement('p', {
    className: 'muted',
  });
  const playseshSection = createElement('div', { attributes: { 'aria-label': 'Playsesh' } }, [
    createElement('div', { className: 'section-row' }, [createElement('h1', { text: 'Playsesh' }), startNewButton]),
    playseshList,
    showAllButton,
    playseshEmptyMessage,
  ]);

  /** The hint shown while there is no Playsesh yet; the skip rule can be off (desktop setting). */
  function describePlayseshRules() {
    let text = 'Songs you listen to are collected here, one Playsesh per day.';
    if (store.playseshSkipRemoves) {
      text += ' Skip a song a few seconds in to leave it out.';
    }
    text += ' Play one again to keep adding to it.';
    return text;
  }

  async function startNewPlaysesh() {
    await store.startNewPlaysesh();
    showToast('The next song you play starts a new Playsesh.');
  }

  function createPlayseshRow(playsesh, currentPlaysesh) {
    const description = store.describePlaysesh(playsesh);
    const detailParts = [songCountText(playsesh.trackIds.length)];
    if (description.artists !== '') {
      detailParts.push(description.artists);
    }
    let title = description.title;
    const isPlaying = player.playseshId === playsesh.id;
    const isCurrent = currentPlaysesh !== null && currentPlaysesh.id === playsesh.id;
    if (isPlaying) {
      title += ' · playing';
    } else if (isCurrent) {
      title += ' · adding songs';
    }

    const button = createElement(
      'button',
      { className: 'track-main', attributes: { type: 'button' }, onClick: () => openPlaysesh(playsesh.id) },
      [
        createElement('div', { className: 'artwork artwork-small' }, [createIcon('history', 22)]),
        createElement('div', { className: 'track-text' }, [
          createElement('div', { className: 'track-title', text: title }),
          createElement('div', { className: 'track-subtitle', text: detailParts.join(' · ') }),
        ]),
      ],
    );
    return createElement('li', { className: 'track-row' }, [button]);
  }

  function renderPlayseshes() {
    const playseshes = store.playseshList();
    const currentPlaysesh = store.currentPlaysesh();
    let shownPlayseshes = playseshes;
    if (!showAllPlayseshes) {
      shownPlayseshes = playseshes.slice(0, PLAYSESH_ROWS_SHOWN_AT_FIRST);
    }
    playseshList.replaceChildren(...shownPlayseshes.map((playsesh) => createPlayseshRow(playsesh, currentPlaysesh)));
    playseshEmptyMessage.hidden = playseshes.length > 0;
    playseshEmptyMessage.textContent = describePlayseshRules();

    const hasMoreThanShown = playseshes.length > PLAYSESH_ROWS_SHOWN_AT_FIRST;
    showAllButton.hidden = !hasMoreThanShown;
    if (showAllPlayseshes) {
      showAllButton.textContent = 'Show fewer';
    } else {
      showAllButton.textContent = `Show all (${playseshes.length})`;
    }
  }

  // --- Playlists section ----------------------------------------------------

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
    playseshSection,
    createElement('div', { className: 'section-row playlists-heading' }, [createElement('h1', { text: 'Playlists' }), newButton]),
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
    renderPlayseshes();
    // Liked Songs first (only when some song is liked), then the ordinary playlists.
    const playlists = store.playlistsForPlaylistsTab();
    list.replaceChildren(...playlists.map(createRow));
    emptyMessage.hidden = playlists.length > 0;
  }

  store.addEventListener('change', render);
  // "· playing" follows the player.
  player.addEventListener('change', (event) => {
    if (event.detail.kind === 'track') {
      render();
    }
  });

  return { element, onShow: render };
}
