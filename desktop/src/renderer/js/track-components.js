// Building blocks for showing songs: a card (grid) and a row (list).
// Both carry data-track-id so markPlayingTrack() can highlight the current song.

import { createButton, createElement } from './dom.js';
import { createArtwork, formatDate, formatDuration } from './format.js';
import { createIcon } from './icons.js';
import { openTrackMenu } from './track-actions.js';

export function createMoreButton(context, track, onPlay, extraItems) {
  const button = createButton(
    { className: 'icon-button', label: `More options for ${track.title}` },
    [createIcon('more', 18)],
  );
  button.addEventListener('click', () => {
    openTrackMenu(context, button, track, { onPlay, extraItems });
  });
  return button;
}

function describeArtist(track) {
  if (track.artist === '') {
    return 'Unknown artist';
  }
  return track.artist;
}

/** A grid card: square art with a play button, title, artist, ⋮ menu. */
export function createTrackCard(context, track, { onPlay, subtitle }) {
  const playOverlay = createElement('span', { className: 'play-overlay' }, [createIcon('play', 18)]);
  const artButton = createButton(
    { className: 'track-card-art-button', label: `Play ${track.title}`, onClick: onPlay },
    [createArtwork(track, 'artwork-card'), playOverlay],
  );

  let subtitleText = describeArtist(track);
  if (subtitle !== undefined) {
    subtitleText = subtitle;
  }

  const text = createElement('div', { className: 'track-card-text' }, [
    createElement('div', { className: 'track-title', text: track.title, attributes: { title: track.title } }),
    createElement('div', { className: 'track-artist', text: subtitleText }),
  ]);
  const footer = createElement('div', { className: 'track-card-footer' }, [
    text,
    createMoreButton(context, track, onPlay, []),
  ]);

  return createElement(
    'div',
    { className: 'track-card', attributes: { 'data-track-id': track.id } },
    [artButton, footer],
  );
}

/** A list row: art (click to play), title, artist, duration, date added, ⋮ menu. */
export function createTrackRow(context, track, { onPlay }) {
  const playOverlay = createElement('span', { className: 'play-overlay' }, [createIcon('play', 16)]);
  const artButton = createButton(
    { className: 'track-row-art-button', label: `Play ${track.title}`, onClick: onPlay },
    [createArtwork(track, 'artwork-small'), playOverlay],
  );

  const row = createElement('div', { className: 'track-row', attributes: { 'data-track-id': track.id } }, [
    artButton,
    createElement('div', { className: 'track-title', text: track.title, attributes: { title: track.title } }),
    createElement('div', { className: 'track-row-cell', text: describeArtist(track) }),
    createElement('div', { className: 'track-row-cell', text: formatDuration(track.durationSec) }),
    createElement('div', { className: 'track-row-cell', text: formatDate(track.addedAt) }),
    createMoreButton(context, track, onPlay, []),
  ]);
  // Double-click anywhere on the row plays it, like most desktop players.
  row.addEventListener('dblclick', onPlay);
  return row;
}

/** Adds .is-playing to the elements of the current song inside container. */
export function markPlayingTrack(container, trackId) {
  const elements = container.querySelectorAll('[data-track-id]');
  for (const element of elements) {
    const isCurrent = element.getAttribute('data-track-id') === trackId;
    element.classList.toggle('is-playing', isCurrent);
  }
}
