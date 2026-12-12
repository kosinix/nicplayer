// Building blocks for showing songs: a card (grid) and a row (list).
// Both carry data-track-id so markPlayingTrack() can highlight the current song.
//
// The song that is playing is shown by more than color (an amber title alone is
// not enough for people who can't tell colors apart): its artwork gets an
// equalizer badge, and its title starts with a "Now playing" label that only
// screen readers hear. Both stay hidden by CSS until the element has .is-playing.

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

/** The equalizer badge drawn over the artwork of the playing song. */
export function createNowPlayingBadge(iconSize) {
  return createElement('span', { className: 'now-playing-badge', attributes: { 'aria-hidden': 'true' } }, [
    createIcon('nowPlaying', iconSize),
  ]);
}

/** The song title, with a screen-reader-only "Now playing" label in front of it. */
export function createTrackTitle(track) {
  const nowPlayingLabel = createElement('span', { className: 'now-playing-label', text: 'Now playing: ' });
  return createElement('div', { className: 'track-title', attributes: { title: track.title } }, [
    nowPlayingLabel,
    track.title,
  ]);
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
    [createArtwork(track, 'artwork-card'), createNowPlayingBadge(14), playOverlay],
  );

  let subtitleText = describeArtist(track);
  if (subtitle !== undefined) {
    subtitleText = subtitle;
  }

  const text = createElement('div', { className: 'track-card-text' }, [
    createTrackTitle(track),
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
    [createArtwork(track, 'artwork-small'), createNowPlayingBadge(12), playOverlay],
  );

  const row = createElement('div', { className: 'track-row', attributes: { 'data-track-id': track.id } }, [
    artButton,
    createTrackTitle(track),
    createElement('div', { className: 'track-row-cell', text: describeArtist(track) }),
    createElement('div', { className: 'track-row-cell', text: formatDuration(track.durationSec) }),
    createElement('div', { className: 'track-row-cell', text: formatDate(track.addedAt) }),
    createMoreButton(context, track, onPlay, []),
  ]);
  // Double-click anywhere on the row plays it, like most desktop players.
  row.addEventListener('dblclick', onPlay);
  return row;
}

/**
 * Adds .is-playing (which shows the badge and the "Now playing" label) and
 * aria-current to the elements of the current song inside container.
 */
export function markPlayingTrack(container, trackId) {
  const elements = container.querySelectorAll('[data-track-id]');
  for (const element of elements) {
    const isCurrent = element.getAttribute('data-track-id') === trackId;
    element.classList.toggle('is-playing', isCurrent);
    if (isCurrent) {
      element.setAttribute('aria-current', 'true');
    } else {
      element.removeAttribute('aria-current');
    }
  }
}
