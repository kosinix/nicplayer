// Copy of desktop/src/renderer/js/play-queue.js (keep the two in step; the
// desktop tests in desktop/tests/play-queue.test.js cover the logic).
// The list of songs the player works through: order, shuffle and repeat.
// No DOM and no audio here, only the bookkeeping, so it can be tested with
// node --test (tests/play-queue.test.js).
//
// How it works: `tracks` is the list the user started from (the library view or
// a playlist). `order` lists indexes into `tracks` in the order they will play;
// with shuffle off it is 0, 1, 2, ...; with shuffle on it is a random order that
// starts with the current song. `position` is where we are in `order`.

export const REPEAT_MODES = ['off', 'all', 'one'];

/** Fisher-Yates shuffle. Returns a new array. */
function shuffled(items, random) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    const temporary = result[index];
    result[index] = result[swapIndex];
    result[swapIndex] = temporary;
  }
  return result;
}

function range(count) {
  const result = [];
  for (let index = 0; index < count; index += 1) {
    result.push(index);
  }
  return result;
}

export class PlayQueue {
  /** @param {() => number} [random] Math.random, or a fixed sequence in tests. */
  constructor(random = Math.random) {
    this.random = random;
    this.tracks = [];
    this.order = [];
    this.position = -1;
    this.shuffleEnabled = false;
    this.repeatMode = 'off';
  }

  isEmpty() {
    return this.tracks.length === 0;
  }

  /** The song at the current position, or null. */
  current() {
    if (this.position < 0 || this.position >= this.order.length) {
      return null;
    }
    const trackIndex = this.order[this.position];
    return this.tracks[trackIndex];
  }

  /** Replaces the queue with `tracks` and makes tracks[startIndex] current. */
  setTracks(tracks, startIndex) {
    this.tracks = [...tracks];
    if (this.tracks.length === 0) {
      this.order = [];
      this.position = -1;
      return;
    }
    const safeStartIndex = Math.min(Math.max(0, startIndex), this.tracks.length - 1);
    this.rebuildOrder(safeStartIndex);
  }

  /** Builds `order` so that tracks[currentTrackIndex] is at `position`. */
  rebuildOrder(currentTrackIndex) {
    const allIndexes = range(this.tracks.length);
    if (this.shuffleEnabled) {
      const otherIndexes = allIndexes.filter((index) => index !== currentTrackIndex);
      this.order = [currentTrackIndex, ...shuffled(otherIndexes, this.random)];
      this.position = 0;
    } else {
      this.order = allIndexes;
      this.position = currentTrackIndex;
    }
  }

  /**
   * Moves to the next song and returns it, or returns null at the end of the
   * queue. automatic = true when the previous song simply finished: only then
   * does "repeat one" replay the same song (pressing Next always moves on).
   */
  moveToNext({ automatic }) {
    if (this.isEmpty()) {
      return null;
    }
    if (automatic && this.repeatMode === 'one') {
      return this.current();
    }

    const hasNextPosition = this.position + 1 < this.order.length;
    if (hasNextPosition) {
      this.position += 1;
      return this.current();
    }

    if (this.repeatMode === 'off') {
      return null;
    }

    // Repeat all (or Next pressed during repeat one): start over. A shuffled
    // queue gets a fresh random order for the next round.
    if (this.shuffleEnabled) {
      const firstTrackIndex = Math.floor(this.random() * this.tracks.length);
      this.rebuildOrder(firstTrackIndex);
    } else {
      this.position = 0;
    }
    return this.current();
  }

  /** Moves to the previous song and returns it (stays on the first song at the start). */
  moveToPrevious() {
    if (this.isEmpty()) {
      return null;
    }
    if (this.position > 0) {
      this.position -= 1;
      return this.current();
    }
    if (this.repeatMode === 'all') {
      this.position = this.order.length - 1;
    }
    return this.current();
  }

  setShuffle(enabled) {
    this.shuffleEnabled = enabled;
    if (this.isEmpty()) {
      return;
    }
    const currentTrackIndex = this.order[this.position];
    this.rebuildOrder(currentTrackIndex);
  }

  /** off -> all -> one -> off. Returns the new mode. */
  cycleRepeatMode() {
    const currentModeIndex = REPEAT_MODES.indexOf(this.repeatMode);
    const nextModeIndex = (currentModeIndex + 1) % REPEAT_MODES.length;
    this.repeatMode = REPEAT_MODES[nextModeIndex];
    return this.repeatMode;
  }

  /** "Play next": the song plays right after the current one. */
  insertNext(track) {
    if (this.isEmpty()) {
      this.setTracks([track], 0);
      return;
    }
    this.tracks.push(track);
    const newTrackIndex = this.tracks.length - 1;
    this.order.splice(this.position + 1, 0, newTrackIndex);
  }

  /**
   * Removes every copy of a song (e.g. it was deleted from the library).
   * Returns true when the current song was removed; the queue then points at the
   * song that followed it (or nothing, if it was the last one).
   */
  removeTrack(trackId) {
    const currentTrack = this.current();
    const currentWasRemoved = currentTrack !== null && currentTrack.id === trackId;

    // Rebuild tracks/order without the song, remembering where we were.
    const keptTracks = [];
    const newIndexByOldIndex = new Map();
    this.tracks.forEach((track, oldIndex) => {
      if (track.id === trackId) {
        return;
      }
      newIndexByOldIndex.set(oldIndex, keptTracks.length);
      keptTracks.push(track);
    });

    const newOrder = [];
    let newPosition = -1;
    this.order.forEach((oldTrackIndex, oldPosition) => {
      const isKept = newIndexByOldIndex.has(oldTrackIndex);
      // The new position is the first kept entry at or after the old position.
      if (oldPosition >= this.position && newPosition === -1 && isKept) {
        newPosition = newOrder.length;
      }
      if (isKept) {
        newOrder.push(newIndexByOldIndex.get(oldTrackIndex));
      }
    });

    this.tracks = keptTracks;
    this.order = newOrder;
    this.position = newPosition;
    return currentWasRemoved;
  }

  /** Replaces the stored copy of a song, e.g. after its title was edited. */
  updateTrack(updatedTrack) {
    this.tracks = this.tracks.map((track) => {
      if (track.id === updatedTrack.id) {
        return updatedTrack;
      }
      return track;
    });
  }
}
