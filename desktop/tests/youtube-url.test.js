import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseYouTubeVideoUrl } from '../src/main/ytdlp/youtube-url.js';

const EXPECTED_URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';

test('accepts the common YouTube link shapes and canonicalizes them', () => {
  const acceptedLinks = [
    'https://www.youtube.com/watch?v=jNQXAC9IVRw',
    'https://youtube.com/watch?v=jNQXAC9IVRw&list=RDjNQXAC9IVRw&t=10s',
    'https://m.youtube.com/watch?v=jNQXAC9IVRw',
    'https://music.youtube.com/watch?v=jNQXAC9IVRw&si=abc',
    'https://youtu.be/jNQXAC9IVRw?si=tracking',
    'https://www.youtube.com/shorts/jNQXAC9IVRw',
    'https://www.youtube.com/live/jNQXAC9IVRw',
    '  https://www.youtube.com/watch?v=jNQXAC9IVRw  ',
  ];
  for (const link of acceptedLinks) {
    const result = parseYouTubeVideoUrl(link);
    assert.equal(result.ok, true, `should accept ${link}`);
    assert.equal(result.videoId, 'jNQXAC9IVRw');
    assert.equal(result.canonicalUrl, EXPECTED_URL);
  }
});

test('rejects empty input', () => {
  const result = parseYouTubeVideoUrl('   ');
  assert.equal(result.ok, false);
  assert.match(result.error, /Paste a YouTube link/);
});

test('rejects text that is not a link', () => {
  const result = parseYouTubeVideoUrl('hello world');
  assert.equal(result.ok, false);
  assert.match(result.error, /does not look like a web link/);
});

test('rejects other websites and names the host', () => {
  const result = parseYouTubeVideoUrl('https://vimeo.com/12345');
  assert.equal(result.ok, false);
  assert.match(result.error, /Only YouTube links.*vimeo\.com/);
});

test('rejects YouTube links that are not a single video', () => {
  const playlistOnly = parseYouTubeVideoUrl('https://www.youtube.com/playlist?list=PL123');
  assert.equal(playlistOnly.ok, false);
  assert.match(playlistOnly.error, /single video/);
});

test('rejects malformed video IDs', () => {
  const result = parseYouTubeVideoUrl('https://www.youtube.com/watch?v=short');
  assert.equal(result.ok, false);
  assert.match(result.error, /not a valid YouTube video ID/);
});
