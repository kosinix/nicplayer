// Settings validation, the album-art yt-dlp flags, the "Clear finished" query,
// and a guard that the preload and the main process use the same IPC channels.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/main/database/open-database.js';
import { createJobsRepository, createSettingsRepository } from '../src/main/database/repositories.js';
import { createSettingsService } from '../src/main/settings/settings-service.js';
import { buildAlbumArtArguments } from '../src/main/ytdlp/download-audio.js';

const testsDirectory = path.dirname(fileURLToPath(import.meta.url));

function createService({ jobsRunning = false } = {}) {
  const database = openDatabase(':memory:');
  const settingsRepository = createSettingsRepository(database);
  return createSettingsService({
    settingsRepository,
    defaultLibraryDirectory: 'C:\\Music\\nicplayer',
    hasRunningJobs: () => jobsRunning,
  });
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

test('defaults: Music\\nicplayer and 3 downloads at once', () => {
  const settings = createService().getSettings().settings;
  assert.equal(settings.libraryDirectory, 'C:\\Music\\nicplayer');
  assert.equal(settings.maxConcurrentJobs, 3);
  assert.equal(settings.downloadFormat, 'm4a');
});

test('download format accepts m4a or mp3 only', () => {
  const service = createService();
  assert.equal(service.setDownloadFormat('mp3').settings.downloadFormat, 'mp3');
  assert.equal(service.getDownloadFormat(), 'mp3');
  assert.match(service.setDownloadFormat('flac').error, /Unknown download format "flac"/);
  assert.match(service.setDownloadFormat(3).error, /must be text/);
  assert.equal(service.setDownloadFormat('m4a').settings.downloadFormat, 'm4a');
});

test('max concurrent jobs accepts 1-10 whole numbers only', () => {
  const service = createService();
  assert.equal(service.setMaxConcurrentJobs(5).settings.maxConcurrentJobs, 5);
  assert.equal(service.setMaxConcurrentJobs('2').settings.maxConcurrentJobs, 2);
  assert.match(service.setMaxConcurrentJobs(0).error, /At least 1/);
  assert.match(service.setMaxConcurrentJobs(11).error, /At most 10/);
  assert.match(service.setMaxConcurrentJobs(2.5).error, /whole number/);
  assert.equal(service.getMaxConcurrentJobs(), 2);
});

test('library folder must be an existing absolute folder, and not while downloading', () => {
  const realFolder = mkdtempSync(path.join(os.tmpdir(), 'nicplayer-settings-'));
  const aFile = path.join(realFolder, 'file.txt');
  writeFileSync(aFile, 'x');

  const service = createService();
  assert.match(service.setLibraryDirectory('relative\\folder').error, /full path/);
  assert.match(service.setLibraryDirectory(path.join(realFolder, 'missing')).error, /does not exist/);
  assert.match(service.setLibraryDirectory(aFile).error, /not a folder/);
  assert.equal(service.setLibraryDirectory(realFolder).settings.libraryDirectory, realFolder);

  const busyService = createService({ jobsRunning: true });
  assert.match(busyService.setLibraryDirectory(realFolder).error, /Wait for the current downloads/);
});

// ---------------------------------------------------------------------------
// Album-art options -> yt-dlp flags
// ---------------------------------------------------------------------------

test('all art options on: embed, write JPG, crop', () => {
  const flags = buildAlbumArtArguments({ embedArt: true, cropArtToSquare: true, saveArtAsJpg: true });
  assert.ok(flags.includes('--embed-thumbnail'));
  assert.ok(flags.includes('--write-thumbnail'));
  assert.ok(flags.includes('--postprocessor-args'));
});

test('no crop: no post-processor arguments', () => {
  const flags = buildAlbumArtArguments({ embedArt: true, cropArtToSquare: false, saveArtAsJpg: true });
  assert.ok(!flags.includes('--postprocessor-args'));
});

test('JPG only: thumbnail written but not embedded', () => {
  const flags = buildAlbumArtArguments({ embedArt: false, cropArtToSquare: true, saveArtAsJpg: true });
  assert.ok(!flags.includes('--embed-thumbnail'));
  assert.ok(flags.includes('--write-thumbnail'));
});

test('no art at all: no thumbnail flags', () => {
  const flags = buildAlbumArtArguments({ embedArt: false, cropArtToSquare: true, saveArtAsJpg: false });
  assert.deepEqual(flags, []);
});

// ---------------------------------------------------------------------------
// Jobs: "Clear finished"
// ---------------------------------------------------------------------------

test('clear finished deletes done and cancelled jobs, keeps failed and active ones', () => {
  const jobsRepository = createJobsRepository(openDatabase(':memory:'));
  const statuses = ['waiting', 'downloading', 'done', 'cancelled', 'failed'];
  for (const status of statuses) {
    jobsRepository.insert({ id: status, url: 'u', status, options: {} });
  }
  assert.equal(jobsRepository.deleteFinished(), 2);
  const remaining = jobsRepository.listAll().map((job) => job.status).sort();
  assert.deepEqual(remaining, ['downloading', 'failed', 'waiting']);
});

// ---------------------------------------------------------------------------
// IPC channel names: the preload repeats them (it cannot import), so check they match.
// ---------------------------------------------------------------------------

function readChannelMap(filePath, objectName) {
  const source = readFileSync(filePath, 'utf8');
  const start = source.indexOf(`${objectName} = {`);
  const end = source.indexOf('};', start);
  const block = source.slice(start, end);
  const channelMap = {};
  for (const match of block.matchAll(/(\w+): '([^']+)'/g)) {
    channelMap[match[1]] = match[2];
  }
  return channelMap;
}

test('preload.cjs and ipc.js use exactly the same channel names', () => {
  const mainChannels = readChannelMap(path.join(testsDirectory, '..', 'src', 'main', 'ipc.js'), 'IPC_CHANNELS');
  const preloadChannels = readChannelMap(path.join(testsDirectory, '..', 'src', 'preload', 'preload.cjs'), 'CHANNELS');
  assert.ok(Object.keys(mainChannels).length > 20);
  assert.deepEqual(preloadChannels, mainChannels);
});
