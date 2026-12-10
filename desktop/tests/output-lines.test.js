import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLineSplitter, parseYtDlpLine } from '../src/main/ytdlp/output-lines.js';

// These sample lines were captured from a real yt-dlp 2026.12.06 run.

test('parses download progress', () => {
  const parsed = parseYtDlpLine('NIC-DL| 51.6%|   3.10MiB/s|00:00');
  assert.deepEqual(parsed, { type: 'download', percent: 51.6, speed: '3.10MiB/s', eta: '00:00' });
});

test('turns NA speed/eta into null', () => {
  const parsed = parseYtDlpLine('NIC-DL|100.0%|1.42MiB/s|NA');
  assert.equal(parsed.eta, null);
  assert.equal(parsed.percent, 100);
});

test('parses post-processor progress', () => {
  const parsed = parseYtDlpLine('NIC-PP|ExtractAudio|started');
  assert.deepEqual(parsed, { type: 'postprocess', postprocessor: 'ExtractAudio', status: 'started' });
});

test('parses printed metadata JSON', () => {
  const line = 'NIC-META|{"id": "jNQXAC9IVRw", "title": "Me at the zoo", "uploader": "jawed", "duration": 19}';
  const parsed = parseYtDlpLine(line);
  assert.equal(parsed.type, 'metadata');
  assert.equal(parsed.metadata.duration, 19);
});

test('parses the final file path, keeping Windows backslashes', () => {
  const parsed = parseYtDlpLine('NIC-FILE|C:\\Music\\nicplayer\\jNQXAC9IVRw.mp3');
  assert.deepEqual(parsed, { type: 'file', filePath: 'C:\\Music\\nicplayer\\jNQXAC9IVRw.mp3' });
});

test('anything else is plain text', () => {
  const parsed = parseYtDlpLine('WARNING: something happened');
  assert.deepEqual(parsed, { type: 'text', text: 'WARNING: something happened' });
});

test('line splitter joins lines that arrive in several chunks', () => {
  const receivedLines = [];
  const splitter = createLineSplitter((line) => receivedLines.push(line));
  splitter.push('NIC-DL| 1');
  splitter.push('0.0%|x|y\r\nNIC-PP|Ext');
  splitter.push('ractAudio|started\n\n');
  splitter.push('tail without newline');
  splitter.flush();
  assert.deepEqual(receivedLines, [
    'NIC-DL| 10.0%|x|y',
    'NIC-PP|ExtractAudio|started',
    'tail without newline',
  ]);
});
