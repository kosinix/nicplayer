// The Playlists screen: the list of playlists on the left, the chosen playlist's
// songs on the right (play, reorder with the arrow buttons, remove, rename, delete).
// Songs are added from the Library with the ⋮ menu → "Add to playlist".

import { askForText, confirmAction } from '../dialogs.js';
import { createButton, createElement } from '../dom.js';
import { createArtwork, formatDuration } from '../format.js';
import { createIcon } from '../icons.js';
import { attachTrackContextMenu, createMoreButton, createNowPlayingBadge, createTrackTitle, markPlayingTrack } from '../track-components.js';

function describeSongCount(count) {
  if (count === 1) {
    return '1 song';
  }
  return `${count} songs`;
}

export function createPlaylistsView(context) {
  const { api, player, toast } = context;

  let playlists = [];
  let selectedPlaylistId = null;
  // The selected playlist's songs, as last loaded.
  let selectedTracks = [];

  // --- Left: list of playlists ---------------------------------------------

  const newPlaylistButton = createButton(
    { className: 'button button-primary', onClick: createPlaylist },
    [createIcon('plus', 16), 'New playlist'],
  );
  const playlistList = createElement('div', { className: 'playlist-sidebar', attributes: { role: 'list' } });

  // --- Right: the selected playlist ----------------------------------------

  const detail = createElement('section', { className: 'section', attributes: { 'aria-live': 'polite' } });

  const element = createElement('div', { className: 'view' }, [
    createElement('div', { className: 'view-header' }, [createElement('h1', { text: 'Playlists' }), newPlaylistButton]),
    createElement('div', { className: 'playlists-layout' }, [playlistList, detail]),
  ]);

  // -------------------------------------------------------------------------
  // Loading
  // -------------------------------------------------------------------------

  async function loadPlaylists() {
    const result = await api.playlists.list();
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    playlists = result.playlists;

    const selectedStillExists = playlists.some((playlist) => playlist.id === selectedPlaylistId);
    if (!selectedStillExists) {
      selectedPlaylistId = null;
      if (playlists.length > 0) {
        selectedPlaylistId = playlists[0].id;
      }
    }
    renderPlaylistList();
    await loadSelectedPlaylist();
  }

  async function loadSelectedPlaylist() {
    if (selectedPlaylistId === null) {
      selectedTracks = [];
      renderDetail(null);
      return;
    }
    const result = await api.playlists.get(selectedPlaylistId);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    selectedTracks = result.tracks;
    renderDetail(result.playlist);
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  function renderPlaylistList() {
    const items = playlists.map((playlist) => {
      const item = createButton(
        {
          className: 'playlist-item',
          onClick: async () => {
            selectedPlaylistId = playlist.id;
            renderPlaylistList();
            await loadSelectedPlaylist();
          },
          attributes: { role: 'listitem', 'aria-current': String(playlist.id === selectedPlaylistId) },
        },
        [
          createElement('span', { className: 'playlist-item-name', text: playlist.name }),
          createElement('span', { className: 'playlist-item-meta', text: `${describeSongCount(playlist.trackCount)} · made on this computer` }),
        ],
      );
      return item;
    });
    playlistList.replaceChildren(...items);
  }

  function renderDetail(playlist) {
    if (playlist === null) {
      const emptyState = createElement('div', {
        className: 'empty-state',
        text: 'No playlists yet. Create one with "New playlist", then add songs from the Library with the ⋮ menu.',
      });
      detail.replaceChildren(emptyState);
      return;
    }

    const hasSongs = selectedTracks.length > 0;
    const playAllButton = createButton(
      { className: 'button button-primary', onClick: () => playFrom(0, { shuffle: false }) },
      [createIcon('play', 16), 'Play'],
    );
    const shuffleButton = createButton(
      { className: 'button', onClick: () => playFrom(0, { shuffle: true }) },
      [createIcon('shuffle', 16), 'Shuffle'],
    );
    playAllButton.disabled = !hasSongs;
    shuffleButton.disabled = !hasSongs;

    const renameButton = createButton({ className: 'icon-button bordered', label: 'Rename playlist', onClick: () => renamePlaylist(playlist) }, [createIcon('edit', 18)]);
    const deleteButton = createButton({ className: 'icon-button bordered', label: 'Delete playlist', onClick: () => deletePlaylist(playlist) }, [createIcon('trash', 18)]);

    const header = createElement('div', { className: 'playlist-detail-header' }, [
      createElement('div', { className: 'playlist-detail-title' }, [
        createElement('h2', { text: playlist.name }),
        createElement('div', { className: 'muted', text: describeSongCount(selectedTracks.length) }),
      ]),
      playAllButton,
      shuffleButton,
      renameButton,
      deleteButton,
    ]);

    let body;
    if (hasSongs) {
      const rows = selectedTracks.map((track, index) => createPlaylistTrackRow(playlist, track, index));
      body = createElement('div', { className: 'track-list' }, rows);
    } else {
      body = createElement('div', {
        className: 'empty-state',
        text: 'This playlist is empty. In the Library, open a song\'s ⋮ menu and choose "Add to playlist".',
      });
    }

    detail.replaceChildren(header, body);
    markCurrentTrack();
  }

  function createPlaylistTrackRow(playlist, track, index) {
    const isFirst = index === 0;
    const isLast = index === selectedTracks.length - 1;

    const moveUpButton = createButton(
      { className: 'icon-button', label: `Move ${track.title} up`, onClick: () => moveTrack(playlist, index, index - 1) },
      [createIcon('arrowUp', 16)],
    );
    moveUpButton.disabled = isFirst;
    const moveDownButton = createButton(
      { className: 'icon-button', label: `Move ${track.title} down`, onClick: () => moveTrack(playlist, index, index + 1) },
      [createIcon('arrowDown', 16)],
    );
    moveDownButton.disabled = isLast;

    const removeItem = {
      label: `Remove from ${playlist.name}`,
      icon: 'close',
      onSelect: () => removeTrack(playlist, index),
    };
    const playThisTrack = () => playFrom(index, { shuffle: false });
    const moreButton = createMoreButton(context, track, playThisTrack, [removeItem]);

    let artistText = track.artist;
    if (artistText === '') {
      artistText = 'Unknown artist';
    }

    const row = createElement('div', { className: 'playlist-track-row', attributes: { 'data-track-id': track.id } }, [
      // The number gives way to the equalizer badge while this song plays.
      createElement('span', { className: 'playlist-track-number' }, [
        createElement('span', { className: 'playlist-track-number-text', text: String(index + 1) }),
        createNowPlayingBadge(14),
      ]),
      createArtwork(track, 'artwork-small'),
      createElement('div', { className: 'playlist-track-text' }, [
        createTrackTitle(track),
        createElement('div', { className: 'track-artist', text: artistText }),
      ]),
      createElement('span', { className: 'track-row-cell', text: formatDuration(track.durationSec) }),
      createElement('div', { className: 'playlist-track-actions' }, [moveUpButton, moveDownButton, moreButton]),
    ]);
    row.addEventListener('dblclick', playThisTrack);
    // Right-click: the same menu as ⋮, "Remove from playlist" included.
    attachTrackContextMenu(context, row, track, {
      onPlay: playThisTrack,
      extraItems: [removeItem],
      moreButton,
      primaryButton: moreButton,
    });
    return row;
  }

  function markCurrentTrack() {
    const currentTrack = player.currentTrack;
    let currentId = null;
    if (currentTrack !== null) {
      currentId = currentTrack.id;
    }
    markPlayingTrack(detail, currentId);
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  function playFrom(index, { shuffle }) {
    if (selectedTracks.length === 0) {
      return;
    }
    // Shuffle play: turn shuffle on and start from a random song.
    if (shuffle) {
      if (!player.shuffleEnabled) {
        player.toggleShuffle();
      }
      const randomIndex = Math.floor(Math.random() * selectedTracks.length);
      player.playList(selectedTracks, randomIndex);
      return;
    }
    player.playList(selectedTracks, index);
  }

  async function createPlaylist() {
    const name = await askForText({ title: 'New playlist', label: 'Name', submitLabel: 'Create' });
    if (name === null) {
      return;
    }
    const result = await api.playlists.create(name);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    selectedPlaylistId = result.playlist.id;
    await loadPlaylists();
  }

  async function renamePlaylist(playlist) {
    const newName = await askForText({
      title: 'Rename playlist',
      label: 'Name',
      initialValue: playlist.name,
      submitLabel: 'Rename',
    });
    if (newName === null) {
      return;
    }
    const result = await api.playlists.rename(playlist.id, newName);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    await loadPlaylists();
  }

  async function deletePlaylist(playlist) {
    const confirmed = await confirmAction({
      title: 'Delete playlist?',
      message: `"${playlist.name}" will be deleted. The songs stay in your library.`,
      confirmLabel: 'Delete playlist',
      danger: true,
    });
    if (!confirmed) {
      return;
    }
    const result = await api.playlists.delete(playlist.id);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    selectedPlaylistId = null;
    await loadPlaylists();
  }

  async function moveTrack(playlist, fromIndex, toIndex) {
    const result = await api.playlists.moveTrack(playlist.id, fromIndex, toIndex);
    if (!result.ok) {
      toast.error(result.error);
    }
    await loadSelectedPlaylist();
    // Keep keyboard users on the moved song's arrow button.
    const movedRow = detail.querySelectorAll('.playlist-track-row')[toIndex];
    if (movedRow !== undefined) {
      const arrowIndex = toIndex < fromIndex ? 0 : 1;
      const arrowButtons = movedRow.querySelectorAll('.playlist-track-actions .icon-button');
      const arrowButton = arrowButtons[arrowIndex];
      if (arrowButton !== undefined && !arrowButton.disabled) {
        arrowButton.focus();
      }
    }
  }

  async function removeTrack(playlist, index) {
    const result = await api.playlists.removeTrackAt(playlist.id, index);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    await loadPlaylists();
  }

  // -------------------------------------------------------------------------
  // Wiring
  // -------------------------------------------------------------------------

  context.events.addEventListener('playlists-changed', loadPlaylists);
  player.addEventListener('trackchange', markCurrentTrack);

  loadPlaylists();

  return {
    element,
    title: 'Playlists',
    onShow() {
      loadPlaylists();
    },
  };
}
