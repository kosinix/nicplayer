// The music player: one <audio> element plus a PlayQueue.
//
// Audio is loaded from nicplayer-media://track/<id>/audio, served by the main
// process with HTTP Range support, so seeking works without loading the whole file.
//
// Events (listen with player.addEventListener):
//   'trackchange'  a different song (or none) is now current
//   'statechange'  play/pause, shuffle, repeat or volume changed
//   'timeupdate'   playback position moved (several times a second)
//   'error'        detail: { message } a song could not be played

import { formatTrackName, getArtUrl, getAudioUrl } from './format.js';
import { PlayQueue } from './play-queue.js';

const VOLUME_STORAGE_KEY = 'nicplayer.volume';
// Pressing Previous after this many seconds restarts the song instead.
const RESTART_THRESHOLD_SECONDS = 3;

export class Player extends EventTarget {
  constructor() {
    super();
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.queue = new PlayQueue();
    this.loadedTrackId = null;

    const savedVolume = Number(localStorage.getItem(VOLUME_STORAGE_KEY));
    const savedVolumeIsValid = localStorage.getItem(VOLUME_STORAGE_KEY) !== null && savedVolume >= 0 && savedVolume <= 1;
    if (savedVolumeIsValid) {
      this.audio.volume = savedVolume;
    } else {
      this.audio.volume = 0.8;
    }

    this.audio.addEventListener('play', () => this.emit('statechange'));
    this.audio.addEventListener('pause', () => this.emit('statechange'));
    this.audio.addEventListener('volumechange', () => this.emit('statechange'));
    this.audio.addEventListener('timeupdate', () => this.emit('timeupdate'));
    this.audio.addEventListener('durationchange', () => this.emit('timeupdate'));
    this.audio.addEventListener('ended', () => this.handleSongEnded());
    this.audio.addEventListener('error', () => this.handleAudioError());

    this.setUpMediaSession();
  }

  emit(eventName, detail) {
    this.dispatchEvent(new CustomEvent(eventName, { detail }));
  }

  // -------------------------------------------------------------------------
  // State for the UI
  // -------------------------------------------------------------------------

  get currentTrack() {
    return this.queue.current();
  }

  get isPlaying() {
    return !this.audio.paused;
  }

  get currentTime() {
    return this.audio.currentTime;
  }

  get duration() {
    const duration = this.audio.duration;
    if (Number.isFinite(duration)) {
      return duration;
    }
    // Before the audio has loaded, fall back to the duration from the database.
    const track = this.currentTrack;
    if (track !== null && typeof track.durationSec === 'number') {
      return track.durationSec;
    }
    return 0;
  }

  get volume() {
    return this.audio.volume;
  }

  get isMuted() {
    return this.audio.muted;
  }

  get shuffleEnabled() {
    return this.queue.shuffleEnabled;
  }

