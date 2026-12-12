import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  addPlayedTrack,
  describeDay,
  findCurrentPlaysesh,
  isRemovingSkip,
  localDayKey,
  markStarted,
  newPlaysesh,
  readSkipRemoves,
  removeTrack,
  sortForList,
  topArtists,
} from '../../pwa/js/playsesh-records.js';

// Local times (no "Z"), so the tests mean the same day in every time zone.
const MONDAY_MORNING = new Date(2026, 11, 14, 9, 0, 0);
const MONDAY_NIGHT = new Date(2026, 11, 14, 23, 30, 0);
const TUESDAY_EARLY = new Date(2026, 11, 15, 0, 30, 0);

function playseshWith(overrides = {}) {
  return {
    ...newPlaysesh({ id: 'p1', nowIso: MONDAY_MORNING.toISOString() }),
    ...overrides,
  };
}

test('localDayKey uses the phone\'s own calendar day', () => {
  assert.equal(localDayKey(MONDAY_NIGHT), '2026-12-14');
  assert.equal(localDayKey(TUESDAY_EARLY), '2026-12-15');
});

test('the current Playsesh lasts until the day changes', () => {
  const playsesh = playseshWith();
  assert.equal(findCurrentPlaysesh([playsesh], 'p1', MONDAY_NIGHT), playsesh);
  assert.equal(findCurrentPlaysesh([playsesh], 'p1', TUESDAY_EARLY), null);
});

test('no current Playsesh after "Start new" or when it was deleted', () => {
  const playsesh = playseshWith();
  assert.equal(findCurrentPlaysesh([playsesh], null, MONDAY_NIGHT), null);
  assert.equal(findCurrentPlaysesh([], 'p1', MONDAY_NIGHT), null);
});

test('replaying an old Playsesh makes it current again today', () => {
  const oldPlaysesh = playseshWith({ lastActiveAt: new Date(2026, 11, 1, 20, 0).toISOString() });
  assert.equal(findCurrentPlaysesh([oldPlaysesh], 'p1', MONDAY_NIGHT), null);
  const replayed = markStarted(oldPlaysesh, MONDAY_MORNING.toISOString());
  assert.equal(findCurrentPlaysesh([replayed], 'p1', MONDAY_NIGHT), replayed);
});

test('played songs are added once, in the order first added', () => {
  let playsesh = playseshWith();
  playsesh = addPlayedTrack(playsesh, 'a', MONDAY_MORNING.toISOString());
  playsesh = addPlayedTrack(playsesh, 'b', MONDAY_MORNING.toISOString());
  playsesh = addPlayedTrack(playsesh, 'a', MONDAY_NIGHT.toISOString());
  assert.deepEqual(playsesh.trackIds, ['a', 'b']);
  assert.equal(playsesh.lastActiveAt, MONDAY_NIGHT.toISOString());
});

test('a skip removes the song only between 3 and 30 seconds in', () => {
  assert.equal(isRemovingSkip(0), false);
  assert.equal(isRemovingSkip(2.9), false);
  assert.equal(isRemovingSkip(3), true);
  assert.equal(isRemovingSkip(15), true);
  assert.equal(isRemovingSkip(29.9), true);
  assert.equal(isRemovingSkip(30), false);
  assert.equal(isRemovingSkip(200), false);
});

test('readSkipRemoves accepts true or false only', () => {
  assert.equal(readSkipRemoves({ playseshSkipRemoves: true }), true);
  assert.equal(readSkipRemoves({ playseshSkipRemoves: false }), false);
  assert.equal(readSkipRemoves({ playseshSkipRemoves: 'false' }), null);
  assert.equal(readSkipRemoves({ playseshSkipRemoves: 0 }), null);
  assert.equal(readSkipRemoves({}), null);
  assert.equal(readSkipRemoves(null), null);
  assert.equal(readSkipRemoves(undefined), null);
});

test('removeTrack takes the song out', () => {
  const playsesh = playseshWith({ trackIds: ['a', 'b'] });
  const result = removeTrack(playsesh, 'a');
  assert.deepEqual(result.trackIds, ['b']);
});

test('sortForList puts the most recently active first', () => {
  const older = playseshWith({ id: 'old', lastActiveAt: '2026-12-01T00:00:00.000Z' });
  const newer = playseshWith({ id: 'new', lastActiveAt: '2026-12-10T00:00:00.000Z' });
  const sorted = sortForList([older, newer]);
  assert.deepEqual(sorted.map((playsesh) => playsesh.id), ['new', 'old']);
});

test('describeDay: Today, Yesterday, then the date', () => {
  assert.equal(describeDay(MONDAY_MORNING.toISOString(), MONDAY_NIGHT), 'Today');
  assert.equal(describeDay(MONDAY_NIGHT.toISOString(), TUESDAY_EARLY), 'Yesterday');
  assert.equal(describeDay(new Date(2026, 11, 12, 10, 0).toISOString(), TUESDAY_EARLY), 'Sat, Dec 12');
  assert.equal(describeDay(new Date(2025, 11, 12, 10, 0).toISOString(), TUESDAY_EARLY), 'Fri, Dec 12, 2025');
});

test('topArtists: most songs first, ties in pick order, unknown left out', () => {
  const artists = ['B', 'A', '', 'A', 'C', 'B', 'A'];
  assert.deepEqual(topArtists(artists, 2), ['A', 'B']);
  assert.deepEqual(topArtists(['X', 'Y'], 5), ['X', 'Y']);
});
