import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  filterTracks,
  listSavedTracks,
  listTracksToDownload,
  mergeManifestTracks,
  needsDownload,
  newTrackRecord,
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

test('mergeManifestTracks adds new songs and keeps songs the manifest no longer lists', () => {
  const local = [{ ...newTrackRecord(manifestTrack({ id: 'old' })), savedSha256: 'x' }];
  const merged = mergeManifestTracks(local, [manifestTrack({ id: 'new' })]);
  const ids = merged.map((record) => record.id).sort();
  assert.deepEqual(ids, ['new', 'old']);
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
