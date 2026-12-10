// The player's queue logic (renderer module, but pure JavaScript).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PlayQueue } from '../src/renderer/js/play-queue.js';

const TRACKS = ['a', 'b', 'c', 'd'].map((id) => ({ id, title: id.toUpperCase() }));

function currentId(queue) {
  const track = queue.current();
  if (track === null) {
    return null;
  }
  return track.id;
}

// A "random" function that always returns the same value: deterministic shuffles.
function fixedRandom() {
  return 0;
}

test('plays from the chosen song to the end, then stops', () => {
  const queue = new PlayQueue();
  queue.setTracks(TRACKS, 2);
  assert.equal(currentId(queue), 'c');
  assert.equal(queue.moveToNext({ automatic: true }).id, 'd');
  assert.equal(queue.moveToNext({ automatic: true }), null);
});

test('repeat all wraps around; previous wraps too', () => {
  const queue = new PlayQueue();
  queue.setTracks(TRACKS, 3);
  queue.cycleRepeatMode(); // all
  assert.equal(queue.moveToNext({ automatic: true }).id, 'a');
  assert.equal(queue.moveToPrevious().id, 'd');
});

test('repeat one replays when a song ends, but Next still moves on', () => {
  const queue = new PlayQueue();
  queue.setTracks(TRACKS, 0);
  queue.cycleRepeatMode(); // all
  queue.cycleRepeatMode(); // one
  assert.equal(queue.repeatMode, 'one');
  assert.equal(queue.moveToNext({ automatic: true }).id, 'a');
  assert.equal(queue.moveToNext({ automatic: false }).id, 'b');
});

test('previous stays on the first song when not repeating', () => {
  const queue = new PlayQueue();
  queue.setTracks(TRACKS, 0);
  assert.equal(queue.moveToPrevious().id, 'a');
});

test('shuffle keeps the current song and plays every song exactly once', () => {
  const queue = new PlayQueue(fixedRandom);
  queue.setTracks(TRACKS, 1);
  queue.setShuffle(true);
  assert.equal(currentId(queue), 'b');

  const played = [currentId(queue)];
  let track = queue.moveToNext({ automatic: true });
  while (track !== null) {
    played.push(track.id);
    track = queue.moveToNext({ automatic: true });
  }
  assert.deepEqual([...played].sort(), ['a', 'b', 'c', 'd']);
});

test('turning shuffle off returns to the natural order at the current song', () => {
  const queue = new PlayQueue(fixedRandom);
  queue.setTracks(TRACKS, 0);
  queue.setShuffle(true);
  queue.moveToNext({ automatic: false });
  const songNow = currentId(queue);
  queue.setShuffle(false);
  assert.equal(currentId(queue), songNow);
  const expectedNextIndex = TRACKS.findIndex((track) => track.id === songNow) + 1;
  const next = queue.moveToNext({ automatic: false });
  if (expectedNextIndex < TRACKS.length) {
    assert.equal(next.id, TRACKS[expectedNextIndex].id);
  } else {
    assert.equal(next, null);
  }
});

test('play next inserts right after the current song', () => {
  const queue = new PlayQueue();
  queue.setTracks(TRACKS, 0);
  queue.insertNext({ id: 'x', title: 'X' });
  assert.equal(queue.moveToNext({ automatic: false }).id, 'x');
  assert.equal(queue.moveToNext({ automatic: false }).id, 'b');
});

test('play next on an empty queue starts a queue with that song', () => {
  const queue = new PlayQueue();
  queue.insertNext({ id: 'x', title: 'X' });
  assert.equal(currentId(queue), 'x');
});

test('removing the current song moves to the song after it', () => {
  const queue = new PlayQueue();
  queue.setTracks(TRACKS, 1);
  const currentWasRemoved = queue.removeTrack('b');
  assert.equal(currentWasRemoved, true);
  assert.equal(currentId(queue), 'c');
  assert.equal(queue.tracks.length, 3);
});

test('removing another song keeps the current one', () => {
  const queue = new PlayQueue();
  queue.setTracks(TRACKS, 2);
  assert.equal(queue.removeTrack('a'), false);
  assert.equal(currentId(queue), 'c');
  assert.equal(queue.moveToNext({ automatic: false }).id, 'd');
  assert.equal(queue.moveToPrevious().id, 'c');
  assert.equal(queue.moveToPrevious().id, 'b');
});

test('removing the last song when it is current leaves nothing current', () => {
  const queue = new PlayQueue();
  queue.setTracks(TRACKS, 3);
  assert.equal(queue.removeTrack('d'), true);
  assert.equal(queue.current(), null);
});

test('updateTrack replaces the stored copy', () => {
  const queue = new PlayQueue();
  queue.setTracks(TRACKS, 0);
  queue.updateTrack({ id: 'a', title: 'New title' });
  assert.equal(queue.current().title, 'New title');
});
