// The music player: one <audio> element, the PlayQueue, and the lock-screen
// controls (Media Session API).
//
// Songs always play from the phone's own storage (OPFS), never from the
// computer: the song's File (MP3 or M4A; Chrome detects which from its bytes, so
// the stored name "<id>.mp3" does not matter) becomes an object URL, which is revoked as soon as the
// next song is loaded so the memory is freed.
//
// Playsesh (playsesh-records.js): every song that has played for
// SONG_JOINS_AFTER_SECONDS (or to its end, if shorter) is added to the current
// Playsesh, whether you tapped it or it simply followed. A song skipped with
// Next a few seconds in (isRemovingSkip) is taken out of it again.
//
// Playing on with the screen locked: while the page is hidden, Chrome may
// throttle or freeze it, and may refuse to START playback, as soon as nothing
// is playing. So the step from one song to the next must not leave a gap: the
// next song's file is read from OPFS ahead of time (preloadNextTrack), and when
// a song ends the next one is put in the <audio> element and played without
// waiting for anything. The lock screen keeps saying "playing" meanwhile.

import { PlayQueue } from './play-queue.js';
import { readAudioFile } from './track-files.js';
import { getArtworkForMediaSession } from './art-urls.js';
import { formatArtist } from './format.js';
import { isRemovingSkip, SONG_JOINS_AFTER_SECONDS } from './playsesh-records.js';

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
    this.songWasAdded = false;         // the loaded song has been added to the Playsesh
    // The load whose file is in the <audio> element. Until the new file is in,
    // audio.currentTime still belongs to the previous song and must not count.
    this.audioLoadNumber = 0;

    // The next song's file, read ahead of time (see the comment at the top):
    // { trackId, file }, or null.
    this.preloaded = null;
    // Counts preloads so a slow one that finishes after a newer one is ignored.
    this.preloadCounter = 0;
    // The file in the <audio> element came from a preload (see handleAudioError).
    this.currentFileWasPreloaded = false;

    this.audio.addEventListener('play', () => this.handlePlayingStateChange());
    this.audio.addEventListener('pause', () => this.handlePlayingStateChange());
    this.audio.addEventListener('ended', () => this.handleEnded());
    this.audio.addEventListener('timeupdate', () => {
      this.addSongIfPlayedLongEnough();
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

  /** Plays `tracks` starting at tracks[startIndex]. */
  async playList(tracks, startIndex) {
    this.playseshId = null;
    this.queue.setTracks(tracks, startIndex);
    await this.loadCurrentTrack({ autoplay: true });
  }

  /**
   * Plays a Playsesh in the order its songs were added, over and over
   * (shuffle off, repeat all).
   */
  async playPlaysesh(playseshId, tracks, startIndex) {
    this.playseshId = playseshId;
    this.queue.setShuffle(false);
    this.queue.repeatMode = 'all';
    this.notify('state');
    this.queue.setTracks(tracks, startIndex);
    this.store.startPlaysesh(playseshId).catch(() => {});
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
    this.preloadNextTrack();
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
    let skipRemovesSong = false;
    if (wasSkipped) {
      skipRemovesSong = isRemovingSkip(this.secondsPlayedOfCurrentSong());
    }

    const nextTrack = this.queue.moveToNext({ automatic: false });

    // Not awaited: the next song starts first (no gap with the screen locked).
    if (skipRemovesSong) {
      this.removeSkippedSongFromPlaysesh(skippedTrack.id);
    }

    if (nextTrack === null) {
      this.audio.pause();
      return;
    }
    await this.loadCurrentTrack({ autoplay: true });
  }

  /**
   * How far the current song has played. 0 while its file is still loading:
   * audio.currentTime then still belongs to the previous song.
   */
  secondsPlayedOfCurrentSong() {
    const isNewFileLoaded = this.audioLoadNumber === this.loadCounter;
    if (!isNewFileLoaded) {
      return 0;
    }
    return this.audio.currentTime;
  }

  /**
   * A song was skipped a few seconds in: it leaves the current Playsesh. When
   * that is the Playsesh being played, it also leaves the queue, so it does not
   * come back in the next round.
   */
  async removeSkippedSongFromPlaysesh(trackId) {
    const removedFromId = await this.store.removeSkippedSongFromPlaysesh(trackId).catch(() => null);
    if (removedFromId === null) {
      return;
    }
    const isPlayingThatPlaysesh = this.playseshId === removedFromId;
    if (!isPlayingThatPlaysesh) {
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
    this.preloadNextTrack();
    this.notify('track');
  }

  /** Adds the current song to the Playsesh once it has played long enough. */
  addSongIfPlayedLongEnough({ endedNow = false } = {}) {
    if (this.songWasAdded) {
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
    const hasPlayedLongEnough = this.audio.currentTime >= SONG_JOINS_AFTER_SECONDS;
    if (!hasPlayedLongEnough && !endedNow) {
      return;
    }
    this.songWasAdded = true;
    this.store.addPlayedSongToPlaysesh(track.id).catch(() => {});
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
    this.preloadNextTrack();
    this.notify('state');
  }

  cycleRepeatMode() {
    this.queue.cycleRepeatMode();
    this.preloadNextTrack();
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
    // Its file is gone, so a copy read ahead of time must not be played.
    this.forgetPreloadedFile();
    const currentWasRemoved = this.queue.removeTrack(trackId);
    if (!currentWasRemoved) {
      this.preloadNextTrack();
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
    this.forgetPreloadedFile();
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

    this.songWasAdded = false;

    // Tell the screens at once: the mini player (and so Now playing) appears
    // only on this, and the song lists mark the playing song. It runs the
    // listeners right away and waits for nothing, so play() below still starts
    // without a gap when the screen is locked.
    this.notify('track');

    // A file read ahead of time is used at once, with no await before play():
    // with the screen locked, waiting here can leave the phone silent.
    let file = this.takePreloadedFile(track.id);
    const fileWasPreloaded = file !== null;
    if (file === null) {
      file = await readAudioFile(track.id);
      if (thisLoad !== this.loadCounter) {
        return; // A newer song was chosen while this one was loading.
      }
    }
    if (file === null) {
      this.lastError = `"${track.title}" is no longer saved on this phone. Download it again from the Sync tab.`;
      this.audio.pause();
      this.setMediaSessionPlaybackState('paused');
      this.notify('state');
      return;
    }

    this.releaseAudioUrl();
    this.currentAudioUrl = URL.createObjectURL(file);
    this.audio.src = this.currentAudioUrl;
    this.audioLoadNumber = thisLoad;
    this.currentFileWasPreloaded = fileWasPreloaded;

    this.updateMediaSessionMetadata(track, thisLoad);
    if (autoplay) {
      await this.startPlayback();
    }
    this.store.recordEvent(track.id, 'play').catch(() => {});
    this.preloadNextTrack();
  }

  /**
   * The song that will play when the current one ends, or null when that is
   * not known in advance. A new shuffled round is random, so it is not known;
   * that song is simply read when it comes up.
   */
  peekNextTrack() {
    const queue = this.queue;
    if (queue.isEmpty()) {
      return null;
    }
    if (queue.repeatMode === 'one') {
      return queue.current();
    }
    const nextPosition = queue.position + 1;
    const hasNextPosition = nextPosition < queue.order.length;
    if (hasNextPosition) {
      const nextTrackIndex = queue.order[nextPosition];
      return queue.tracks[nextTrackIndex];
    }
    if (queue.repeatMode === 'off') {
      return null;
    }
    if (queue.shuffleEnabled) {
      return null;
    }
    const firstTrackIndex = queue.order[0];
    return queue.tracks[firstTrackIndex];
  }

  /** Reads the next song's file from OPFS now, so it can start without a gap. */
  async preloadNextTrack() {
    this.preloadCounter += 1;
    const thisPreload = this.preloadCounter;

    const nextTrack = this.peekNextTrack();
    if (nextTrack === null) {
      this.preloaded = null;
      return;
    }
    const isAlreadyPreloaded = this.preloaded !== null && this.preloaded.trackId === nextTrack.id;
    if (isAlreadyPreloaded) {
      return;
    }
    this.preloaded = null;

    let file = null;
    try {
      file = await readAudioFile(nextTrack.id);
    } catch {
      return; // It is read again when the song comes up, and that shows any error.
    }
    const isStillWanted = thisPreload === this.preloadCounter;
    if (!isStillWanted) {
      return;
    }
    if (file === null) {
      return;
    }
    this.preloaded = { trackId: nextTrack.id, file };
  }

  /** The file read ahead of time for this song (used once), or null. */
  takePreloadedFile(trackId) {
    if (this.preloaded === null) {
      return null;
    }
    if (this.preloaded.trackId !== trackId) {
      return null;
    }
    const file = this.preloaded.file;
    this.preloaded = null;
    return file;
  }

  forgetPreloadedFile() {
    this.preloadCounter += 1; // a preload still running is dropped too
    this.preloaded = null;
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
      this.setMediaSessionPlaybackState('paused');
      this.notify('state');
    }
  }

  async handleEnded() {
    const finishedTrack = this.current();
    if (finishedTrack !== null) {
      this.store.recordEvent(finishedTrack.id, 'complete').catch(() => {});
      this.addSongIfPlayedLongEnough({ endedNow: true });
    }
    const nextTrack = this.queue.moveToNext({ automatic: true });
    if (nextTrack === null) {
      // The end of the queue: now the lock screen may say "paused".
      this.setMediaSessionPlaybackState('paused');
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
    // A file read ahead of time can be out of date: a sync may have replaced
    // the song since. Read it again once before reporting it as damaged.
    if (this.currentFileWasPreloaded) {
      this.currentFileWasPreloaded = false;
      this.loadCurrentTrack({ autoplay: true });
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
    // A song that simply ended also fires "pause", just before "ended". The
    // next song follows at once, so the lock screen keeps saying "playing";
    // telling Android "paused" here lets it treat the app as idle.
    // handleEnded() says "paused" when the queue is finished.
    const songJustEnded = this.audio.ended;
    if (this.audio.paused && !songJustEnded) {
      this.setMediaSessionPlaybackState('paused');
    }
    if (!this.audio.paused) {
      this.setMediaSessionPlaybackState('playing');
    }
    this.updatePositionState();
    this.notify('state');
  }

  setMediaSessionPlaybackState(state) {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = state;
    }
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
