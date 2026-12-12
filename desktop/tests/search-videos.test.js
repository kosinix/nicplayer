import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSearchResults, searchVideos } from '../src/main/ytdlp/search-videos.js';

// Shape of `yt-dlp --flat-playlist --dump-single-json "ytsearch3:..."` (yt-dlp 2026.12.06),
// trimmed to the fields that matter.
const SAMPLE_SEARCH_JSON = {
  _type: 'playlist',
  id: 'lofi hip hop',
  entries: [
    {
      _type: 'url',
      id: 'n61ULEU7CO0',
      title: 'Best of lofi hip hop 2021 ✨ [beats to relax/study to]',
      channel: 'Lofi Girl',
      uploader: 'Lofi Girl',
      duration: 22258,
      live_status: null,
    },
    {
      _type: 'url',
      id: 'rFZHOHl-L8A',
      title: 'lofi hip hop radio 📚 beats to relax/study to',
      channel: 'Lofi Girl',
      duration: null,
      live_status: 'is_live',
    },
  ],
};

test('maps flat search entries to results', () => {
  const results = parseSearchResults(SAMPLE_SEARCH_JSON);
  assert.deepEqual(results, [
    {
      videoId: 'n61ULEU7CO0',
      url: 'https://www.youtube.com/watch?v=n61ULEU7CO0',
      title: 'Best of lofi hip hop 2021 ✨ [beats to relax/study to]',
      channel: 'Lofi Girl',
      durationSec: 22258,
      isLive: false,
    },
    {
      videoId: 'rFZHOHl-L8A',
      url: 'https://www.youtube.com/watch?v=rFZHOHl-L8A',
      title: 'lofi hip hop radio 📚 beats to relax/study to',
      channel: 'Lofi Girl',
      durationSec: null,
      isLive: true,
    },
  ]);
});

test('upcoming streams are not downloadable either', () => {
  const results = parseSearchResults({ entries: [{ id: 'jNQXAC9IVRw', title: 'Soon', live_status: 'is_upcoming' }] });
  assert.equal(results[0].isLive, true);
});

test('falls back to the uploader and fills missing fields', () => {
  const results = parseSearchResults({ entries: [{ id: 'jNQXAC9IVRw', uploader: 'jawed' }] });
  assert.deepEqual(results, [
    {
      videoId: 'jNQXAC9IVRw',
      url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
      title: '',
      channel: 'jawed',
      durationSec: null,
      isLive: false,
    },
  ]);
});

test('skips entries that are not single videos', () => {
  const results = parseSearchResults({
    entries: [
      { id: 'UCSJ4gkVC6NrvII8umztf0Ow', title: 'A channel' },
      { id: 'PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG', title: 'A playlist' },
      null,
      { title: 'No id' },
      { id: 'jNQXAC9IVRw', title: 'Me at the zoo' },
    ],
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].videoId, 'jNQXAC9IVRw');
});

test('returns no results for empty or missing entries', () => {
  assert.deepEqual(parseSearchResults({ entries: [] }), []);
  assert.deepEqual(parseSearchResults({}), []);
  assert.deepEqual(parseSearchResults(null), []);
});

test('rejects an empty search without running yt-dlp', async () => {
  const result = await searchVideos('   ');
  assert.deepEqual(result, { ok: false, error: 'Type some words to search for.' });
});

test('rejects a search that is too long without running yt-dlp', async () => {
  const result = await searchVideos('a'.repeat(201));
  assert.equal(result.ok, false);
  assert.match(result.error, /too long/);
});
