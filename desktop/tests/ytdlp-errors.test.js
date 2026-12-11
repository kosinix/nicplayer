import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explainYtDlpFailure } from '../src/main/process-utils.js';

// Captured from a real yt-dlp 2026.12.06 run while YouTube was rate-limiting the connection.
const rateLimitedStderr = [
  'WARNING: [youtube] 0-nKdsHbG0Y: Unable to download webpage: HTTP Error 429: Too Many Requests (caused by <HTTPError 429: Too Many Requests>)',
  'WARNING: [youtube] No title found in player responses; falling back to title from initial data. Other metadata may also be missing',
  'ERROR: [youtube] 0-nKdsHbG0Y: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.',
].join('\n');

test('explains the "not a bot" / too-many-requests block in plain language', () => {
  const message = explainYtDlpFailure(rateLimitedStderr);
  assert.notEqual(message, null);
  assert.match(message, /temporarily blocking/);
  assert.doesNotMatch(message, /cookies/);
});

test('explains the "not a bot" error even without the 429 warning', () => {
  const stderrText = "ERROR: [youtube] abc: Sign in to confirm you're not a bot.";
  const message = explainYtDlpFailure(stderrText);
  assert.notEqual(message, null);
});

test('returns null for errors it does not recognize', () => {
  const stderrText = 'ERROR: [youtube] abc: Video unavailable';
  const message = explainYtDlpFailure(stderrText);
  assert.equal(message, null);
});
