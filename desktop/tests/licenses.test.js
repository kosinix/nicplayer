// The installer bundles third-party programs (FFmpeg is GPL), so it must also ship
// their license texts. These tests stop a new bundled program, or a change to the
// electron-builder config, from silently dropping the notices.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { binaries } from '../src/main/binaries.js';

const desktopDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const licensesDirectory = path.join(desktopDirectory, 'licenses');
const noticesPath = path.join(licensesDirectory, 'THIRD-PARTY-NOTICES.txt');

function readNotices() {
  const noticesText = readFileSync(noticesPath, 'utf8');
  return noticesText;
}

test('the notices name every bundled program', () => {
  const noticesText = readNotices();
  for (const binaryPath of Object.values(binaries)) {
    const fileName = path.basename(binaryPath);
    const isMentioned = noticesText.includes(fileName);
    assert.ok(isMentioned, `THIRD-PARTY-NOTICES.txt does not mention ${fileName}`);
  }
});

test('every license file the notices point to exists', () => {
  const noticesText = readNotices();
  const referencedFileNames = noticesText.match(/[\w.-]+-(?:MIT|GPL-3\.0|UNLICENSE|OFL-1\.1)\.txt/g);
  assert.ok(referencedFileNames !== null, 'THIRD-PARTY-NOTICES.txt points to no license files');
  for (const fileName of referencedFileNames) {
    const licensePath = path.join(licensesDirectory, fileName);
    assert.ok(existsSync(licensePath), `licenses/${fileName} is referenced but missing`);
  }
});

test('the FFmpeg notice says where to get the source', () => {
  const noticesText = readNotices();
  assert.ok(noticesText.includes('https://github.com/FFmpeg/FFmpeg'), 'FFmpeg source link is missing');
  assert.ok(noticesText.includes('https://github.com/yt-dlp/FFmpeg-Builds'), 'FFmpeg build scripts link is missing');
});

test('the installer ships the licenses folder and nicplayer\'s own LICENSE', () => {
  const configPath = path.join(desktopDirectory, 'electron-builder.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  const extraResources = config.extraResources;

  const licensesEntry = extraResources.find((entry) => entry.from === 'licenses');
  assert.ok(licensesEntry !== undefined, 'electron-builder extraResources does not copy the licenses folder');

  const ownLicenseEntry = extraResources.find((entry) => entry.from === '../LICENSE');
  assert.ok(ownLicenseEntry !== undefined, 'electron-builder extraResources does not copy ../LICENSE');

  const ownLicensePath = path.resolve(desktopDirectory, ownLicenseEntry.from);
  assert.ok(existsSync(ownLicensePath), `${ownLicensePath} is missing`);
});
