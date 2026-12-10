// The "Download for Windows" links (README, about page) download a release file by
// name: releases/latest/download/nicplayer-setup.exe. These tests stop the links and
// the release workflow from drifting apart, which would turn every button into a 404.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIRECT_DOWNLOAD_URL = 'https://github.com/kosinix/nicplayer/releases/latest/download/nicplayer-setup.exe';
const FIXED_INSTALLER_NAME = 'nicplayer-setup.exe';

function readRepositoryFile(relativePath) {
  const filePath = path.join(repositoryDirectory, relativePath);
  const fileText = readFileSync(filePath, 'utf8');
  return fileText;
}

test('the release workflow uploads the installer under the fixed name', () => {
  const workflowText = readRepositoryFile('.github/workflows/release.yml');
  const copiesInstaller = workflowText.includes(`cp "desktop/dist/$INSTALLER_NAME" desktop/dist/${FIXED_INSTALLER_NAME}`);
  assert.ok(copiesInstaller, `release.yml no longer copies the installer to ${FIXED_INSTALLER_NAME}`);
  const uploadsInstaller = workflowText.includes(`desktop/dist/${FIXED_INSTALLER_NAME} \\`);
  assert.ok(uploadsInstaller, `release.yml no longer uploads desktop/dist/${FIXED_INSTALLER_NAME}`);
});

test('the about page download buttons use the direct link', () => {
  const pageText = readRepositoryFile('site/index.html');
  const directLinkCount = pageText.split(DIRECT_DOWNLOAD_URL).length - 1;
  assert.equal(directLinkCount, 3, 'site/index.html should have 3 direct download links (top, setup step, bottom)');
});

test('the README download button uses the direct link', () => {
  const readmeText = readRepositoryFile('README.md');
  const buttonMarkdown = `[**⬇ Download for Windows**](${DIRECT_DOWNLOAD_URL})`;
  assert.ok(readmeText.includes(buttonMarkdown), 'README.md download button does not use the direct link');
});
