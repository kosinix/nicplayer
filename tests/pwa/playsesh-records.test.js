import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  addPickedTrack,
  describeDay,
  findCurrentPlaysesh,
  localDayKey,
  markStarted,
  newPlaysesh,
  readSkipLimit,
  recordCompleted,
  recordSkip,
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

test('picked songs are added once, in the order first picked', () => {
  let playsesh = playseshWith();
  playsesh = addPickedTrack(playsesh, 'a', MONDAY_MORNING.toISOString());
  playsesh = addPickedTrack(playsesh, 'b', MONDAY_MORNING.toISOString());
  playsesh = addPickedTrack(playsesh, 'a', MONDAY_NIGHT.toISOString());
  assert.deepEqual(playsesh.trackIds, ['a', 'b']);
  assert.equal(playsesh.lastActiveAt, MONDAY_NIGHT.toISOString());
});

test('a song skipped skipLimit times in a row is taken out', () => {
  let playsesh = playseshWith({ trackIds: ['a', 'b'] });
  let result = recordSkip(playsesh, 'a', 3);
  assert.equal(result.removed, false);
  result = recordSkip(result.playsesh, 'a', 3);
  assert.equal(result.removed, false);
  assert.equal(result.playsesh.skipCounts.a, 2);
  result = recordSkip(result.playsesh, 'a', 3);
  assert.equal(result.removed, true);
  assert.deepEqual(result.playsesh.trackIds, ['b']);
  assert.equal(result.playsesh.skipCounts.a, undefined);
});

test('listening to the end, or picking the song again, resets its skips', () => {
  let playsesh = playseshWith({ trackIds: ['a'] });
  playsesh = recordSkip(playsesh, 'a', 3).playsesh;
  playsesh = recordSkip(playsesh, 'a', 3).playsesh;
  playsesh = recordCompleted(playsesh, 'a');
  assert.equal(playsesh.skipCounts.a, undefined);

  playsesh = recordSkip(playsesh, 'a', 3).playsesh;
  playsesh = addPickedTrack(playsesh, 'a', MONDAY_NIGHT.toISOString());
  assert.equal(playsesh.skipCounts.a, undefined);
});

test('skip limit 0 never takes songs out; songs not in the Playsesh are ignored', () => {
  let playsesh = playseshWith({ trackIds: ['a'] });
  for (let skip = 0; skip < 10; skip += 1) {
    const result = recordSkip(playsesh, 'a', 0);
    assert.equal(result.removed, false);
    playsesh = result.playsesh;
  }
  assert.deepEqual(playsesh.trackIds, ['a']);

  const unchanged = recordSkip(playsesh, 'zzz', 1);
  assert.equal(unchanged.removed, false);
  assert.equal(unchanged.playsesh, playsesh);
});

test('removeTrack takes the song and its skip count out', () => {
  const playsesh = playseshWith({ trackIds: ['a', 'b'], skipCounts: { a: 1 } });
  const result = removeTrack(playsesh, 'a');
  assert.deepEqual(result.trackIds, ['b']);
  assert.deepEqual(result.skipCounts, {});
});

test('sortForList puts the most recently active first', () => {
  const older = playseshWith({ id: 'old', lastActiveAt: '2026-12-01T00:00:00.000Z' });
  const newer = playseshWith({ id: 'new', lastActiveAt: '2026-12-10T00:00:00.000Z' });
  const sorted = sortForList([older, newer]);
  assert.deepEqual(sorted.map((playsesh) => playsesh.id), ['new', 'old']);
});

test('readSkipLimit accepts whole numbers 0-20 only', () => {
  assert.equal(readSkipLimit({ playseshSkipLimit: 3 }), 3);
  assert.equal(readSkipLimit({ playseshSkipLimit: 0 }), 0);
  assert.equal(readSkipLimit({ playseshSkipLimit: 21 }), null);
  assert.equal(readSkipLimit({ playseshSkipLimit: -1 }), null);
  assert.equal(readSkipLimit({ playseshSkipLimit: 2.5 }), null);
  assert.equal(readSkipLimit({ playseshSkipLimit: '3' }), null);
  assert.equal(readSkipLimit({}), null);
  assert.equal(readSkipLimit(undefined), null);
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
