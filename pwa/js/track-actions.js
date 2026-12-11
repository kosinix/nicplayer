// The song options sheet (⋮ on a song), shared by the Library and a playlist's
// screen: Play next, Like, Add to playlist, Remove from this phone, plus any
// extra actions the screen adds (e.g. "Remove from this playlist").

import { createSheetHeader, openActionSheet, openTextDialog, openTrackSheet, showToast } from './ui-parts.js';

/** "Add to playlist": the playlists, and "New playlist…" at the top. */
export function openAddToPlaylistSheet({ store, record }) {
  const playlistActions = store.visiblePlaylists().map((playlist) => ({
    label: playlist.name,
    icon: 'playlists',
    onSelect: () => addToPlaylist(store, playlist.id, record),
  }));

  const newPlaylistAction = {
    label: 'New playlist…',
    icon: 'plus',
    onSelect: () => createPlaylistWithSong(store, record),
  };

  openActionSheet({
    label: 'Add to playlist',
    header: createSheetHeader({ title: 'Add to playlist', subtitle: record.title }),
    actions: [newPlaylistAction, ...playlistActions],
  });
}

async function addToPlaylist(store, playlistId, record) {
  const result = await store.addTracksToPlaylist(playlistId, [record.id]);
  if (!result.ok) {
    showToast(result.error);
    return;
  }
  const playlist = store.getPlaylist(playlistId);
  if (result.addedCount === 0) {
    showToast(`"${record.title}" is already in "${playlist.name}".`);
    return;
  }
  showToast(`Added to "${playlist.name}".`);
}

function createPlaylistWithSong(store, record) {
  openTextDialog({
    title: 'New playlist',
    fieldLabel: 'Name',
    confirmLabel: 'Create',
    onConfirm: async (name) => {
      const created = await store.createPlaylist(name);
      if (!created.ok) {
        return created;
      }
      await addToPlaylist(store, created.playlist.id, record);
      return { ok: true };
    },
  });
}

/**
 * Opens the song options sheet.
 * @param {object} options
 * @param {object} options.record
 * @param {import('./library-store.js').LibraryStore} options.store
 * @param {import('./player.js').Player} options.player
 * @param {Array<{ label: string, icon: string, onSelect: () => void }>} [options.extraActions]
 */
export function openSongOptions({ record, store, player, extraActions = [] }) {
  const isPlayable = store.isPlayable(record.id);
  const actions = [];

  if (isPlayable) {
    actions.push({
      label: 'Play next',
      icon: 'next',
      onSelect: () => {
        player.playNext(record);
        showToast(`"${record.title}" plays next.`);
      },
    });
  }

  // Outline heart to like; filled heart when the song is already liked.
  let likeLabel = 'Like';
  let likeIcon = 'heart';
  if (record.liked) {
    likeLabel = 'Unlike';
    likeIcon = 'heartFilled';
  }
  actions.push({ label: likeLabel, icon: likeIcon, onSelect: () => store.toggleLiked(record.id) });
  actions.push({ label: 'Add to playlist', icon: 'plus', onSelect: () => openAddToPlaylistSheet({ store, record }) });
  actions.push(...extraActions);

  if (isPlayable) {
    actions.push({
      label: 'Remove from this phone',
      icon: 'trash',
      onSelect: async () => {
        await player.removeTrack(record.id);
        await store.removeFromPhone(record.id);
        showToast(`"${record.title}" was removed from this phone. It stays on your computer; Sync will not download it again.`);
      },
    });
  }

  openTrackSheet({ record, actions });
}
