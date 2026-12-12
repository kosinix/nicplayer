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
import { deleteTrack, openTrackMenu } from './track-actions.js';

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

/**
 * Right-click on element (or Shift+F10 / the Menu key while something inside it
 * has focus) opens the same menu as its ⋮ button.
 * - Mouse: the menu opens at the pointer.
 * - Keyboard: Chromium reports button -1; the menu opens under the ⋮ button.
 * Escape gives focus back to what had it, or to primaryButton.
 */
export function attachTrackContextMenu(context, element, track, { onPlay, extraItems, moreButton, primaryButton }) {
  element.addEventListener('contextmenu', (event) => {
    event.preventDefault();

    let returnFocusTo = primaryButton;
    const focusIsInside = element.contains(document.activeElement);
    if (focusIsInside) {
      returnFocusTo = document.activeElement;
    }

    const openedByKeyboard = event.button === -1;
    if (openedByKeyboard) {
      openTrackMenu(context, moreButton, track, { onPlay, extraItems, returnFocusTo });
      return;
    }
    const point = { x: event.clientX, y: event.clientY };
    openTrackMenu(context, moreButton, track, { onPlay, extraItems, point, returnFocusTo });
  });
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
  const moreButton = createMoreButton(context, track, onPlay, []);
  const footer = createElement('div', { className: 'track-card-footer' }, [text, moreButton]);

  const card = createElement(
    'div',
    { className: 'track-card', attributes: { 'data-track-id': track.id } },
    [artButton, footer],
  );
  attachTrackContextMenu(context, card, track, { onPlay, extraItems: [], moreButton, primaryButton: artButton });
  return card;
}

/**
 * The "#" cell of a list row: a button that shows one of four things, chosen by
 * CSS from the row's state (see "Track number cell" in app.css):
 *
 *   row state                  not hovered    hovered
 *   not the current song       the number     play icon
 *   current song, playing      equalizer      pause icon
 *   current song, paused       equalizer      play icon
 *
 * Its label ("Play …" / "Pause …") is kept up to date by updateTrackRowPlayback().
 */
function createTrackNumberButton(track, number) {
  const button = createButton({ className: 'track-number-button', label: `Play ${track.title}` }, [
    createElement('span', { className: 'track-number-text', text: String(number) }),
    createElement('span', { className: 'track-number-icon track-number-play' }, [createIcon('play', 14)]),
    createElement('span', { className: 'track-number-icon track-number-pause' }, [createIcon('pause', 14)]),
    createElement('span', { className: 'track-number-icon track-number-equalizer' }, [createIcon('nowPlaying', 16)]),
  ]);
  button.setAttribute('data-track-title', track.title);
  return button;
}

/**
 * A list row: number, art, title, artist, duration, date added, ⋮ menu.
 * number: the row's position in the list as shown (1, 2, 3, ...).
 * A single click anywhere on the row (except the ⋮ button) plays the song, or
 * pauses/resumes it when it is already the current song.
 * Keyboard inside the row: ←/→ move between the "#" button and ⋮, Delete asks to
 * delete the song, Shift+F10 or the Menu key opens its menu. Moving between rows
 * (↑/↓) is up to the list (library-view.js).
 */
export function createTrackRow(context, track, { onPlay, number }) {
  const numberButton = createTrackNumberButton(track, number);
  const moreButton = createMoreButton(context, track, onPlay, []);

  const row = createElement('div', { className: 'track-row', attributes: { 'data-track-id': track.id } }, [
    numberButton,
    createArtwork(track, 'artwork-small'),
    createTrackTitle(track),
    createElement('div', { className: 'track-row-cell', text: describeArtist(track) }),
    createElement('div', { className: 'track-row-cell', text: formatDuration(track.durationSec) }),
    createElement('div', { className: 'track-row-cell', text: formatDate(track.addedAt) }),
    moreButton,
  ]);

  row.addEventListener('click', (event) => {
    // A double-click sends two clicks: the second one would pause the song the
    // first one just started, so only the first click of a series counts.
    const isRepeatedClick = event.detail > 1;
    if (isRepeatedClick) {
      return;
    }
    // The ⋮ button opens its menu; it must not also play the song.
    const clickedButton = event.target.closest('button');
    const clickedAnotherButton = clickedButton !== null && clickedButton !== numberButton;
    if (clickedAnotherButton) {
      return;
    }

    const currentTrack = context.player.currentTrack;
    let isCurrentSong = false;
    if (currentTrack !== null) {
      isCurrentSong = currentTrack.id === track.id;
    }
    if (isCurrentSong) {
      context.player.togglePlayPause();
    } else {
      onPlay();
    }
  });

  row.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight' && event.target === numberButton) {
      event.preventDefault();
      moreButton.focus();
      return;
    }
    if (event.key === 'ArrowLeft' && event.target === moreButton) {
      event.preventDefault();
      numberButton.focus();
      return;
    }
    if (event.key === 'Delete') {
      event.preventDefault();
      deleteTrack(context, track);
    }
  });

  attachTrackContextMenu(context, row, track, { onPlay, extraItems: [], moreButton, primaryButton: numberButton });
  return row;
}

/** Changes the number in a row's "#" cell (rows are reused when the list is re-sorted or searched). */
export function setTrackRowNumber(row, number) {
  row.querySelector('.track-number-text').textContent = String(number);
}

/**
 * Marks the current song (markPlayingTrack) and, for list rows, whether it is
 * paused: .is-paused switches the hover icon from pause to play. Also updates
 * the label of each row's "#" button to say what a click will do.
 */
export function updateTrackRowPlayback(container, trackId, isPlaying) {
  markPlayingTrack(container, trackId);

  const rows = container.querySelectorAll('.track-row');
  for (const row of rows) {
    const isCurrent = row.classList.contains('is-playing');
    const isPausedCurrent = isCurrent && !isPlaying;
    row.classList.toggle('is-paused', isPausedCurrent);

    const numberButton = row.querySelector('.track-number-button');
    const trackTitle = numberButton.getAttribute('data-track-title');
    let label = `Play ${trackTitle}`;
    if (isCurrent && isPlaying) {
      label = `Pause ${trackTitle}`;
    }
    numberButton.setAttribute('aria-label', label);
    numberButton.setAttribute('title', label);
  }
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
