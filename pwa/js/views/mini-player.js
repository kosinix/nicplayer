// The bar above the bottom tabs: current song, play/pause, next. Tapping it
// opens the Now playing screen.

import { createElement } from '../dom.js';
import { createIcon } from '../icons.js';
import { formatArtist } from '../format.js';
import { createArtwork, createIconButton } from '../ui-parts.js';

export function createMiniPlayer({ player, openNowPlaying }) {
  const progressFill = createElement('div', { className: 'mini-progress-fill' });
  const progressBar = createElement('div', { className: 'mini-progress' }, [progressFill]);

  const artworkSlot = createElement('div', { className: 'mini-artwork-slot' });
  const titleElement = createElement('div', { className: 'track-title' });
  const artistElement = createElement('div', { className: 'track-subtitle' });
  const openArea = createElement(
    'button',
    {
      className: 'mini-open',
      attributes: { type: 'button', 'aria-label': 'Open now playing' },
      onClick: openNowPlaying,
    },
    [artworkSlot, createElement('div', { className: 'mini-text' }, [titleElement, artistElement])],
  );

  const playPauseButton = createIconButton({
    icon: 'play',
    label: 'Play',
    onClick: () => player.togglePlayPause(),
  });
  const nextButton = createIconButton({ icon: 'next', label: 'Next song', onClick: () => player.next() });

  const element = createElement('div', { className: 'mini-player', attributes: { hidden: '' } }, [
    progressBar,
    createElement('div', { className: 'mini-row' }, [openArea, playPauseButton, nextButton]),
  ]);

  let shownTrackId = null;

  function renderTrack() {
    const track = player.current();
    element.hidden = track === null;
    if (track === null) {
      shownTrackId = null;
      return;
    }
    titleElement.textContent = track.title;
    artistElement.textContent = formatArtist(track);
    if (shownTrackId !== track.id) {
      artworkSlot.replaceChildren(createArtwork(track, 'artwork-small'));
      shownTrackId = track.id;
    }
  }

  function renderState() {
    const isPlaying = player.isPlaying();
    const label = isPlaying ? 'Pause' : 'Play';
    playPauseButton.replaceChildren(createIcon(isPlaying ? 'pause' : 'play', 22));
    playPauseButton.setAttribute('aria-label', label);
    playPauseButton.title = label;
  }

  function renderTime() {
    const duration = player.duration();
    let percent = 0;
    if (duration > 0) {
      percent = (player.currentTime() / duration) * 100;
    }
    progressFill.style.width = `${Math.min(100, percent)}%`;
  }

  player.addEventListener('change', (event) => {
    const kind = event.detail.kind;
    if (kind === 'track') {
      renderTrack();
      renderState();
      renderTime();
    }
    if (kind === 'state') {
      renderState();
    }
    if (kind === 'time') {
      renderTime();
    }
  });

  return { element };
}
