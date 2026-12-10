// HTTP Range parsing used by the nicplayer-media:// protocol (seeking in <audio>).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseByteRange } from '../src/main/media/byte-range.js';

const FILE_SIZE = 1000;

test('no Range header means the whole file', () => {
  assert.deepEqual(parseByteRange(null, FILE_SIZE), { type: 'none' });
});

test('"bytes=0-" is the whole file as a range (what <audio> sends first)', () => {
  assert.deepEqual(parseByteRange('bytes=0-', FILE_SIZE), { type: 'range', start: 0, end: 999 });
});

test('open-ended range from the middle (seeking)', () => {
  assert.deepEqual(parseByteRange('bytes=500-', FILE_SIZE), { type: 'range', start: 500, end: 999 });
});

test('closed range', () => {
  assert.deepEqual(parseByteRange('bytes=100-199', FILE_SIZE), { type: 'range', start: 100, end: 199 });
});

test('an end past the file is clamped to the last byte', () => {
  assert.deepEqual(parseByteRange('bytes=900-5000', FILE_SIZE), { type: 'range', start: 900, end: 999 });
});

test('suffix range: the last N bytes', () => {
  assert.deepEqual(parseByteRange('bytes=-100', FILE_SIZE), { type: 'range', start: 900, end: 999 });
});

test('a suffix longer than the file is the whole file', () => {
  assert.deepEqual(parseByteRange('bytes=-5000', FILE_SIZE), { type: 'range', start: 0, end: 999 });
});

test('a start past the end is unsatisfiable', () => {
  assert.deepEqual(parseByteRange('bytes=1000-', FILE_SIZE), { type: 'unsatisfiable' });
});

test('end before start is unsatisfiable', () => {
  assert.deepEqual(parseByteRange('bytes=500-100', FILE_SIZE), { type: 'unsatisfiable' });
});

test('a zero-length suffix is unsatisfiable', () => {
  assert.deepEqual(parseByteRange('bytes=-0', FILE_SIZE), { type: 'unsatisfiable' });
});

test('any range of an empty file is unsatisfiable', () => {
  assert.deepEqual(parseByteRange('bytes=0-', 0), { type: 'unsatisfiable' });
});

test('multiple ranges, other units and garbage are ignored (whole file)', () => {
  assert.deepEqual(parseByteRange('bytes=0-1,5-9', FILE_SIZE), { type: 'none' });
  assert.deepEqual(parseByteRange('items=0-1', FILE_SIZE), { type: 'none' });
  assert.deepEqual(parseByteRange('bytes=-', FILE_SIZE), { type: 'none' });
  assert.deepEqual(parseByteRange('nonsense', FILE_SIZE), { type: 'none' });
});