  get repeatMode() {
    return this.queue.repeatMode;
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  /** Plays tracks[startIndex] and continues through `tracks`. */
  playList(tracks, startIndex) {
    if (tracks.length === 0) {
      return;
    }
    this.queue.setTracks(tracks, startIndex);
    this.loadAndPlayCurrent();
  }

  togglePlayPause() {
    if (this.currentTrack === null) {
      return;
    }
    if (this.audio.paused) {
      this.startPlayback();
    } else {
      this.audio.pause();
    }
  }

  next() {
    const nextTrack = this.queue.moveToNext({ automatic: false });
    if (nextTrack === null) {
      this.stopAtEnd();
      return;
    }
    this.loadAndPlayCurrent();
  }

  previous() {
    const isWellIntoTheSong = this.audio.currentTime > RESTART_THRESHOLD_SECONDS;
    if (isWellIntoTheSong) {
      this.audio.currentTime = 0;
      return;
    }
    this.queue.moveToPrevious();
    this.loadAndPlayCurrent();
  }

  seek(seconds) {
    if (this.currentTrack === null) {
      return;
    }
    this.audio.currentTime = seconds;
  }

  setVolume(volume) {
    const clampedVolume = Math.min(1, Math.max(0, volume));
    this.audio.volume = clampedVolume;
    this.audio.muted = false;
    localStorage.setItem(VOLUME_STORAGE_KEY, String(clampedVolume));
  }

  toggleMute() {
    this.audio.muted = !this.audio.muted;
  }

  toggleShuffle() {
    this.queue.setShuffle(!this.queue.shuffleEnabled);
    this.emit('statechange');
  }

  cycleRepeatMode() {
    this.queue.cycleRepeatMode();
    this.emit('statechange');
  }

  /** "Play next": queue the song right after the current one. */
  playNext(track) {
    const queueWasEmpty = this.queue.isEmpty();
    this.queue.insertNext(track);
    if (queueWasEmpty) {
      this.loadAndPlayCurrent();
    }
  }

  /** Call when a song was deleted from the library. */
  removeTrack(trackId) {
    const currentWasRemoved = this.queue.removeTrack(trackId);
    if (!currentWasRemoved) {
      return;
    }
    const wasPlaying = this.isPlaying;
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.loadedTrackId = null;

    if (this.currentTrack !== null && wasPlaying) {
      this.loadAndPlayCurrent();
    } else {
      this.emit('trackchange');
    }
  }

  /** Call after a song's tags were edited, so the player shows the new names. */
  updateTrack(track) {
    this.queue.updateTrack(track);
    const current = this.currentTrack;
    if (current !== null && current.id === track.id) {
      this.updateMediaSessionMetadata();
      this.emit('trackchange');
    }
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  loadAndPlayCurrent() {
    const track = this.currentTrack;
    if (track === null) {
      this.emit('trackchange');
      return;
    }
    this.audio.src = getAudioUrl(track);
    this.loadedTrackId = track.id;
    this.updateMediaSessionMetadata();
    this.emit('trackchange');
    this.startPlayback();
  }

  startPlayback() {
    const playPromise = this.audio.play();
    playPromise.catch((error) => {
      // AbortError just means a newer src replaced this one (fast skipping).
      if (error.name === 'AbortError') {
        return;
      }
      this.emit('error', { message: `Could not play: ${error.message}` });
    });
  }

  handleSongEnded() {
    const nextTrack = this.queue.moveToNext({ automatic: true });
    if (nextTrack === null) {
      this.stopAtEnd();
      return;
    }
    // "Repeat one" returns the same song: replaying it from the start is enough.
    const isSameSong = nextTrack.id === this.loadedTrackId;
    if (isSameSong) {
      this.audio.currentTime = 0;
      this.startPlayback();
      return;
    }
    this.loadAndPlayCurrent();
  }

  /** End of the queue: stay on the last song, paused at the start. */
  stopAtEnd() {
    this.audio.pause();
    this.audio.currentTime = 0;
    this.emit('statechange');
  }

  handleAudioError() {
    // Fired when src is cleared on purpose too; ignore that case.
    if (this.loadedTrackId === null) {
      return;
    }
    const track = this.currentTrack;
    let songName = 'this song';
    if (track !== null) {
      songName = `"${formatTrackName(track)}"`;
    }
    this.emit('error', { message: `Could not play ${songName}. The file may be missing from the library folder.` });
  }

  // Media Session: Windows shows the song in its media overlay and the keyboard's
  // media keys work.
  setUpMediaSession() {
    if (!('mediaSession' in navigator)) {
      return;
    }
    navigator.mediaSession.setActionHandler('play', () => this.startPlayback());
    navigator.mediaSession.setActionHandler('pause', () => this.audio.pause());
    navigator.mediaSession.setActionHandler('previoustrack', () => this.previous());
    navigator.mediaSession.setActionHandler('nexttrack', () => this.next());
    navigator.mediaSession.setActionHandler('seekto', (details) => this.seek(details.seekTime));
  }

  updateMediaSessionMetadata() {
    if (!('mediaSession' in navigator)) {
      return;
    }
    const track = this.currentTrack;
    if (track === null) {
      navigator.mediaSession.metadata = null;
      return;
    }
    const artwork = [];
    const artUrl = getArtUrl(track);
    if (artUrl !== null) {
      artwork.push({ src: artUrl, type: 'image/jpeg' });
    }
    navigator.mediaSession.metadata = new MediaMetadata({ title: track.title, artist: track.artist, artwork });
  }
}
