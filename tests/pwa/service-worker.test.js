// Guards the service worker's file list: every file the app needs offline must
// be in SHELL_FILES, and every listed file must exist.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const pwaDirectory = fileURLToPath(new URL('../../pwa/', import.meta.url));

// Files that are deliberately not cached.
const NOT_CACHED = new Set([
  'sw.js', // the worker itself (the browser manages it)
  'fonts/Inter-LICENSE.txt', // shipped for the licence, never loaded by the app
  'icons/icon-maskable.svg', // source of the maskable PNGs, never loaded by the app
]);

function listFiles(directory) {
  const files = [];
  for (const name of readdirSync(directory)) {
    const fullPath = join(directory, name);
    if (statSync(fullPath).isDirectory()) {
      files.push(...listFiles(fullPath));
    } else {
      files.push(relative(pwaDirectory, fullPath).split(sep).join('/'));
    }
  }
  return files;
}

function readShellFiles() {
  const source = readFileSync(join(pwaDirectory, 'sw.js'), 'utf8');
  const listMatch = source.match(/const SHELL_FILES = \[([\s\S]*?)\];/);
  assert.ok(listMatch, 'SHELL_FILES not found in sw.js');
  const entries = [...listMatch[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  return entries.filter((entry) => entry !== './');
}

test('every app file is in the service worker cache list', () => {
  const shellFiles = new Set(readShellFiles());
  const missing = listFiles(pwaDirectory).filter((file) => !NOT_CACHED.has(file) && !shellFiles.has(file));
  assert.deepEqual(missing, [], 'Add these to SHELL_FILES in pwa/sw.js (and bump CACHE_VERSION)');
});

test('every file in the cache list exists', () => {
  const existing = new Set(listFiles(pwaDirectory));
  const missing = readShellFiles().filter((file) => !existing.has(file));
  assert.deepEqual(missing, [], 'These SHELL_FILES entries do not exist in pwa/');
});
