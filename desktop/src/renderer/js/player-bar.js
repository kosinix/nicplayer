// The player bar along the bottom of the window: current song, transport
// buttons, seek bar, shuffle/repeat and volume. Visible on every screen.

import { createButton, createElement } from './dom.js';
import { createArtwork, formatDuration } from './format.js';
import { createIcon } from './icons.js';

const REPEAT_LABELS = {
  off: 'Repeat: off',
  all: 'Repeat: all songs',
  one: 'Repeat: this song',
};

export function createPlayerBar(barElement, player, { toast }) {
  // --- Left: what is playing -----------------------------------------------

  const artworkSlot = createElement('div');
  const titleText = createElement('div', { className: 'player-title', text: 'Nothing playing' });
  const artistText = createElement('div', { className: 'player-artist', text: 'Pick a song in the Library' });
  const nowPlaying = createElement('div', { className: 'player-now-playing' }, [
    artworkSlot,
    createElement('div', { className: 'player-text' }, [titleText, artistText]),
  ]);

  // --- Center: buttons and seek bar ----------------------------------------

  const shuffleButton = createButton({ className: 'icon-button', label: 'Shuffle', onClick: () => player.toggleShuffle() }, [createIcon('shuffle', 18)]);
  const previousButton = createButton({ className: 'icon-button', label: 'Previous', onClick: () => player.previous() }, [createIcon('previous', 18)]);
  const playButton = createButton({ className: 'icon-button player-play-button', label: 'Play', onClick: () => player.togglePlayPause() }, [createIcon('play', 20)]);
  const nextButton = createButton({ className: 'icon-button', label: 'Next', onClick: () => player.next() }, [createIcon('next', 18)]);
  const repeatButton = createButton({ className: 'icon-button', label: REPEAT_LABELS.off, onClick: () => player.cycleRepeatMode() }, [createIcon('repeat', 18)]);

  const elapsedText = createElement('span', { text: '0:00' });
  const totalText = createElement('span', { text: '0:00' });
  const seekInput = createElement('input', {
    className: 'range-input',
    attributes: { type: 'range', min: 0, max: 0, step: 1, value: 0, 'aria-label': 'Seek' },
  });

  const center = createElement('div', { className: 'player-center' }, [
    createElement('div', { className: 'player-buttons' }, [shuffleButton, previousButton, playButton, nextButton, repeatButton]),
    createElement('div', { className: 'player-seek-row' }, [elapsedText, seekInput, totalText]),
  ]);

  // --- Right: volume -------------------------------------------------------

  const muteButton = createButton({ className: 'icon-button', label: 'Mute', onClick: () => player.toggleMute() }, [createIcon('volume', 18)]);
  const volumeInput = createElement('input', {
    className: 'range-input volume-input',
    attributes: { type: 'range', min: 0, max: 100, step: 1, 'aria-label': 'Volume' },
  });
  const right = createElement('div', { className: 'player-right' }, [muteButton, volumeInput]);

  barElement.replaceChildren(nowPlaying, center, right);

  // -------------------------------------------------------------------------
  // Updates from the player
  // -------------------------------------------------------------------------

  // While the user drags the seek bar, don't move it from under their finger.
  let isDraggingSeekBar = false;

  function renderTrack() {
    const track = player.currentTrack;
    artworkSlot.replaceChildren(createArtwork(track, ''));
    if (track === null) {
      titleText.textContent = 'Nothing playing';
      artistText.textContent = 'Pick a song in the Library';
      document.title = 'nicplayer';
    } else {
      titleText.textContent = track.title;
      titleText.title = track.title;
      let artistName = track.artist;
      if (artistName === '') {
        artistName = 'Unknown artist';
      }
      artistText.textContent = artistName;
      document.title = `${track.title} · nicplayer`;
    }
    renderState();
    renderTime();
  }

  function renderState() {
    const hasTrack = player.currentTrack !== null;
    for (const button of [playButton, previousButton, nextButton]) {
      button.disabled = !hasTrack;
    }
    seekInput.disabled = !hasTrack;

    let playIconName = 'play';
    let playLabel = 'Play';
    if (player.isPlaying) {
      playIconName = 'pause';
      playLabel = 'Pause';
    }
    playButton.replaceChildren(createIcon(playIconName, 20));
    playButton.setAttribute('aria-label', playLabel);
    playButton.title = `${playLabel} (Space)`;

    shuffleButton.setAttribute('aria-pressed', String(player.shuffleEnabled));

    const repeatMode = player.repeatMode;
    repeatButton.setAttribute('aria-pressed', String(repeatMode !== 'off'));
    repeatButton.setAttribute('aria-label', REPEAT_LABELS[repeatMode]);
    repeatButton.title = REPEAT_LABELS[repeatMode];
    let repeatIconName = 'repeat';
    if (repeatMode === 'one') {
      repeatIconName = 'repeatOne';
    }
    repeatButton.replaceChildren(createIcon(repeatIconName, 18));

    let volumeIconName = 'volume';
    let muteLabel = 'Mute';
    if (player.isMuted || player.volume === 0) {
      volumeIconName = 'volumeMuted';
      muteLabel = 'Unmute';
    }
    muteButton.replaceChildren(createIcon(volumeIconName, 18));
    muteButton.setAttribute('aria-label', muteLabel);
    muteButton.title = muteLabel;
    volumeInput.value = String(Math.round(player.volume * 100));
  }

  function renderTime() {
    const duration = player.duration;
    totalText.textContent = formatDuration(duration) || '0:00';
    if (isDraggingSeekBar) {
      return;
    }
    elapsedText.textContent = formatDuration(player.currentTime) || '0:00';
    seekInput.max = String(Math.floor(duration));
    seekInput.value = String(Math.floor(player.currentTime));
  }

  // -------------------------------------------------------------------------
  // Input from the user
  // -------------------------------------------------------------------------

  seekInput.addEventListener('input', () => {
    isDraggingSeekBar = true;
    elapsedText.textContent = formatDuration(Number(seekInput.value));
  });
  seekInput.addEventListener('change', () => {
    player.seek(Number(seekInput.value));
    isDraggingSeekBar = false;
  });
  volumeInput.addEventListener('input', () => {
    player.setVolume(Number(volumeInput.value) / 100);
  });

  player.addEventListener('trackchange', renderTrack);
  player.addEventListener('statechange', renderState);
  player.addEventListener('timeupdate', renderTime);
  player.addEventListener('error', (event) => toast.error(event.detail.message));

  renderTrack();
}
