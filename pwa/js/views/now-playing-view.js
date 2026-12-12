// Now playing (mockup "Phone: Now playing"): large art, title/artist, like,
// seek bar, shuffle / previous / play-pause / next / repeat, and Up next.
// Shown over the other screens; the ⌄ button, the phone's Back, or a swipe
// down on the top bar or the artwork closes it. ⋯ opens the song options.

import { createElement } from '../dom.js';
import { createIcon } from '../icons.js';
import { formatArtist, formatDuration } from '../format.js';
import { openSongOptions } from '../track-actions.js';
import { createArtwork, createIconButton } from '../ui-parts.js';

const UP_NEXT_LIMIT = 30;

// Swipe down to close: how far the finger must move before it counts as a
// drag (so a tap stays a tap), and how far or how fast a drag must go to close.
const DRAG_START_DISTANCE_PX = 8;
const CLOSE_DISTANCE_PX = 120;
const CLOSE_SPEED_PX_PER_MS = 0.5;
const SNAP_BACK_MS = 200;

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
  repeatButton.setAttribute('aria-pressed', 'false');
  shuffleButton.setAttribute('aria-pressed', 'false');

  const errorElement = createElement('p', { className: 'message message-error', attributes: { hidden: '' } });
  const upNextList = createElement('ol', { className: 'track-list' });
  const upNextHeading = createElement('h3', { className: 'section-heading', text: 'Up next' });

  const closeButton = createIconButton({ icon: 'chevronDown', label: 'Close now playing', onClick: close });
  const optionsButton = createIconButton({ icon: 'more', label: 'Song options', onClick: openOptions });

  // The top bar has no visible title: the screen itself says what it is.
  // The section keeps its "Now playing" name for screen readers.
  const topBar = createElement('div', { className: 'now-top' }, [closeButton, optionsButton]);

  const element = createElement(
    'section',
    { className: 'now-playing', attributes: { hidden: '', 'aria-label': 'Now playing' } },
    [
      topBar,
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
  // The whole second last given to screen readers; the seek bar's spoken value
  // changes only when this does, not on every time update.
  let spokenSecond = null;

  seekInput.addEventListener('input', () => {
    isSeeking = true;
    const position = Number(seekInput.value);
    elapsedElement.textContent = formatDuration(position);
    renderSeekBar(position, player.duration());
  });
  seekInput.addEventListener('change', () => {
    player.seekTo(Number(seekInput.value));
    isSeeking = false;
  });

  /**
   * Paints the played part of the seek bar and sets what a screen reader says
   * ("0:11 of 3:13" rather than "11.3").
   */
  function renderSeekBar(position, duration) {
    let playedPercent = 0;
    if (duration > 0) {
      playedPercent = (position / duration) * 100;
    }
    seekInput.style.setProperty('--seek-played', `${playedPercent}%`);

    const wholeSecond = Math.floor(position);
    if (wholeSecond === spokenSecond) {
      return;
    }
    spokenSecond = wholeSecond;
    const spokenText = `${formatDuration(position)} of ${formatDuration(duration)}`;
    seekInput.setAttribute('aria-valuetext', spokenText);
  }

  function openOptions() {
    const track = player.current();
    if (track === null) {
      return;
    }
    // The queue holds copies; the store has the latest record.
    const record = store.getRecord(track.id) ?? track;
    openSongOptions({ record, store, player });
  }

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
    const repeatOn = repeatMode !== 'off';
    const repeatOne = repeatMode === 'one';
    repeatButton.replaceChildren(createIcon(repeatOne ? 'repeatOne' : 'repeat', 22));
    repeatButton.classList.toggle('is-active', repeatOn);
    repeatButton.classList.toggle('is-repeat-one', repeatOne);
    repeatButton.setAttribute('aria-pressed', String(repeatOn));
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
    const position = player.currentTime();
    seekInput.value = String(position);
    elapsedElement.textContent = formatDuration(position);
    renderSeekBar(position, duration);
  }

  // ---------- Swipe down to close ----------
  // A drag starts on the top bar or the artwork (not the seek bar, which sits
  // lower). While the screen is scrolled down, the same drag scrolls it back up
  // instead, because these areas turn off the browser's own touch scrolling.

  let drag = null;
  let suppressNextClick = false;

  function onDragStart(event) {
    const isMainButton = event.button === 0;
    if (!isMainButton) {
      return;
    }
    drag = {
      pointerId: event.pointerId,
      startY: event.clientY,
      lastY: event.clientY,
      startTime: event.timeStamp,
      isDragging: false,
      isScrolling: element.scrollTop > 0,
    };
  }

  function onDragMove(event) {
    if (drag === null) {
      return;
    }
    if (event.pointerId !== drag.pointerId) {
      return;
    }

    if (drag.isScrolling) {
      const stepY = event.clientY - drag.lastY;
      element.scrollTop -= stepY;
      drag.lastY = event.clientY;
      return;
    }
    const distanceY = event.clientY - drag.startY;
    if (!drag.isDragging) {
      // Moving up scrolls the screen (towards Up next), as a normal swipe would.
      const movedUpFarEnough = distanceY < -DRAG_START_DISTANCE_PX;
      if (movedUpFarEnough) {
        drag.isScrolling = true;
        element.scrollTop -= event.clientY - drag.lastY;
        drag.lastY = event.clientY;
        return;
      }
      const movedDownFarEnough = distanceY > DRAG_START_DISTANCE_PX;
      if (!movedDownFarEnough) {
        return;
      }
      drag.isDragging = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      element.style.transition = 'none';
    }

    const offsetY = Math.max(0, distanceY);
    element.style.transform = `translateY(${offsetY}px)`;
  }

  function onDragEnd(event) {
    if (drag === null) {
      return;
    }
    if (event.pointerId !== drag.pointerId) {
      return;
    }
    const finishedDrag = drag;
    drag = null;
    if (!finishedDrag.isDragging) {
      return;
    }
    // The click (if any) follows pointerup in the same task; clear the flag
    // afterwards in case no click comes.
    suppressNextClick = true;
    setTimeout(() => {
      suppressNextClick = false;
    }, 0);

    const distanceY = event.clientY - finishedDrag.startY;
    const elapsedMs = Math.max(1, event.timeStamp - finishedDrag.startTime);
    const speed = distanceY / elapsedMs;
    const draggedFarEnough = distanceY > CLOSE_DISTANCE_PX;
    const flickedFastEnough = speed > CLOSE_SPEED_PX_PER_MS;
    const isCancelled = event.type === 'pointercancel';

    if (isCancelled) {
      snapBack();
      return;
    }
    if (draggedFarEnough) {
      close();
      return;
    }
    if (flickedFastEnough) {
      close();
      return;
    }
    snapBack();
  }

  function snapBack() {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) {
      element.style.transition = 'none';
    } else {
      element.style.transition = `transform ${SNAP_BACK_MS}ms ease-out`;
    }
    element.style.transform = '';
  }

  function resetDragPosition() {
    drag = null;
    element.style.transition = '';
    element.style.transform = '';
  }

  for (const dragArea of [topBar, artworkSlot]) {
    dragArea.classList.add('now-drag-area');
    dragArea.addEventListener('pointerdown', onDragStart);
    dragArea.addEventListener('pointermove', onDragMove);
    dragArea.addEventListener('pointerup', onDragEnd);
    dragArea.addEventListener('pointercancel', onDragEnd);
  }

  // A drag that starts or ends on ⌄ or ⋯ must not also press that button.
  topBar.addEventListener(
    'click',
    (event) => {
      if (!suppressNextClick) {
        return;
      }
      suppressNextClick = false;
      event.stopPropagation();
      event.preventDefault();
    },
    true,
  );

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
      resetDragPosition();
    }
  });

  function open() {
    if (player.current() === null) {
      return;
    }
    resetDragPosition();
    spokenSecond = null;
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
    resetDragPosition();
    if (history.state?.nowPlaying === true) {
      history.back();
    }
  }

  return { element, open, close };
}
