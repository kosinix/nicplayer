// The music player: one <audio> element, the PlayQueue, and the lock-screen
// controls (Media Session API).
//
// Songs always play from the phone's own storage (OPFS), never from the
// computer: the MP3 File becomes an object URL, which is revoked as soon as the
// next song is loaded so the memory is freed.

import { PlayQueue } from './play-queue.js';
import { readAudioFile } from './track-files.js';
import { getArtworkForMediaSession } from './art-urls.js';
import { formatArtist } from './format.js';

const RESTART_INSTEAD_OF_PREVIOUS_AFTER_SECONDS = 3;
const SEEK_STEP_SECONDS = 10;

export class Player extends EventTarget {
  /**
   * @param {HTMLAudioElement} audioElement
   * @param {import('./library-store.js').LibraryStore} store
   */
  constructor(audioElement, store) {
    super();
    this.audio = audioElement;
    this.store = store;
    this.queue = new PlayQueue();
    this.currentAudioUrl = null;
    this.lastError = null;
    // Counts loads so a slow load that finishes after a newer one is ignored.
    this.loadCounter = 0;

    this.audio.addEventListener('play', () => this.handlePlayingStateChange());
    this.audio.addEventListener('pause', () => this.handlePlayingStateChange());
    this.audio.addEventListener('ended', () => this.handleEnded());
    this.audio.addEventListener('timeupdate', () => this.notify('time'));
    this.audio.addEventListener('loadedmetadata', () => this.updatePositionState());
    this.audio.addEventListener('seeked', () => this.updatePositionState());
    this.audio.addEventListener('error', () => this.handleAudioError());

    this.registerMediaSessionHandlers();
  }

  /** kind: 'track' (song or queue changed), 'state' (play/pause, modes), 'time'. */
  notify(kind) {
    this.dispatchEvent(new CustomEvent('change', { detail: { kind } }));
  }

  current() {
    return this.queue.current();
  }

  isPlaying() {
    return !this.audio.paused;
  }

  currentTime() {
    return this.audio.currentTime;
  }

  duration() {
    const duration = this.audio.duration;
    if (Number.isFinite(duration)) {
      return duration;
    }
    const track = this.current();
    if (track !== null && typeof track.durationSec === 'number') {
      return track.durationSec;
    }
    return 0;
  }

  // -------------------------------------------------------------------------
  // Commands (from buttons and the lock screen)
  // -------------------------------------------------------------------------

  /** Plays `tracks` starting at tracks[startIndex]. */
  async playList(tracks, startIndex) {
    this.queue.setTracks(tracks, startIndex);
    await this.loadCurrentTrack({ autoplay: true });
  }

  /** "Play next": the song plays after the current one. */
  playNext(track) {
    const wasEmpty = this.queue.isEmpty();
    this.queue.insertNext(track);
    if (wasEmpty) {
      this.loadCurrentTrack({ autoplay: true });
      return;
    }
    this.notify('track');
  }

  togglePlayPause() {
    if (this.current() === null) {
      return;
    }
    if (this.audio.paused) {
      this.startPlayback();
    } else {
      this.audio.pause();
    }
  }

  async next() {
    const skippedTrack = this.current();
    const isBeforeTheEnd = !this.audio.ended;
    if (skippedTrack !== null && isBeforeTheEnd) {
      this.store.recordEvent(skippedTrack.id, 'skip').catch(() => {});
    }

    const nextTrack = this.queue.moveToNext({ automatic: false });
    if (nextTrack === null) {
      this.audio.pause();
      return;
    }
    await this.loadCurrentTrack({ autoplay: true });
  }

  async previous() {
    // Like most players: "previous" first restarts the current song.
    if (this.audio.currentTime > RESTART_INSTEAD_OF_PREVIOUS_AFTER_SECONDS) {
      this.seekTo(0);
      return;
    }
    this.queue.moveToPrevious();
    await this.loadCurrentTrack({ autoplay: true });
  }

  seekTo(seconds) {
    const duration = this.duration();
    const clampedSeconds = Math.min(Math.max(0, seconds), duration);
    this.audio.currentTime = clampedSeconds;
    this.notify('time');
  }

  toggleShuffle() {
    this.queue.setShuffle(!this.queue.shuffleEnabled);
    this.notify('state');
  }

  cycleRepeatMode() {
    this.queue.cycleRepeatMode();
    this.notify('state');
  }

  /** Songs after the current one, in play order (for "Up next"). */
  upNext() {
    const upcoming = [];
    for (let position = this.queue.position + 1; position < this.queue.order.length; position += 1) {
      const trackIndex = this.queue.order[position];
      upcoming.push(this.queue.tracks[trackIndex]);
    }
    return upcoming;
  }

  /** Called when a song's record changed (title edited on the computer, liked, ...). */
  updateTrack(updatedTrack) {
    this.queue.updateTrack(updatedTrack);
    this.notify('track');
  }

