import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLikedSongsPlaylist,
  checkPlaylistName,
  describeOrigin,
  editPlaylist,
  isLikedSongsPlaylistId,
  LIKED_SONGS_PLAYLIST_ID,
  listVisiblePlaylists,
  markPushed,
  mergeManifestPlaylists,
  newPhonePlaylist,
  playlistsToPush,
} from '../../pwa/js/playlist-records.js';

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';
const ID_C = '33333333-3333-4333-8333-333333333333';

function manifestPlaylist(overrides = {}) {
  return {
    id: ID_A,
    name: 'Road trip',
    origin: 'desktop',
    trackIds: ['t1', 't2'],
    updatedAt: '2026-12-10T00:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

function localPlaylist(overrides = {}) {
  return { ...manifestPlaylist(), changedOnPhone: false, ...overrides };
}

test('checkPlaylistName follows the desktop rules', () => {
  assert.deepEqual(checkPlaylistName('  Gym  '), { ok: true, name: 'Gym' });
  assert.equal(checkPlaylistName('   ').ok, false);
  assert.equal(checkPlaylistName('x'.repeat(101)).ok, false);
  assert.equal(checkPlaylistName('x'.repeat(100)).ok, true);
  assert.equal(checkPlaylistName(42).ok, false);
});

test('newPhonePlaylist is empty, made on the phone and waiting to be sent', () => {
  const playlist = newPhonePlaylist({ id: ID_B, name: 'Gym', nowIso: '2026-12-11T10:00:00.000Z' });
  assert.deepEqual(playlist, {
    id: ID_B,
    name: 'Gym',
    origin: 'phone',
    trackIds: [],
    updatedAt: '2026-12-11T10:00:00.000Z',
    deletedAt: null,
    changedOnPhone: true,
  });
});

test('editPlaylist stamps the time and marks the change', () => {
  const edited = editPlaylist(localPlaylist(), { name: 'Renamed' }, '2026-12-11T10:00:00.000Z');
  assert.equal(edited.name, 'Renamed');
  assert.equal(edited.updatedAt, '2026-12-11T10:00:00.000Z');
  assert.equal(edited.changedOnPhone, true);
  assert.deepEqual(edited.trackIds, ['t1', 't2']);
});

test('playlistsToPush sends changed playlists; computer-made ones go without an origin', () => {
  const playlists = [
    localPlaylist({ changedOnPhone: true }),
    localPlaylist({ id: ID_B, origin: 'phone', changedOnPhone: true, deletedAt: '2026-12-11T00:00:00.000Z' }),
    localPlaylist({ id: ID_C }),
  ];
  const items = playlistsToPush(playlists);
  assert.equal(items.length, 2);
  assert.equal('origin' in items[0], false);
  assert.equal(items[1].origin, 'phone');
  assert.equal(items[1].deletedAt, '2026-12-11T00:00:00.000Z');
  assert.equal('changedOnPhone' in items[0], false);
});

test('markPushed clears the mark, unless the playlist was edited again meanwhile', () => {
  const sent = localPlaylist({ changedOnPhone: true, updatedAt: '2026-12-11T10:00:00.000Z' });
  const editedAgain = localPlaylist({ id: ID_B, changedOnPhone: true, updatedAt: '2026-12-11T10:05:00.000Z' });
  const notSent = localPlaylist({ id: ID_C, changedOnPhone: true });
  const pushedItems = [
    { id: ID_A, updatedAt: '2026-12-11T10:00:00.000Z' },
    { id: ID_B, updatedAt: '2026-12-11T10:00:00.000Z' },
  ];

  const result = markPushed([sent, editedAgain, notSent], pushedItems);
  assert.deepEqual(result.map((playlist) => playlist.changedOnPhone), [false, true, true]);
});

test('mergeManifestPlaylists takes the computer\'s versions', () => {
  const local = [localPlaylist({ name: 'Old name' })];
  const merged = mergeManifestPlaylists(local, [manifestPlaylist({ name: 'New name', trackIds: ['t3'] })]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, 'New name');
  assert.deepEqual(merged[0].trackIds, ['t3']);
  assert.equal(merged[0].changedOnPhone, false);
});

test('mergeManifestPlaylists keeps edits that have not reached the computer', () => {
  const pendingEdit = localPlaylist({ name: 'Edited on phone', changedOnPhone: true });
  const pendingNew = localPlaylist({ id: ID_B, origin: 'phone', changedOnPhone: true });
  const merged = mergeManifestPlaylists([pendingEdit, pendingNew], [manifestPlaylist()]);
  assert.deepEqual(merged.map((playlist) => playlist.id), [ID_A, ID_B]);
  assert.equal(merged[0].name, 'Edited on phone');
});

test('mergeManifestPlaylists drops playlists deleted on the computer or no longer listed', () => {
  const local = [localPlaylist(), localPlaylist({ id: ID_B })];
  const merged = mergeManifestPlaylists(local, [manifestPlaylist({ deletedAt: '2026-12-11T00:00:00.000Z' })]);
  assert.deepEqual(merged, []);
});

test('listVisiblePlaylists hides deleted ones and sorts by name', () => {
  const playlists = [
    localPlaylist({ id: ID_A, name: 'zumba' }),
    localPlaylist({ id: ID_B, name: 'Acoustic' }),
    localPlaylist({ id: ID_C, name: 'Gone', deletedAt: '2026-12-11T00:00:00.000Z' }),
  ];
  assert.deepEqual(listVisiblePlaylists(playlists).map((playlist) => playlist.name), ['Acoustic', 'zumba']);
});

test('describeOrigin', () => {
  assert.equal(describeOrigin('desktop'), 'Made on your computer');
  assert.equal(describeOrigin('phone'), 'Made on this phone');
  assert.equal(describeOrigin('radio'), 'Saved from a radio');
});

// ---------------------------------------------------------------------------
// Liked Songs (core playlist built from liked records)
// ---------------------------------------------------------------------------

function likedRecord(overrides = {}) {
  return { id: 't1', title: 'Song', liked: true, likedAt: null, deletedAt: null, ...overrides };
}

test('buildLikedSongsPlaylist is null (hidden) when no song is liked', () => {
  assert.equal(buildLikedSongsPlaylist([]), null);
  assert.equal(buildLikedSongsPlaylist([likedRecord({ liked: false })]), null);
});

test('buildLikedSongsPlaylist lists liked songs, newest like first, then undated ones by title', () => {
  const records = [
    likedRecord({ id: 'old', likedAt: '2026-12-01T00:00:00.000Z' }),
    likedRecord({ id: 'not-liked', liked: false }),
    likedRecord({ id: 'undated-b', title: 'Beta' }),
    likedRecord({ id: 'new', likedAt: '2026-12-10T00:00:00.000Z' }),
    likedRecord({ id: 'undated-a', title: 'alpha' }),
  ];
  const playlist = buildLikedSongsPlaylist(records);
  assert.deepEqual(playlist.trackIds, ['new', 'old', 'undated-a', 'undated-b']);
  assert.equal(playlist.id, LIKED_SONGS_PLAYLIST_ID);
  assert.equal(playlist.name, 'Liked Songs');
  assert.equal(playlist.isCore, true);
  assert.equal(playlist.changedOnPhone, false);
  assert.equal(describeOrigin(playlist.origin), 'Songs you liked');
});

test('buildLikedSongsPlaylist leaves out songs deleted on the computer', () => {
  const records = [likedRecord({ id: 'gone', deletedAt: '2026-12-05T00:00:00.000Z' })];
  assert.equal(buildLikedSongsPlaylist(records), null);
});

test('Liked Songs is recognised by id, not by name, and is never sent to the computer', () => {
  assert.equal(isLikedSongsPlaylistId(LIKED_SONGS_PLAYLIST_ID), true);
  const ordinaryNamedLikedSongs = newPhonePlaylist({ id: ID_A, name: 'Liked Songs', nowIso: '2026-12-10T00:00:00.000Z' });
  assert.equal(isLikedSongsPlaylistId(ordinaryNamedLikedSongs.id), false);
  assert.equal(checkPlaylistName('Liked Songs').ok, true);

  const corePlaylist = buildLikedSongsPlaylist([likedRecord()]);
  const pushed = playlistsToPush([corePlaylist, ordinaryNamedLikedSongs]);
  assert.deepEqual(pushed.map((item) => item.id), [ID_A]);
});
