// Now playing (mockup "Phone: Now playing"): large art, title/artist, like,
// seek bar, shuffle / previous / play-pause / next / repeat, and Up next.
// Shown over the other screens; the ⌄ button (or the phone's Back) closes it.

import { createElement } from '../dom.js';
import { createIcon } from '../icons.js';
import { formatArtist, formatDuration } from '../format.js';
import { createArtwork, createIconButton } from '../ui-parts.js';

const UP_NEXT_LIMIT = 30;

export function createNowPlayingView({ player, store }) {
  const artworkSlot = createElement('div', { className: 'now-artwork-slot' });
  const titleElement = createElement('div', { className: 'now-title' });
  const artistElement = createElement('div', { className: 'now-artist' });
  const likeButton = createIconButton({ icon: 'heart', label: 'Like', onClick: toggleLike });

  const seekInput = createElement('input', {
    className: 'seek',
    attributes: { type: 'range', min: '0', max: '0', step: '0.1', value: '0', 'aria-label': 'Position in the song' },
  });
  const elapsedElement = createElement('span', { text: '0:00' });
  const durationElement = createElement('span', { text: '0:00' });

  const shuffleButton = createIconButton({ icon: 'shuffle', label: 'Shuffle', onClick: () => player.toggleShuffle() });
  const previousButton = createIconButton({ icon: 'previous', label: 'Previous song', onClick: () => player.previous() });
  const playPauseButton = createIconButton({
    icon: 'play',
    label: 'Play',
    className: 'play-button-large',
    size: 30,
    onClick: () => player.togglePlayPause(),
  });
  const nextButton = createIconButton({ icon: 'next', label: 'Next song', onClick: () => player.next() });
  const repeatButton = createIconButton({ icon: 'repeat', label: 'Repeat: off', onClick: () => player.cycleRepeatMode() });

  const errorElement = createElement('p', { className: 'message message-error', attributes: { hidden: '' } });
  const upNextList = createElement('ol', { className: 'track-list' });
  const upNextHeading = createElement('h3', { className: 'section-heading', text: 'Up next' });

  const closeButton = createIconButton({ icon: 'chevronDown', label: 'Close now playing', onClick: close });

  const element = createElement(
    'section',
    { className: 'now-playing', attributes: { hidden: '', 'aria-label': 'Now playing' } },
    [
      createElement('div', { className: 'now-top' }, [
        closeButton,
        createElement('span', { className: 'now-top-label', text: 'Now playing' }),
      ]),
      artworkSlot,
      createElement('div', { className: 'now-heading' }, [
        createElement('div', { className: 'now-heading-text' }, [titleElement, artistElement]),
        likeButton,
      ]),
      seekInput,
      createElement('div', { className: 'seek-times' }, [elapsedElement, durationElement]),
      createElement('div', { className: 'now-controls' }, [
        shuffleButton,
        previousButton,
        playPauseButton,
        nextButton,
        repeatButton,
      ]),
      errorElement,
      createElement('p', { className: 'now-source', text: 'Saved on this phone · MP3' }),
      upNextHeading,
      upNextList,
    ],
  );

  let isSeeking = false;
  let shownArtTrackId = null;

  seekInput.addEventListener('input', () => {
    isSeeking = true;
    elapsedElement.textContent = formatDuration(Number(seekInput.value));
  });
  seekInput.addEventListener('change', () => {
    player.seekTo(Number(seekInput.value));
    isSeeking = false;
  });

  function toggleLike() {
    const track = player.current();
    if (track === null) {
      return;
    }
    store.toggleLiked(track.id);
  }

  function renderTrack() {
    const track = player.current();
    if (track === null) {
      close();
      return;
    }
    // The queue holds copies; the store has the latest "liked" value.
    const record = store.getRecord(track.id) ?? track;
    titleElement.textContent = record.title;
    artistElement.textContent = formatArtist(record);

    if (shownArtTrackId !== record.id) {
      artworkSlot.replaceChildren(createArtwork(record, 'artwork-large'));
      shownArtTrackId = record.id;
    }

    likeButton.replaceChildren(createIcon(record.liked ? 'heartFilled' : 'heart', 22));
    likeButton.classList.toggle('is-active', record.liked);
    likeButton.setAttribute('aria-label', record.liked ? 'Unlike' : 'Like');

    renderUpNext();
  }

  function renderUpNext() {
    const upcoming = player.upNext().slice(0, UP_NEXT_LIMIT);
    upNextHeading.hidden = upcoming.length === 0;
    const rows = upcoming.map((track) =>
      createElement('li', { className: 'track-row track-row-static' }, [
        createArtwork(track, 'artwork-small'),
        createElement('div', { className: 'track-text' }, [
          createElement('div', { className: 'track-title', text: track.title }),
          createElement('div', { className: 'track-subtitle', text: formatArtist(track) }),
        ]),
        createElement('span', { className: 'track-duration', text: formatDuration(track.durationSec) }),
      ]),
    );
    upNextList.replaceChildren(...rows);
  }

  function renderState() {
    const isPlaying = player.isPlaying();
    const playLabel = isPlaying ? 'Pause' : 'Play';
    playPauseButton.replaceChildren(createIcon(isPlaying ? 'pause' : 'play', 30));
    playPauseButton.setAttribute('aria-label', playLabel);

    const shuffleOn = player.queue.shuffleEnabled;
    shuffleButton.classList.toggle('is-active', shuffleOn);
    shuffleButton.setAttribute('aria-pressed', String(shuffleOn));

    const repeatMode = player.queue.repeatMode;
    repeatButton.replaceChildren(createIcon(repeatMode === 'one' ? 'repeatOne' : 'repeat', 22));
    repeatButton.classList.toggle('is-active', repeatMode !== 'off');
    repeatButton.setAttribute('aria-label', `Repeat: ${repeatMode}`);

    errorElement.hidden = player.lastError === null;
    errorElement.textContent = player.lastError ?? '';
    renderUpNext();
  }

  function renderTime() {
    const duration = player.duration();
    seekInput.max = String(duration);
    durationElement.textContent = formatDuration(duration);
    if (isSeeking) {
      return;
    }
    seekInput.value = String(player.currentTime());
    elapsedElement.textContent = formatDuration(player.currentTime());
  }

  player.addEventListener('change', (event) => {
    if (element.hidden) {
      return;
    }
    const kind = event.detail.kind;
    if (kind === 'track') {
      renderTrack();
      renderState();
    }
    if (kind === 'state') {
      renderState();
    }
    renderTime();
  });

  store.addEventListener('change', () => {
    if (!element.hidden) {
      renderTrack();
    }
  });

  // The phone's Back gesture closes Now playing instead of leaving the app.
  window.addEventListener('popstate', () => {
    if (!element.hidden) {
      element.hidden = true;
    }
  });

  function open() {
    if (player.current() === null) {
      return;
    }
    element.hidden = false;
    history.pushState({ nowPlaying: true }, '');
    renderTrack();
    renderState();
    renderTime();
  }

  function close() {
    if (element.hidden) {
      return;
    }
    element.hidden = true;
    if (history.state?.nowPlaying === true) {
      history.back();
    }
  }

  return { element, open, close };
}
