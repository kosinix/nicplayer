// The player reads the next song's file ahead of time, so a song can follow
// the previous one without a gap while the screen is locked (see player.js).
// These tests cover which song is "next" and that a preloaded file is used once.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Player } from '../../pwa/js/player.js';

function makePlayer() {
  const fakeAudio = new EventTarget();
  fakeAudio.paused = true;
  fakeAudio.ended = false;
  const fakeStore = {};
  return new Player(fakeAudio, fakeStore);
}

const songA = { id: 'a', title: 'A' };
const songB = { id: 'b', title: 'B' };
const songC = { id: 'c', title: 'C' };

test('the next song is the one after the current song', () => {
  const player = makePlayer();
  player.queue.setTracks([songA, songB, songC], 0);
  assert.equal(player.peekNextTrack(), songB);
});

test('at the end of the queue with repeat off there is no next song', () => {
  const player = makePlayer();
  player.queue.setTracks([songA, songB], 1);
  assert.equal(player.peekNextTrack(), null);
});

test('at the end of the queue with repeat all the first song is next', () => {
  const player = makePlayer();
  player.queue.setTracks([songA, songB], 1);
  player.queue.repeatMode = 'all';
  assert.equal(player.peekNextTrack(), songA);
});

test('a new shuffled round is random, so its first song is not known', () => {
  const player = makePlayer();
  player.queue.setShuffle(true);
  player.queue.setTracks([songA, songB], 0);
  player.queue.position = player.queue.order.length - 1;
  player.queue.repeatMode = 'all';
  assert.equal(player.peekNextTrack(), null);
});

test('with repeat one the current song is next', () => {
  const player = makePlayer();
  player.queue.setTracks([songA, songB], 0);
  player.queue.repeatMode = 'one';
  assert.equal(player.peekNextTrack(), songA);
});

test('a preloaded file is used only for its own song, and only once', () => {
  const player = makePlayer();
  const file = { name: 'b.mp3' };
  player.preloaded = { trackId: 'b', file };
  assert.equal(player.takePreloadedFile('a'), null);
  assert.equal(player.takePreloadedFile('b'), file);
  assert.equal(player.takePreloadedFile('b'), null);
});

test('forgetting the preload drops the file', () => {
  const player = makePlayer();
  player.preloaded = { trackId: 'b', file: { name: 'b.mp3' } };
  player.forgetPreloadedFile();
  assert.equal(player.takePreloadedFile('b'), null);
});

// The mini player (and through it Now playing) appears only when the player
// says the song changed. 0.5.2 lost that notice when a song started loading,
// so tapping a song played it but the mini player never showed up.
test('loading a song tells the screens that the song changed', async () => {
  const fakeAudio = new EventTarget();
  fakeAudio.paused = true;
  fakeAudio.ended = false;
  fakeAudio.pause = () => {};
  fakeAudio.load = () => {};
  fakeAudio.removeAttribute = () => {};
  const fakeStore = { recordEvent: async () => {} };
  const player = new Player(fakeAudio, fakeStore);
  player.queue.setTracks([songA], 0);
  // Preloaded, so the test needs no phone storage.
  player.preloaded = { trackId: 'a', file: new Blob(['mp3']) };

  const changeKinds = [];
  player.addEventListener('change', (event) => changeKinds.push(event.detail.kind));
  await player.loadCurrentTrack({ autoplay: false });

  assert.ok(changeKinds.includes('track'), `expected a 'track' change, got: ${changeKinds.join(', ')}`);
});
