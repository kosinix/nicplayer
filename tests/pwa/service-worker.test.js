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
  assert.deepEqual(missing, [], 'Add these to SHELL_FILES in pwa/sw.js');
});

test('every file in the cache list exists', () => {
  const existing = new Set(listFiles(pwaDirectory));
  const missing = readShellFiles().filter((file) => !existing.has(file));
  assert.deepEqual(missing, [], 'These SHELL_FILES entries do not exist in pwa/');
});

// --- The version written in at deploy (scripts/stamp-pwa-version.js) --------

import { stampVersion, VERSION_PLACEHOLDER_LINE } from '../../scripts/stamp-pwa-version.js';

test('sw.js in the repository has the dev placeholder exactly once', () => {
  const source = readFileSync(join(pwaDirectory, 'sw.js'), 'utf8');
  const occurrences = source.split(VERSION_PLACEHOLDER_LINE).length - 1;
  assert.equal(occurrences, 1);
});

test('stamping writes the commit id into the real sw.js', () => {
  const source = readFileSync(join(pwaDirectory, 'sw.js'), 'utf8');
  const stamped = stampVersion(source, '4980747');
  assert.match(stamped, /const APP_VERSION = '4980747';/);
  assert.equal(stamped.includes(VERSION_PLACEHOLDER_LINE), false);
  // Nothing else changes.
  assert.equal(stamped.length, source.length + '4980747'.length - 'dev'.length);
});

test('stamping refuses a bad version, a missing placeholder and a doubled one', () => {
  const source = `x\n${VERSION_PLACEHOLDER_LINE}\ny`;
  assert.throws(() => stampVersion(source, 'v1.0'), /git commit id/);
  assert.throws(() => stampVersion(source, ''), /git commit id/);
  assert.throws(() => stampVersion('const APP_VERSION = \'abc1234\';', 'abc1234'), /does not contain/);
  assert.throws(() => stampVersion(`${source}\n${VERSION_PLACEHOLDER_LINE}`, 'abc1234'), /2 times/);
});
