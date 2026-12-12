import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getAudioStreamUrl, readStreamUrl, waitUntilStreamIsReady } from '../src/main/ytdlp/stream-url.js';

const STREAM_URL = 'https://rr4---sn-2aqu-jxcee.googlevideo.com/videoplayback?expire=1&mime=audio%2Fmp4';

test('takes the first line as the stream URL', () => {
  const result = readStreamUrl(`${STREAM_URL}\r\n`);
  assert.deepEqual(result, { ok: true, streamUrl: STREAM_URL });
});

test('rejects empty output', () => {
  const result = readStreamUrl('\n  \n');
  assert.equal(result.ok, false);
  assert.match(result.error, /did not return/);
});

test('rejects output that is not a URL', () => {
  const result = readStreamUrl('NA\n');
  assert.equal(result.ok, false);
  assert.match(result.error, /not a valid URL/);
});

test('rejects a plain HTTP stream', () => {
  const result = readStreamUrl('http://rr4---sn-x.googlevideo.com/videoplayback\n');
  assert.equal(result.ok, false);
  assert.match(result.error, /HTTPS/);
});

test('rejects hosts the preview is not allowed to play from', () => {
  const lookalike = readStreamUrl('https://googlevideo.com.example.org/videoplayback\n');
  assert.equal(lookalike.ok, false);
  const manifest = readStreamUrl('https://manifest.example.com/api/manifest/hls_playlist/index.m3u8\n');
  assert.equal(manifest.ok, false);
});

test('rejects a bad video ID without running yt-dlp', async () => {
  const notText = await getAudioStreamUrl(42);
  assert.deepEqual(notText, { ok: false, error: 'No video was given to play.' });
  const badId = await getAudioStreamUrl('../../etc');
  assert.deepEqual(badId, { ok: false, error: 'That is not a valid YouTube video ID.' });
});

function createFakeFetch(statuses) {
  const requests = [];
  async function fakeFetch(url, options) {
    requests.push({ url, options });
    const status = statuses[Math.min(requests.length - 1, statuses.length - 1)];
    return { status, body: null };
  }
  return { fakeFetch, requests };
}

const noSleep = async () => {};

test('waits through 403 answers until the stream is served', async () => {
  const { fakeFetch, requests } = createFakeFetch([403, 403, 206]);
  const result = await waitUntilStreamIsReady(STREAM_URL, { fetchFunction: fakeFetch, sleepFunction: noSleep });
  assert.deepEqual(result, { ok: true });
  assert.equal(requests.length, 3);
  assert.equal(requests[0].options.headers.Range, 'bytes=0-0');
});

test('gives up after the last attempt', async () => {
  const { fakeFetch, requests } = createFakeFetch([403]);
  const result = await waitUntilStreamIsReady(STREAM_URL, {
    fetchFunction: fakeFetch, sleepFunction: noSleep, attempts: 4, intervalMs: 1000,
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /within 4 seconds/);
  assert.equal(requests.length, 4);
});

test('stops at once on another refusal', async () => {
  const { fakeFetch, requests } = createFakeFetch([404]);
  const result = await waitUntilStreamIsReady(STREAM_URL, { fetchFunction: fakeFetch, sleepFunction: noSleep });
  assert.equal(result.ok, false);
  assert.match(result.error, /HTTP 404/);
  assert.equal(requests.length, 1);
});

test('reports a network failure', async () => {
  const failingFetch = async () => {
    throw new Error('getaddrinfo ENOTFOUND');
  };
  const result = await waitUntilStreamIsReady(STREAM_URL, { fetchFunction: failingFetch, sleepFunction: noSleep });
  assert.equal(result.ok, false);
  assert.match(result.error, /ENOTFOUND/);
});
