// The music player: one <audio> element, the PlayQueue, and the lock-screen
// controls (Media Session API).
//
// Songs always play from the phone's own storage (OPFS), never from the
// computer: the MP3 File becomes an object URL, which is revoked as soon as the
// next song is loaded so the memory is freed.
//
// Playsesh (playsesh-records.js): the player tells the store which songs you
// picked yourself (the song you tapped, and "Play next" songs), once they have
// played for PICK_COUNTS_AFTER_SECONDS. Songs that simply follow are not picks.
// While a Playsesh plays (playseshId is set), skips and songs heard to the end
// are reported, so often-skipped songs leave it.

import { PlayQueue } from './play-queue.js';
import { readAudioFile } from './track-files.js';
import { getArtworkForMediaSession } from './art-urls.js';
import { formatArtist } from './format.js';
import { PICK_COUNTS_AFTER_SECONDS } from './playsesh-records.js';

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

    // Playsesh bookkeeping (see the comment at the top).
    this.playseshId = null;            // the Playsesh being played, or null
    this.nextLoadIsPick = false;       // the song about to load was tapped by the user
    this.pendingPickIds = new Set();   // "Play next" songs: picks when they come up
    this.currentIsPick = false;        // the loaded song was picked by the user
    this.pickWasCounted = false;       // ...and has already been added to the Playsesh
    // The load whose file is in the <audio> element. Until the new file is in,
    // audio.currentTime still belongs to the previous song and must not count.
    this.audioLoadNumber = 0;

    this.audio.addEventListener('play', () => this.handlePlayingStateChange());
    this.audio.addEventListener('pause', () => this.handlePlayingStateChange());
    this.audio.addEventListener('ended', () => this.handleEnded());
    this.audio.addEventListener('timeupdate', () => {
      this.countPickIfPlayedLongEnough();
      this.notify('time');
    });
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

  /**
   * Plays `tracks` starting at tracks[startIndex].
   * startIsPick: the user chose that song (tapped it), so it counts for the
   * Playsesh. False for "Play" / "Shuffle" on a whole playlist.
   */
  async playList(tracks, startIndex, { startIsPick = true } = {}) {
    this.playseshId = null;
    this.pendingPickIds.clear();
    this.nextLoadIsPick = startIsPick;
    this.queue.setTracks(tracks, startIndex);
    await this.loadCurrentTrack({ autoplay: true });
  }

  /**
   * Plays a Playsesh in the order its songs were picked, over and over
   * (shuffle off, repeat all). Its songs are not new picks.
   */
  async playPlaysesh(playseshId, tracks, startIndex) {
    this.playseshId = playseshId;
    this.pendingPickIds.clear();
    this.nextLoadIsPick = false;
    this.queue.setShuffle(false);
    this.queue.repeatMode = 'all';
    this.notify('state');
    this.queue.setTracks(tracks, startIndex);
    this.store.startPlaysesh(playseshId).catch(() => {});
    await this.loadCurrentTrack({ autoplay: true });
  }

  /** "Play next": the song plays after the current one (and counts as picked). */
  playNext(track) {
    const wasEmpty = this.queue.isEmpty();
    this.pendingPickIds.add(track.id);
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
    let wasSkipped = false;
    if (skippedTrack !== null && isBeforeTheEnd) {
      wasSkipped = true;
      this.store.recordEvent(skippedTrack.id, 'skip').catch(() => {});
    }

    const nextTrack = this.queue.moveToNext({ automatic: false });

    if (wasSkipped && this.playseshId !== null) {
      await this.reportPlayseshSkip(skippedTrack.id);
    }

    if (nextTrack === null) {
      this.audio.pause();
      return;
    }
    await this.loadCurrentTrack({ autoplay: true });
  }

  /**
   * Tells the store a song of the playing Playsesh was skipped. When that took
   * the song out of the Playsesh, it also leaves the queue, so it does not come
   * back in the next round.
   */
  async reportPlayseshSkip(trackId) {
    const wasRemoved = await this.store.recordPlayseshSkip(this.playseshId, trackId).catch(() => false);
    if (!wasRemoved) {
      return;
    }
    const current = this.current();
    // The queue's current song stays (it is about to play), even if it is the
    // same song: that happens when it was the only one left.
    const isCurrentSong = current !== null && current.id === trackId;
    if (isCurrentSong) {
      return;
    }
    this.queue.removeTrack(trackId);
    this.notify('track');
  }

  /** Adds the current song to the Playsesh once a picked song has played long enough. */
  countPickIfPlayedLongEnough({ endedNow = false } = {}) {
    if (!this.currentIsPick) {
      return;
    }
    if (this.pickWasCounted) {
      return;
    }
    const isNewFileLoaded = this.audioLoadNumber === this.loadCounter;
    if (!isNewFileLoaded) {
      return;
    }
    const track = this.current();
    if (track === null) {
      return;
    }
    // Songs shorter than the threshold count when they end.
    const hasPlayedLongEnough = this.audio.currentTime >= PICK_COUNTS_AFTER_SECONDS;
    if (!hasPlayedLongEnough && !endedNow) {
      return;
    }
    this.pickWasCounted = true;
    this.store.addPickToPlaysesh(track.id).catch(() => {});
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

    // Was this song picked by the user? Decided once per load.
    let isPick = false;
    if (this.nextLoadIsPick) {
      isPick = true;
    }
    if (this.pendingPickIds.has(track.id)) {
      isPick = true;
      this.pendingPickIds.delete(track.id);
    }
    this.nextLoadIsPick = false;
    this.currentIsPick = isPick;
    this.pickWasCounted = false;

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
    this.audioLoadNumber = thisLoad;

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
      this.countPickIfPlayedLongEnough({ endedNow: true });
      if (this.playseshId !== null) {
        this.store.recordPlayseshCompleted(this.playseshId, finishedTrack.id).catch(() => {});
      }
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
