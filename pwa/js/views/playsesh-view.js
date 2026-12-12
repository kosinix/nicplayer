// One Playsesh: its songs in the order you picked them, Play (in that order,
// repeating), and ⋮ for "Keep as playlist" / "Delete Playsesh". Songs that are
// not on this phone are greyed out and skipped when playing.
// A Playsesh stays on this phone: it is not sent to the computer (a playlist
// made with "Keep as playlist" is).

import { createButton, createElement } from '../dom.js';
import { createIcon } from '../icons.js';
import { formatArtist, formatDuration } from '../format.js';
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

function songCountText(count) {
  if (count === 1) {
    return '1 song';
  }
  return `${count} songs`;
}

export function createPlayseshView({ store, player, navigate, openPlaylist }) {
  let playseshId = null;

  const nameElement = createElement('h1', { className: 'playlist-name' });
  const detailsElement = createElement('p', { className: 'muted' });
  const playButton = createButton(
    { className: 'button button-primary', onClick: () => playFrom(null) },
    [createIcon('play', 16), createElement('span', { text: 'Play' })],
  );
  const optionsButton = createIconButton({
    icon: 'more',
    label: 'Playsesh options',
    onClick: showPlayseshOptions,
  });
  const list = createElement('ol', { className: 'track-list' });

  const element = createElement('section', { className: 'screen', attributes: { 'aria-label': 'Playsesh' } }, [
    createElement('div', { className: 'screen-top' }, [
      createIconButton({ icon: 'back', label: 'Back to playlists', onClick: () => navigate('playlists') }),
      optionsButton,
    ]),
    nameElement,
    detailsElement,
    createElement('div', { className: 'button-row' }, [playButton]),
    list,
  ]);

  function currentPlaysesh() {
    if (playseshId === null) {
      return null;
    }
    return store.getPlaysesh(playseshId);
  }

  function playableTracks(playsesh) {
    return store.playlistTracks(playsesh).filter((record) => store.isPlayable(record.id));
  }

  /** startTrackId: the song to start with, or null for the first. */
  async function playFrom(startTrackId) {
    const playsesh = currentPlaysesh();
    if (playsesh === null) {
      return;
    }
    const tracks = playableTracks(playsesh);
    if (tracks.length === 0) {
      showToast('None of these songs are on this phone any more.');
      return;
    }
    let startIndex = 0;
    if (startTrackId !== null) {
      startIndex = Math.max(0, tracks.findIndex((record) => record.id === startTrackId));
    }
    await player.playPlaysesh(playsesh.id, tracks, startIndex);
  }

  function showPlayseshOptions() {
    const playsesh = currentPlaysesh();
    if (playsesh === null) {
      return;
    }
    const description = store.describePlaysesh(playsesh);
    openActionSheet({
      label: 'Playsesh options',
      header: createSheetHeader({ title: `Playsesh · ${description.title}`, subtitle: songCountText(playsesh.trackIds.length) }),
      actions: [
        { label: 'Keep as playlist', icon: 'playlists', onSelect: () => askForPlaylistName(playsesh, description) },
        { label: 'Delete Playsesh', icon: 'trash', onSelect: () => confirmDelete(playsesh, description) },
      ],
    });
  }

  function askForPlaylistName(playsesh, description) {
    openTextDialog({
      title: 'Keep as playlist',
      fieldLabel: 'Playlist name',
      initialValue: `Playsesh ${description.title}`,
      confirmLabel: 'Create',
      onConfirm: async (name) => {
        const result = await store.keepPlayseshAsPlaylist(playsesh.id, name);
        if (result.ok) {
          showToast(`"${result.playlist.name}" was made. It goes to your computer at the next sync.`);
          openPlaylist(result.playlist.id);
        }
        return result;
      },
    });
  }

  async function confirmDelete(playsesh, description) {
    const confirmed = await openConfirmDialog({
      title: `Delete the Playsesh "${description.title}"?`,
      message: 'The songs stay on this phone. Only this list of picks is deleted.',
      confirmLabel: 'Delete',
    });
    if (!confirmed) {
      return;
    }
    await store.deletePlaysesh(playsesh.id);
    showToast('The Playsesh was deleted.');
    navigate('playlists');
  }

  async function removeSong(playsesh, record) {
    const result = await store.removeTrackFromPlaysesh(playsesh.id, record.id);
    if (!result.ok) {
      showToast(result.error);
    }
  }

  function createRow(playsesh, trackId) {
    const record = store.getRecord(trackId);
    if (record === null) {
      return createElement('li', { className: 'track-row track-row-static is-unavailable' }, [
        createElement('div', { className: 'track-text' }, [
          createElement('div', { className: 'track-title', text: 'Unknown song' }),
          createElement('div', { className: 'track-subtitle', text: 'No longer in your library' }),
        ]),
      ]);
    }

    const isPlayable = store.isPlayable(record.id);
    let subtitle = formatArtist(record);
    if (!isPlayable) {
      subtitle += ' · Not on this phone';
    }
    const skipCount = playsesh.skipCounts[record.id] ?? 0;
    if (skipCount > 0) {
      subtitle += ` · skipped ${skipCount}×`;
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
        onClick: () => playFrom(record.id),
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

    const songOptionsButton = createIconButton({
      icon: 'more',
      label: `Options for ${record.title}`,
      onClick: () => openSongOptions({
        record,
        store,
        player,
        extraActions: [
          { label: 'Remove from this Playsesh', icon: 'close', onSelect: () => removeSong(playsesh, record) },
        ],
      }),
    });

    return createElement('li', { className: classNames.join(' ') }, [mainPart, songOptionsButton]);
  }

  function render() {
    if (element.hidden) {
      return;
    }
    const playsesh = currentPlaysesh();
    if (playsesh === null) {
      // Deleted, or its last song was taken out: back to the list.
      navigate('playlists');
      return;
    }

    const description = store.describePlaysesh(playsesh);
    nameElement.textContent = `Playsesh · ${description.title}`;

    const detailParts = [songCountText(playsesh.trackIds.length)];
    const playableCount = playableTracks(playsesh).length;
    if (playableCount < playsesh.trackIds.length) {
      detailParts.push(`${playableCount} on this phone`);
    }
    if (description.artists !== '') {
      detailParts.push(description.artists);
    }
    detailsElement.textContent = detailParts.join(' · ');
    playButton.disabled = playableCount === 0;

    const rows = playsesh.trackIds.map((trackId) => createRow(playsesh, trackId));
    list.replaceChildren(...rows);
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
    /** Chooses the Playsesh this screen shows (call before navigating to it). */
    setPlaysesh(id) {
      playseshId = id;
    },
  };
}