  /** Called when a song was removed from the phone. */
  async removeTrack(trackId) {
    const currentWasRemoved = this.queue.removeTrack(trackId);
    if (!currentWasRemoved) {
      this.notify('track');
      return;
    }
    if (this.current() === null) {
      this.stop();
      return;
    }
    await this.loadCurrentTrack({ autoplay: this.isPlaying() });
  }

  stop() {
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.releaseAudioUrl();
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = null;
    }
    this.notify('track');
  }

  // -------------------------------------------------------------------------
  // Loading and playing
  // -------------------------------------------------------------------------

  releaseAudioUrl() {
    if (this.currentAudioUrl !== null) {
      URL.revokeObjectURL(this.currentAudioUrl);
      this.currentAudioUrl = null;
    }
  }

  async loadCurrentTrack({ autoplay }) {
    const track = this.current();
    if (track === null) {
      this.stop();
      return;
    }

    this.loadCounter += 1;
    const thisLoad = this.loadCounter;
    this.lastError = null;
    this.notify('track');

    const file = await readAudioFile(track.id);
    if (thisLoad !== this.loadCounter) {
      return; // A newer song was chosen while this one was loading.
    }
    if (file === null) {
      this.lastError = `"${track.title}" is no longer saved on this phone. Download it again from the Sync tab.`;
      this.audio.pause();
      this.notify('state');
      return;
    }

    this.releaseAudioUrl();
    this.currentAudioUrl = URL.createObjectURL(file);
    this.audio.src = this.currentAudioUrl;

    this.updateMediaSessionMetadata(track, thisLoad);
    if (autoplay) {
      await this.startPlayback();
    }
    this.store.recordEvent(track.id, 'play').catch(() => {});
  }

  async startPlayback() {
    try {
      await this.audio.play();
    } catch (error) {
      if (error.name === 'AbortError') {
        return; // Interrupted by loading another song: normal.
      }
      if (error.name === 'NotAllowedError') {
        this.lastError = 'The phone blocked playback. Tap play to start.';
      } else {
        this.lastError = `This song could not be played: ${error.message}`;
      }
      this.notify('state');
    }
  }

  async handleEnded() {
    const finishedTrack = this.current();
    if (finishedTrack !== null) {
      this.store.recordEvent(finishedTrack.id, 'complete').catch(() => {});
    }
    const nextTrack = this.queue.moveToNext({ automatic: true });
    if (nextTrack === null) {
      this.notify('state');
      return;
    }
    await this.loadCurrentTrack({ autoplay: true });
  }

  handleAudioError() {
    // Ignore the "error" from removing src in stop().
    if (this.currentAudioUrl === null) {
      return;
    }
    const track = this.current();
    let title = 'This song';
    if (track !== null) {
      title = `"${track.title}"`;
    }
    this.lastError = `${title} could not be played. The saved file may be damaged; download it again.`;
    this.notify('state');
  }

  handlePlayingStateChange() {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = this.audio.paused ? 'paused' : 'playing';
    }
    this.updatePositionState();
    this.notify('state');
  }

  // -------------------------------------------------------------------------
  // Lock screen and notification controls (Media Session API)
  // -------------------------------------------------------------------------

  registerMediaSessionHandlers() {
    if (!('mediaSession' in navigator)) {
      return;
    }
    const handlers = {
      play: () => this.startPlayback(),
      pause: () => this.audio.pause(),
      previoustrack: () => this.previous(),
      nexttrack: () => this.next(),
      seekbackward: (details) => this.seekTo(this.audio.currentTime - (details.seekOffset ?? SEEK_STEP_SECONDS)),
      seekforward: (details) => this.seekTo(this.audio.currentTime + (details.seekOffset ?? SEEK_STEP_SECONDS)),
      seekto: (details) => this.seekTo(details.seekTime),
      stop: () => this.audio.pause(),
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // This browser does not support this action; the others still work.
      }
    }
  }

  async updateMediaSessionMetadata(track, thisLoad) {
    if (!('mediaSession' in navigator)) {
      return;
    }
    // Text first, so the lock screen updates at once; the artwork follows.
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: formatArtist(track),
      album: 'nicplayer',
    });

    const artwork = await getArtworkForMediaSession(track).catch(() => null);
    const isStillCurrent = thisLoad === this.loadCounter;
    if (artwork === null || !isStillCurrent) {
      return;
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: formatArtist(track),
      album: 'nicplayer',
      artwork: [artwork],
    });
  }

  /** Lets the lock screen show the seek bar and position. */
  updatePositionState() {
    const canSetPosition = 'mediaSession' in navigator && typeof navigator.mediaSession.setPositionState === 'function';
    if (!canSetPosition) {
      return;
    }
    const duration = this.audio.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      return;
    }
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: this.audio.playbackRate,
        position: Math.min(this.audio.currentTime, duration),
      });
    } catch {
      // Invalid state during a song change; the next event sets it again.
    }
  }
}
