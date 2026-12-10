import { test } from 'node:test';
import assert from 'node:assert/strict';

import { planDeletions, splitIntoBatches } from '../../pwa/js/sync-plan.js';

function record(overrides = {}) {
  return {
    id: 'abc',
    deletedAt: null,
    savedSha256: null,
    savedArt: false,
    partialSha256: null,
    ...overrides,
  };
}

const DELETED_AT = '2026-12-11T00:00:00.000Z';

test('planDeletions removes files of songs deleted on the computer', () => {
  const records = [
    record({ id: 'deleted-saved', deletedAt: DELETED_AT, savedSha256: 'h' }),
    record({ id: 'deleted-art-only', deletedAt: DELETED_AT, savedArt: true }),
    record({ id: 'deleted-partial', deletedAt: DELETED_AT, partialSha256: 'h' }),
    record({ id: 'deleted-nothing-here', deletedAt: DELETED_AT }),
    record({ id: 'kept', savedSha256: 'h' }),
  ];
  const plan = planDeletions(records, { removeDeletedSongs: true, currentlyPlayingId: null });
  assert.deepEqual(plan.idsToDelete, ['deleted-saved', 'deleted-art-only', 'deleted-partial']);
  assert.deepEqual(plan.idsPostponed, []);
});

test('planDeletions leaves the song that is playing for a later sync', () => {
  const records = [
    record({ id: 'playing', deletedAt: DELETED_AT, savedSha256: 'h' }),
    record({ id: 'other', deletedAt: DELETED_AT, savedSha256: 'h' }),
  ];
  const plan = planDeletions(records, { removeDeletedSongs: true, currentlyPlayingId: 'playing' });
  assert.deepEqual(plan.idsToDelete, ['other']);
  assert.deepEqual(plan.idsPostponed, ['playing']);
});

test('planDeletions does nothing when the setting is off', () => {
  const records = [record({ deletedAt: DELETED_AT, savedSha256: 'h' })];
  const plan = planDeletions(records, { removeDeletedSongs: false, currentlyPlayingId: null });
  assert.deepEqual(plan, { idsToDelete: [], idsPostponed: [] });
});

test('splitIntoBatches keeps the order and the last short batch', () => {
  assert.deepEqual(splitIntoBatches([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(splitIntoBatches([], 1000), []);
  assert.deepEqual(splitIntoBatches([1, 2], 1000), [[1, 2]]);
});

test('splitIntoBatches refuses a size that is not a positive whole number', () => {
  assert.throws(() => splitIntoBatches([1], 0), /at least 1/);
  assert.throws(() => splitIntoBatches([1], 1.5), /at least 1/);
});
