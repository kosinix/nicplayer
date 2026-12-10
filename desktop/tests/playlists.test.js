// Playlists: the pure list operations, and the service on a real in-memory database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/main/database/open-database.js';
import { createPlaylistsRepository, createTracksRepository } from '../src/main/database/repositories.js';
import { appendWithoutDuplicates, moveItem, removeAtIndex } from '../src/main/playlists/playlist-order.js';
import { createPlaylistService } from '../src/main/playlists/playlist-service.js';

// ---------------------------------------------------------------------------
// Pure list operations
// ---------------------------------------------------------------------------

test('appendWithoutDuplicates skips songs already present and repeats', () => {
  const result = appendWithoutDuplicates(['a', 'b'], ['b', 'c', 'c', 'd']);
  assert.deepEqual(result, { trackIds: ['a', 'b', 'c', 'd'], addedCount: 2, skippedCount: 2 });
});

test('removeAtIndex removes one item and rejects bad indexes', () => {
  assert.deepEqual(removeAtIndex(['a', 'b', 'c'], 1), ['a', 'c']);
  assert.equal(removeAtIndex(['a'], 1), null);
  assert.equal(removeAtIndex(['a'], -1), null);
  assert.equal(removeAtIndex(['a'], 0.5), null);
});

test('moveItem moves up and down and rejects bad indexes', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']);
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c']);
  assert.equal(moveItem(['a', 'b'], 0, 2), null);
  assert.equal(moveItem(['a', 'b'], 5, 0), null);
});

test('the list operations never change their input', () => {
  const original = ['a', 'b', 'c'];
  appendWithoutDuplicates(original, ['d']);
  removeAtIndex(original, 0);
  moveItem(original, 0, 2);
  assert.deepEqual(original, ['a', 'b', 'c']);
});

// ---------------------------------------------------------------------------
// Service + repository
// ---------------------------------------------------------------------------

function createTestLibrary(trackIds) {
  const database = openDatabase(':memory:');
  const tracksRepository = createTracksRepository(database);
  const playlistsRepository = createPlaylistsRepository(database);
  for (const trackId of trackIds) {
    tracksRepository.upsert({
      id: trackId,
      title: `Title ${trackId}`,
      artist: 'Artist',
      durationSec: 200,
      filePath: `C:\\lib\\${trackId}.mp3`,
      artPath: null,
      sha256: 'hash',
      size: 1000,
      sourceUrl: `https://www.youtube.com/watch?v=${trackId}`,
    });
  }
  const service = createPlaylistService({ playlistsRepository, tracksRepository });
  return { service, tracksRepository, playlistsRepository };
}

const IDS = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'];

test('create, list, rename and delete a playlist', () => {
  const { service } = createTestLibrary(IDS);

  const created = service.createPlaylist('  Road trip  ');
  assert.equal(created.ok, true);
  assert.equal(created.playlist.name, 'Road trip');
  assert.equal(created.playlist.origin, 'desktop');

  assert.equal(service.renamePlaylist(created.playlist.id, 'Night drive').ok, true);
  const listed = service.listPlaylists();
  assert.deepEqual(listed.playlists.map((playlist) => playlist.name), ['Night drive']);
  assert.equal(listed.playlists[0].trackCount, 0);

  assert.equal(service.deletePlaylist(created.playlist.id).ok, true);
  assert.equal(service.listPlaylists().playlists.length, 0);
  assert.equal(service.getPlaylist(created.playlist.id).ok, false);
});

test('empty and overlong names are refused with specific messages', () => {
  const { service } = createTestLibrary(IDS);
  assert.equal(service.createPlaylist('   ').error, 'Give the playlist a name.');
  assert.match(service.createPlaylist('x'.repeat(101)).error, /too long/);
  assert.equal(service.createPlaylist(42).error, 'The playlist name must be text.');
});

test('add, reorder and remove songs; positions stay in order', () => {
  const { service } = createTestLibrary(IDS);
  const playlistId = service.createPlaylist('Mix').playlist.id;

  const added = service.addTracks(playlistId, [IDS[0], IDS[1], IDS[2], IDS[0]]);
  assert.deepEqual(added, { ok: true, addedCount: 3, skippedCount: 1 });

  assert.equal(service.moveTrack(playlistId, 2, 0).ok, true);
  let tracks = service.getPlaylist(playlistId).tracks;
  assert.deepEqual(tracks.map((track) => track.id), [IDS[2], IDS[0], IDS[1]]);

  assert.equal(service.removeTrackAt(playlistId, 1).ok, true);
  tracks = service.getPlaylist(playlistId).tracks;
  assert.deepEqual(tracks.map((track) => track.id), [IDS[2], IDS[1]]);
});

test('adding unknown or deleted tracks is refused', () => {
  const { service, tracksRepository } = createTestLibrary(IDS);
  const playlistId = service.createPlaylist('Mix').playlist.id;

  assert.match(service.addTracks(playlistId, ['zzzzzzzzzzz']).error, /not in the library/);
  tracksRepository.softDelete(IDS[0]);
  assert.match(service.addTracks(playlistId, [IDS[0]]).error, /was deleted/);
  assert.equal(service.addTracks(playlistId, []).error, 'No songs were chosen to add.');
});

test('deleted tracks disappear from playlist song lists', () => {
  const { service, tracksRepository } = createTestLibrary(IDS);
  const playlistId = service.createPlaylist('Mix').playlist.id;
  service.addTracks(playlistId, IDS);

  tracksRepository.softDelete(IDS[1]);
  const tracks = service.getPlaylist(playlistId).tracks;
  assert.deepEqual(tracks.map((track) => track.id), [IDS[0], IDS[2]]);
});

test('changing the songs moves the playlist updated_at forward (the phone syncs on it)', async () => {
  const { service, playlistsRepository } = createTestLibrary(IDS);
  const playlistId = service.createPlaylist('Mix').playlist.id;
  const before = playlistsRepository.findById(playlistId).updatedAt;

  await new Promise((resolve) => setTimeout(resolve, 5));
  service.addTracks(playlistId, [IDS[0]]);
  const after = playlistsRepository.findById(playlistId).updatedAt;
  assert.ok(after > before, `${after} should be later than ${before}`);
});
