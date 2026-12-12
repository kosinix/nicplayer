// What you can do with one song: the ⋮ menu and the actions behind it.
// Shared by the Library, the "Recently added" grid and playlists.
//
// context = { api, player, library, toast, events } (built in app.js).
// context.events fires 'playlists-changed' when a playlist's songs changed.

import { choosePlaylist, confirmAction, editTitleAndArtist } from './dialogs.js';
import { formatTrackName } from './format.js';
import { openPopupMenu } from './popup-menu.js';

export async function addTrackToPlaylist(context, track) {
  const listResult = await context.api.playlists.list();
  if (!listResult.ok) {
    context.toast.error(listResult.error);
    return;
  }

  const choice = await choosePlaylist(listResult.playlists, formatTrackName(track));
  if (choice === null) {
    return;
  }

  let playlistId = choice.playlistId;
  let playlistName = null;
  if (choice.newPlaylistName !== undefined) {
    const createResult = await context.api.playlists.create(choice.newPlaylistName);
    if (!createResult.ok) {
      context.toast.error(createResult.error);
      return;
    }
    playlistId = createResult.playlist.id;
    playlistName = createResult.playlist.name;
  } else {
    const chosenPlaylist = listResult.playlists.find((playlist) => playlist.id === playlistId);
    playlistName = chosenPlaylist.name;
  }

  const addResult = await context.api.playlists.addTracks(playlistId, [track.id]);
  if (!addResult.ok) {
    context.toast.error(addResult.error);
    return;
  }
  if (addResult.addedCount === 0) {
    context.toast.info(`"${track.title}" is already in ${playlistName}.`);
  } else {
    context.toast.info(`Added "${track.title}" to ${playlistName}.`);
  }
  context.events.dispatchEvent(new CustomEvent('playlists-changed'));
}

export async function editTrack(context, track) {
  const newTags = await editTitleAndArtist(track);
  if (newTags === null) {
    return;
  }
  const result = await context.api.updateTrackTags(track.id, newTags);
  if (!result.ok) {
    context.toast.error(result.error);
    return;
  }
  context.player.updateTrack(result.track);
  await context.library.reload();
  context.events.dispatchEvent(new CustomEvent('playlists-changed'));
  context.toast.info('Saved the new title and artist.');
}

export async function deleteTrack(context, track) {
  const confirmed = await confirmAction({
    title: 'Delete from library?',
    message:
      `"${formatTrackName(track)}" will be removed from the library and from every playlist. ` +
      'The song file and its album art go to the Recycle Bin, so you can still restore the files from there.',
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!confirmed) {
    return;
  }
  const result = await context.api.deleteTrack(track.id);
  if (!result.ok) {
    context.toast.error(result.error);
    return;
  }
  context.player.removeTrack(track.id);
  await context.library.reload();
  context.events.dispatchEvent(new CustomEvent('playlists-changed'));
  context.toast.info(`Deleted "${track.title}".`);
}

/**
 * Opens the menu for a song (⋮ button or right-click).
 * options.onPlay: plays the song in its list (Library order, playlist order, ...).
 * options.extraItems: more menu items, added at the end (e.g. "Remove from playlist").
 * options.point, options.returnFocusTo: passed to openPopupMenu (right-click).
 */
export function openTrackMenu(context, anchorElement, track, { onPlay, extraItems = [], point, returnFocusTo }) {
  const items = [
    { label: 'Play', icon: 'play', onSelect: onPlay },
    { label: 'Play next', icon: 'next', onSelect: () => {
      context.player.playNext(track);
      context.toast.info(`"${track.title}" will play next.`);
    } },
    { label: 'Add to playlist…', icon: 'plus', onSelect: () => addTrackToPlaylist(context, track) },
    'separator',
    { label: 'Edit title and artist…', icon: 'edit', onSelect: () => editTrack(context, track) },
    { label: 'Delete from library…', icon: 'trash', danger: true, onSelect: () => deleteTrack(context, track) },
  ];
  if (extraItems.length > 0) {
    items.push('separator', ...extraItems);
  }
  openPopupMenu(anchorElement, items, { point, returnFocusTo });
}
