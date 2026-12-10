import { test } from 'node:test';
import assert from 'node:assert/strict';

import { chooseDownloadStart, interpretDownloadResponse, parseContentRange } from '../../pwa/js/resume-download.js';

const SONG = { expectedSha256: 'hash-now', expectedSize: 1000 };

test('chooseDownloadStart: no partial file starts at zero', () => {
  const start = chooseDownloadStart({ ...SONG, partialSize: null, partialSha256: null });
  assert.equal(start.startAt, 0);
  assert.equal(start.discardPartial, false);
});

test('chooseDownloadStart: a partial file of the same version is continued', () => {
  const start = chooseDownloadStart({ ...SONG, partialSize: 400, partialSha256: 'hash-now' });
  assert.equal(start.startAt, 400);
  assert.equal(start.discardPartial, false);
});

test('chooseDownloadStart: a partial file of an older version is thrown away', () => {
  const start = chooseDownloadStart({ ...SONG, partialSize: 400, partialSha256: 'hash-before' });
  assert.equal(start.startAt, 0);
  assert.equal(start.discardPartial, true);
});

test('chooseDownloadStart: a partial file without a known version is thrown away', () => {
  const start = chooseDownloadStart({ ...SONG, partialSize: 400, partialSha256: null });
  assert.equal(start.startAt, 0);
  assert.equal(start.discardPartial, true);
});

test('chooseDownloadStart: empty or full-size partial files start again', () => {
  const empty = chooseDownloadStart({ ...SONG, partialSize: 0, partialSha256: 'hash-now' });
  assert.deepEqual([empty.startAt, empty.discardPartial], [0, true]);
  const full = chooseDownloadStart({ ...SONG, partialSize: 1000, partialSha256: 'hash-now' });
  assert.deepEqual([full.startAt, full.discardPartial], [0, true]);
  const tooLong = chooseDownloadStart({ ...SONG, partialSize: 1200, partialSha256: 'hash-now' });
  assert.deepEqual([tooLong.startAt, tooLong.discardPartial], [0, true]);
});

test('parseContentRange reads the server\'s header and refuses other shapes', () => {
  assert.deepEqual(parseContentRange('bytes 400-999/1000'), { start: 400, end: 999, total: 1000 });
  assert.equal(parseContentRange('bytes */1000'), null);
  assert.equal(parseContentRange(null), null);
  assert.equal(parseContentRange('items 1-2/3'), null);
});

test('interpretDownloadResponse: 200 is the whole file, even when a range was asked for', () => {
  const fromZero = interpretDownloadResponse({ requestedStart: 0, status: 200, contentRange: null, expectedSize: 1000 });
  assert.equal(fromZero.mode, 'write-from-start');
  const rangeIgnored = interpretDownloadResponse({ requestedStart: 400, status: 200, contentRange: null, expectedSize: 1000 });
  assert.equal(rangeIgnored.mode, 'write-from-start');
});

test('interpretDownloadResponse: a matching 206 is appended', () => {
  const answer = interpretDownloadResponse({
    requestedStart: 400,
    status: 206,
    contentRange: 'bytes 400-999/1000',
    expectedSize: 1000,
  });
  assert.equal(answer.mode, 'append');
});

test('interpretDownloadResponse: a 206 that does not fit starts again', () => {
  const otherStart = interpretDownloadResponse({ requestedStart: 400, status: 206, contentRange: 'bytes 300-999/1000', expectedSize: 1000 });
  assert.equal(otherStart.mode, 'restart');
  const otherSize = interpretDownloadResponse({ requestedStart: 400, status: 206, contentRange: 'bytes 400-1199/1200', expectedSize: 1000 });
  assert.equal(otherSize.mode, 'restart');
  const noHeader = interpretDownloadResponse({ requestedStart: 400, status: 206, contentRange: null, expectedSize: 1000 });
  assert.equal(noHeader.mode, 'restart');
});

test('interpretDownloadResponse: 416 (range past the end) starts again', () => {
  const answer = interpretDownloadResponse({ requestedStart: 400, status: 416, contentRange: 'bytes */300', expectedSize: 1000 });
  assert.equal(answer.mode, 'restart');
});
