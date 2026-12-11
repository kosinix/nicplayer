// The desktop app's auto-updater (electron-updater) reads latest.yml from the newest
// published GitHub Release, then downloads the installer it names. These tests stop
// the builder config and the release workflow from drifting apart, which would make
// every installed app report "The newest release has no update file".

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function readRepositoryFile(relativePath) {
  const filePath = path.join(repositoryDirectory, relativePath);
  const fileText = readFileSync(filePath, 'utf8');
  return fileText;
}

test('electron-builder publishes to this repository on GitHub', () => {
  const builderConfig = JSON.parse(readRepositoryFile('desktop/electron-builder.json'));
  assert.ok(Array.isArray(builderConfig.publish), 'electron-builder.json has no "publish" list');
  const githubEntry = builderConfig.publish.find((entry) => entry.provider === 'github');
  assert.ok(githubEntry !== undefined, 'electron-builder.json has no GitHub publish entry');
  assert.equal(githubEntry.owner, 'kosinix');
  assert.equal(githubEntry.repo, 'nicplayer');
});

test('npm run dist never uploads by itself (the workflow uploads with gh)', () => {
  const desktopPackage = JSON.parse(readRepositoryFile('desktop/package.json'));
  assert.ok(desktopPackage.scripts.dist.includes('--publish never'), 'the dist script lost "--publish never"');
});

test('electron-updater is packaged with the app', () => {
  const desktopPackage = JSON.parse(readRepositoryFile('desktop/package.json'));
  const isRuntimeDependency = desktopPackage.dependencies['electron-updater'] !== undefined;
  assert.ok(isRuntimeDependency, 'electron-updater must be in "dependencies", not "devDependencies"');
});

test('the release workflow uploads latest.yml and the blockmap', () => {
  const workflowText = readRepositoryFile('.github/workflows/release.yml');
  assert.ok(workflowText.includes('desktop/dist/latest.yml \\'), 'release.yml no longer uploads latest.yml');
  const uploadsBlockmap = workflowText.includes('"desktop/dist/nicplayer-setup-$VERSION.exe.blockmap" \\');
  assert.ok(uploadsBlockmap, 'release.yml no longer uploads the installer\'s .blockmap');
});
