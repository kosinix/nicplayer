import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  filterTracks,
  listSavedTracks,
  listTracksKeptOffPhone,
  listTracksMissingArt,
  listTracksToDownload,
  mergeManifestTracks,
  needsDownload,
  newTrackRecord,
  shouldSyncDownload,
} from '../../pwa/js/library-records.js';

function manifestTrack(overrides = {}) {
  return {
    id: 'abc123',
    title: 'Song',
    artist: 'Artist',
    durationSec: 200,
    sha256: 'hash-1',
    size: 1000,
    hasArt: true,
    updatedAt: '2026-12-10T00:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

test('newTrackRecord copies the manifest fields and starts unsaved', () => {
  const record = newTrackRecord(manifestTrack());
  assert.equal(record.title, 'Song');
  assert.equal(record.savedSha256, null);
  assert.equal(record.savedArt, false);
  assert.equal(record.liked, false);
});

test('mergeManifestTracks keeps the phone fields and takes the computer fields', () => {
  const local = [{ ...newTrackRecord(manifestTrack()), savedSha256: 'hash-1', liked: true }];
  const merged = mergeManifestTracks(local, [manifestTrack({ title: 'Renamed', sha256: 'hash-2' })]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].title, 'Renamed');
  assert.equal(merged[0].sha256, 'hash-2');
  assert.equal(merged[0].savedSha256, 'hash-1');
  assert.equal(merged[0].liked, true);
});

test('mergeManifestTracks adds new songs; a song the manifest no longer lists counts as deleted', () => {
  const local = [{ ...newTrackRecord(manifestTrack({ id: 'old' })), savedSha256: 'x' }];
  const merged = mergeManifestTracks(local, [manifestTrack({ id: 'new' })], '2026-12-12T00:00:00.000Z');
  const ids = merged.map((record) => record.id).sort();
  assert.deepEqual(ids, ['new', 'old']);

  const oldRecord = merged.find((record) => record.id === 'old');
  assert.equal(oldRecord.deletedAt, '2026-12-12T00:00:00.000Z');
  assert.equal(oldRecord.savedSha256, 'x', 'the file is removed by the sync, not by the merge');
});

test('mergeManifestTracks keeps an earlier deletedAt of a missing song', () => {
  const local = [newTrackRecord(manifestTrack({ id: 'old', deletedAt: '2026-12-01T00:00:00.000Z' }))];
  const merged = mergeManifestTracks(local, [], '2026-12-12T00:00:00.000Z');
  assert.equal(merged[0].deletedAt, '2026-12-01T00:00:00.000Z');
});

test('mergeManifestTracks gives Phase 4 records the new phone fields', () => {
  const phase4Record = { ...manifestTrack(), savedSha256: 'hash-1', savedArt: true, savedAt: null, liked: true };
  const merged = mergeManifestTracks([phase4Record], [manifestTrack()], '2026-12-12T00:00:00.000Z');
  assert.equal(merged[0].keepOffPhone, false);
  assert.equal(merged[0].partialSha256, null);
  assert.equal(merged[0].likedAt, null);
  assert.equal(merged[0].liked, true);
});

test('keepOffPhone: Sync now skips the song, and it is listed as on the computer only', () => {
  const keptOff = { ...newTrackRecord(manifestTrack({ id: 'k' })), keepOffPhone: true };
  const normal = newTrackRecord(manifestTrack({ id: 'n' }));
  const keptOffButDeleted = { ...keptOff, id: 'd', deletedAt: '2026-12-11T00:00:00.000Z' };

  assert.equal(needsDownload(keptOff), true);
  assert.equal(shouldSyncDownload(keptOff), false);
  assert.equal(shouldSyncDownload(normal), true);
  assert.deepEqual(listTracksToDownload([keptOff, normal]).map((record) => record.id), ['n']);
  assert.deepEqual(listTracksKeptOffPhone([keptOff, normal, keptOffButDeleted]).map((record) => record.id), ['k']);
});

test('listSavedTracks hides songs deleted on the computer only when asked', () => {
  const saved = { ...newTrackRecord(manifestTrack({ id: 's' })), savedSha256: 'hash-1' };
  const savedButDeleted = { ...saved, id: 'd', deletedAt: '2026-12-11T00:00:00.000Z' };
  assert.equal(listSavedTracks([saved, savedButDeleted]).length, 2);
  assert.deepEqual(listSavedTracks([saved, savedButDeleted], { hideDeleted: true }).map((record) => record.id), ['s']);
});

test('needsDownload: new, changed, up to date, deleted on the computer', () => {
  const newSong = newTrackRecord(manifestTrack());
  const changedSong = { ...newSong, savedSha256: 'older-hash' };
  const upToDateSong = { ...newSong, savedSha256: 'hash-1' };
  const deletedSong = { ...newSong, deletedAt: '2026-12-11T00:00:00.000Z' };

  assert.equal(needsDownload(newSong), true);
  assert.equal(needsDownload(changedSong), true);
  assert.equal(needsDownload(upToDateSong), false);
  assert.equal(needsDownload(deletedSong), false);
});

test('listSavedTracks and listTracksToDownload sort by title, ignoring case', () => {
  const records = [
    { ...newTrackRecord(manifestTrack({ id: '1', title: 'banana' })), savedSha256: 'hash-1' },
    { ...newTrackRecord(manifestTrack({ id: '2', title: 'Apple' })), savedSha256: 'hash-1' },
    newTrackRecord(manifestTrack({ id: '3', title: 'cherry' })),
  ];
  assert.deepEqual(listSavedTracks(records).map((record) => record.id), ['2', '1']);
  assert.deepEqual(listTracksToDownload(records).map((record) => record.id), ['3']);
});

test('filterTracks searches title and artist, case-insensitive', () => {
  const records = [
    newTrackRecord(manifestTrack({ id: '1', title: 'Gangnam Style', artist: 'PSY' })),
    newTrackRecord(manifestTrack({ id: '2', title: 'Other', artist: 'Someone' })),
  ];
  assert.deepEqual(filterTracks(records, 'psy').map((record) => record.id), ['1']);
  assert.deepEqual(filterTracks(records, 'STYLE').map((record) => record.id), ['1']);
  assert.equal(filterTracks(records, '  ').length, 2);
});

test('listTracksMissingArt: saved songs (current version) with art on the computer but not here', () => {
  const missing = { ...newTrackRecord(manifestTrack({ id: 'm' })), savedSha256: 'hash-1', savedArt: false };
  const hasArt = { ...missing, id: 'a', savedArt: true };
  const noArtOnComputer = { ...missing, id: 'n', hasArt: false };
  const oldVersion = { ...missing, id: 'o', savedSha256: 'older-hash' };
  const deleted = { ...missing, id: 'd', deletedAt: '2026-12-11T00:00:00.000Z' };
  const notSaved = newTrackRecord(manifestTrack({ id: 'u' }));
  const records = [missing, hasArt, noArtOnComputer, oldVersion, deleted, notSaved];
  assert.deepEqual(listTracksMissingArt(records).map((record) => record.id), ['m']);
});
