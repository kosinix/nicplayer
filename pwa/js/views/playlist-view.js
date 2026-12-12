// One playlist: Play, Shuffle, its songs in order (move up/down, remove), and
// ⋮ for Rename / Delete. Songs that are not on this phone are shown greyed out
// and skipped when playing. Every edit is sent to the computer at the next sync.
// Liked Songs (a core playlist) is read-only here: no rename, delete, reorder or
// remove; unliking a song takes it out.

import { createButton, createElement } from '../dom.js';
import { createIcon } from '../icons.js';
import { formatArtist, formatDuration } from '../format.js';
import { describeOrigin } from '../playlist-records.js';
import {
  createArtwork,
  createIconButton,
  createSheetHeader,
  openActionSheet,
  openConfirmDialog,
  openTextDialog,
  showToast,
} from '../ui-parts.js';
import { openSongOptions } from '../track-actions.js';

export function createPlaylistView({ store, player, navigate }) {
  let playlistId = null;

  const nameElement = createElement('h1', { className: 'playlist-name' });
  const detailsElement = createElement('p', { className: 'muted' });
  const playButton = createButton(
    { className: 'button button-primary', onClick: () => playFrom(0, { shuffle: false }) },
    [createIcon('play', 16), createElement('span', { text: 'Play' })],
  );
  const shuffleButton = createButton(
    { className: 'button', onClick: () => playFrom(null, { shuffle: true }) },
    [createIcon('shuffle', 16), createElement('span', { text: 'Shuffle' })],
  );
  const playlistOptionsButton = createIconButton({
    icon: 'more',
    label: 'Playlist options',
    onClick: showPlaylistOptions,
  });
  const list = createElement('ol', { className: 'track-list' });
  const emptyMessage = createElement('div', { className: 'empty-state', attributes: { hidden: '' } }, [
    createElement('p', { text: 'This playlist is empty.' }),
    createElement('p', { className: 'muted', text: 'Use "Add to playlist" on a song in the Library.' }),
  ]);

  const element = createElement('section', { className: 'screen', attributes: { 'aria-label': 'Playlist' } }, [
    createElement('div', { className: 'screen-top' }, [
      createIconButton({ icon: 'back', label: 'Back to playlists', onClick: () => navigate('playlists') }),
      playlistOptionsButton,
    ]),
    nameElement,
    detailsElement,
    createElement('div', { className: 'button-row' }, [playButton, shuffleButton]),
    list,
    emptyMessage,
  ]);

  function currentPlaylist() {
    if (playlistId === null) {
      return null;
    }
    const playlist = store.getPlaylist(playlistId);
    if (playlist === null) {
      return null;
    }
    if (playlist.deletedAt !== null) {
      return null;
    }
    return playlist;
  }

  /** The playlist's songs that can be played, in order. */
  function playableTracks(playlist) {
    return store.playlistTracks(playlist).filter((record) => store.isPlayable(record.id));
  }

  /** startTrackId: the song to start with, or null for the first (or a random one when shuffling). */
  async function playFrom(startTrackId, { shuffle }) {
    const playlist = currentPlaylist();
    if (playlist === null) {
      return;
    }
    const tracks = playableTracks(playlist);
    if (tracks.length === 0) {
      showToast('None of these songs are on this phone yet. Sync to get them.');
      return;
    }

    if (player.queue.shuffleEnabled !== shuffle) {
      player.toggleShuffle();
    }

    let startIndex = 0;
    if (startTrackId !== null) {
      startIndex = Math.max(0, tracks.findIndex((record) => record.id === startTrackId));
    } else if (shuffle) {
      startIndex = Math.floor(Math.random() * tracks.length);
    }
    // Only a song tapped in the list counts as picked for the Playsesh, not
    // the first song of "Play" or "Shuffle".
    const startIsPick = startTrackId !== null;
    await player.playList(tracks, startIndex, { startIsPick });
  }

  function showPlaylistOptions() {
    const playlist = currentPlaylist();
    if (playlist === null) {
      return;
    }
    if (playlist.isCore === true) {
      return;
    }
    openActionSheet({
      label: 'Playlist options',
      header: createSheetHeader({ title: playlist.name, subtitle: describeOrigin(playlist.origin) }),
      actions: [
        { label: 'Rename', icon: 'edit', onSelect: () => askForNewName(playlist) },
        { label: 'Delete playlist', icon: 'trash', onSelect: () => confirmDelete(playlist) },
      ],
    });
  }

  function askForNewName(playlist) {
    openTextDialog({
      title: 'Rename playlist',
      fieldLabel: 'Name',
      initialValue: playlist.name,
      confirmLabel: 'Save',
      onConfirm: (name) => store.renamePlaylist(playlist.id, name),
    });
  }

  async function confirmDelete(playlist) {
    const confirmed = await openConfirmDialog({
      title: `Delete "${playlist.name}"?`,
      message: 'The songs stay on this phone and on your computer. The playlist is also deleted on the computer at the next sync.',
      confirmLabel: 'Delete',
    });
    if (!confirmed) {
      return;
    }
    const result = await store.deletePlaylist(playlist.id);
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    showToast(`"${playlist.name}" was deleted.`);
    navigate('playlists');
  }

  async function runEdit(editPromise) {
    const result = await editPromise;
    if (!result.ok) {
      showToast(result.error);
    }
  }

  /** "Remove from this playlist" for ordinary playlists; none for Liked Songs (Unlike does it). */
  function songExtraActions(playlist, index) {
    if (playlist.isCore === true) {
      return [];
    }
    return [
      {
        label: 'Remove from this playlist',
        icon: 'close',
        onSelect: () => runEdit(store.removeTrackFromPlaylistAt(playlist.id, index)),
      },
    ];
  }

  function createRow(playlist, trackId, index) {
    const record = store.getRecord(trackId);
    if (record === null) {
      // The phone has not heard of this song yet (the next sync brings it).
      return createElement('li', { className: 'track-row track-row-static is-unavailable' }, [
        createElement('div', { className: 'track-text' }, [
          createElement('div', { className: 'track-title', text: 'Unknown song' }),
          createElement('div', { className: 'track-subtitle', text: 'Sync to see this song' }),
        ]),
      ]);
    }

    const isPlayable = store.isPlayable(record.id);
    let subtitle = formatArtist(record);
    if (!isPlayable) {
      subtitle += ' · Not on this phone';
    }

    const current = player.current();
    const isCurrent = current !== null && current.id === record.id;
    const classNames = ['track-row'];
    if (isCurrent) {
      classNames.push('is-current');
    }
    if (!isPlayable) {
      classNames.push('is-unavailable');
    }

    const mainPart = createElement(
      'button',
      {
        className: 'track-main',
        attributes: { type: 'button', disabled: isPlayable ? null : '' },
        onClick: () => playFrom(record.id, { shuffle: false }),
      },
      [
        createArtwork(record, 'artwork-small'),
        createElement('div', { className: 'track-text' }, [
          createElement('div', { className: 'track-title', text: record.title }),
          createElement('div', { className: 'track-subtitle', text: subtitle }),
        ]),
        createElement('span', { className: 'track-duration', text: formatDuration(record.durationSec) }),
      ],
    );

    const optionsButton = createIconButton({
      icon: 'more',
      label: `Options for ${record.title}`,
      onClick: () => openSongOptions({ record, store, player, extraActions: songExtraActions(playlist, index) }),
    });

    if (playlist.isCore === true) {
      return createElement('li', { className: classNames.join(' ') }, [mainPart, optionsButton]);
    }

    const lastIndex = playlist.trackIds.length - 1;
    const moveUpButton = createIconButton({
      icon: 'arrowUp',
      label: `Move ${record.title} up`,
      className: 'icon-button icon-button-compact',
      size: 18,
      onClick: () => runEdit(store.movePlaylistTrack(playlist.id, index, index - 1)),
    });
    moveUpButton.disabled = index === 0;
    const moveDownButton = createIconButton({
      icon: 'arrowDown',
      label: `Move ${record.title} down`,
      className: 'icon-button icon-button-compact',
      size: 18,
      onClick: () => runEdit(store.movePlaylistTrack(playlist.id, index, index + 1)),
    });
    moveDownButton.disabled = index === lastIndex;

    return createElement('li', { className: classNames.join(' ') }, [mainPart, moveUpButton, moveDownButton, optionsButton]);
  }

  function render() {
    if (element.hidden) {
      return;
    }
    const playlist = currentPlaylist();
    if (playlist === null) {
      // Deleted (here, or on the computer by a sync), or the last liked song
      // was unliked (Liked Songs is then hidden): back to the list.
      navigate('playlists');
      return;
    }

    nameElement.textContent = playlist.name;
    playlistOptionsButton.hidden = playlist.isCore === true;
    const playableCount = playableTracks(playlist).length;
    let details = `${playlist.trackIds.length} ${playlist.trackIds.length === 1 ? 'song' : 'songs'} · ${describeOrigin(playlist.origin)}`;
    if (playableCount < playlist.trackIds.length) {
      details += ` · ${playableCount} on this phone`;
    }
    if (playlist.changedOnPhone) {
      details += ' · changes waiting to sync';
    }
    detailsElement.textContent = details;
    playButton.disabled = playableCount === 0;
    shuffleButton.disabled = playableCount === 0;

    const rows = playlist.trackIds.map((trackId, index) => createRow(playlist, trackId, index));
    list.replaceChildren(...rows);
    emptyMessage.hidden = playlist.trackIds.length > 0;
  }

  store.addEventListener('change', render);
  player.addEventListener('change', (event) => {
    if (event.detail.kind === 'track') {
      render();
    }
  });

  return {
    element,
    onShow: render,
    /** Chooses the playlist this screen shows (call before navigating to it). */
    setPlaylist(id) {
      playlistId = id;
    },
  };
}
