// Deleting tracks and checking tag edits. The Recycle Bin is replaced by a stub;
// the real tag writing (ffmpeg) was verified by hand, see docs/completed.MD.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/main/database/open-database.js';
import { createPlaylistsRepository, createTracksRepository } from '../src/main/database/repositories.js';
import { createLibraryService } from '../src/main/library/library-service.js';
import { createPlaylistService } from '../src/main/playlists/playlist-service.js';

const TRACK_ID = 'aaaaaaaaaaa';
const OTHER_TRACK_ID = 'bbbbbbbbbbb';

function createTestLibrary({ trashShouldFail = false } = {}) {
  const libraryDirectory = mkdtempSync(path.join(os.tmpdir(), 'nicplayer-test-'));
  const database = openDatabase(':memory:');
  const tracksRepository = createTracksRepository(database);
  const playlistsRepository = createPlaylistsRepository(database);

  for (const trackId of [TRACK_ID, OTHER_TRACK_ID]) {
    const mp3Path = path.join(libraryDirectory, `${trackId}.mp3`);
    const jpgPath = path.join(libraryDirectory, `${trackId}.jpg`);
    writeFileSync(mp3Path, 'fake mp3');
    writeFileSync(jpgPath, 'fake jpg');
    tracksRepository.upsert({
      id: trackId,
      title: 'Song',
      artist: 'Artist',
      durationSec: 100,
      filePath: mp3Path,
      artPath: jpgPath,
      sha256: 'hash',
      size: 8,
      sourceUrl: `https://www.youtube.com/watch?v=${trackId}`,
    });
  }

  const trashedFiles = [];
  async function moveFileToTrash(filePath) {
    if (trashShouldFail) {
      throw new Error('Recycle Bin is not available');
    }
    trashedFiles.push(path.basename(filePath));
  }

  const libraryService = createLibraryService({ tracksRepository, playlistsRepository, moveFileToTrash });
  const playlistService = createPlaylistService({ playlistsRepository, tracksRepository });
  return { libraryService, playlistService, tracksRepository, trashedFiles };
}

test('deleting a track trashes both files, soft-deletes it and removes it from playlists', async () => {
  const { libraryService, playlistService, tracksRepository, trashedFiles } = createTestLibrary();
  const playlistId = playlistService.createPlaylist('Mix').playlist.id;
  playlistService.addTracks(playlistId, [TRACK_ID, OTHER_TRACK_ID]);

  const result = await libraryService.deleteTrack(TRACK_ID);
  assert.equal(result.ok, true);
  assert.deepEqual(trashedFiles, [`${TRACK_ID}.mp3`, `${TRACK_ID}.jpg`]);
  assert.notEqual(tracksRepository.findById(TRACK_ID).deletedAt, null);
  assert.deepEqual(
    tracksRepository.listActive().map((track) => track.id),
    [OTHER_TRACK_ID],
  );

  const playlistTracks = playlistService.getPlaylist(playlistId).tracks;
  assert.deepEqual(playlistTracks.map((track) => track.id), [OTHER_TRACK_ID]);

  const stats = libraryService.getLibraryStats();
  assert.equal(stats.trackCount, 1);
  assert.equal(stats.totalBytes, 8);
});

test('if the Recycle Bin refuses, the track is not marked deleted', async () => {
  const { libraryService, tracksRepository } = createTestLibrary({ trashShouldFail: true });
  const result = await libraryService.deleteTrack(TRACK_ID);
  assert.equal(result.ok, false);
  assert.match(result.error, /Recycle Bin/);
  assert.equal(tracksRepository.findById(TRACK_ID).deletedAt, null);
});

test('deleting twice or deleting an unknown track gives specific errors', async () => {
  const { libraryService } = createTestLibrary();
  assert.equal((await libraryService.deleteTrack('zzzzzzzzzzz')).error, 'That track is not in the library.');
  await libraryService.deleteTrack(TRACK_ID);
  assert.equal((await libraryService.deleteTrack(TRACK_ID)).error, 'That track was already deleted.');
});

test('tag edits are checked before any file is touched', async () => {
  const { libraryService } = createTestLibrary();
  assert.equal((await libraryService.updateTrackTags(TRACK_ID, { title: '  ', artist: 'A' })).error, 'Title cannot be empty.');
  assert.equal((await libraryService.updateTrackTags(TRACK_ID, { title: 5, artist: 'A' })).error, 'Title must be text.');
  assert.match((await libraryService.updateTrackTags(TRACK_ID, { title: 'x'.repeat(301), artist: '' })).error, /too long/);
  assert.equal((await libraryService.updateTrackTags('zzzzzzzzzzz', { title: 'T', artist: 'A' })).error, 'That track is not in the library.');
});

test('saving unchanged tags does nothing (no ffmpeg run)', async () => {
  const { libraryService } = createTestLibrary();
  const result = await libraryService.updateTrackTags(TRACK_ID, { title: ' Song ', artist: 'Artist' });
  assert.equal(result.ok, true);
  assert.equal(result.track.sha256, 'hash');
});
