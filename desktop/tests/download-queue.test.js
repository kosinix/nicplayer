// Scheduling tests for DownloadQueue. The real download step (yt-dlp, ffmpeg) is
// replaced by a stub, so these tests run offline and in milliseconds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/main/database/open-database.js';
import { createJobsRepository, createTracksRepository } from '../src/main/database/repositories.js';
import { DownloadQueue } from '../src/main/jobs/download-queue.js';

const VIDEO_URLS = [
  'https://www.youtube.com/watch?v=aaaaaaaaaaa',
  'https://www.youtube.com/watch?v=bbbbbbbbbbb',
  'https://www.youtube.com/watch?v=ccccccccccc',
  'https://www.youtube.com/watch?v=ddddddddddd',
];

// A DownloadQueue whose download step waits until the test releases it.
class StubbedDownloadQueue extends DownloadQueue {
  constructor(dependencies) {
    super(dependencies);
    this.startCountByJobId = new Map();
    this.releaseByJobId = new Map();
  }

  async downloadAndAddTrack(job) {
    const previousCount = this.startCountByJobId.get(job.id) ?? 0;
    this.startCountByJobId.set(job.id, previousCount + 1);

    // Same shape as the real method: a few awaits BEFORE the first status update.
    // This gap is what allowed a job to be started twice.
    await Promise.resolve();
    await Promise.resolve();
    this.setStatus(job.id, 'downloading', 0, null);

    await new Promise((resolve) => {
      this.releaseByJobId.set(job.id, resolve);
    });
    this.setStatus(job.id, 'done', 100, null);
  }

  // The stub creates no folders, so there is nothing to delete.
  async deleteWorkDirectory() {}
}

function createQueue(maxConcurrentJobs, downloadFormat = 'm4a') {
  const database = openDatabase(':memory:');
  const jobsRepository = createJobsRepository(database);
  const tracksRepository = createTracksRepository(database);
  const queue = new StubbedDownloadQueue({
    jobsRepository,
    tracksRepository,
    getLibraryDirectory: () => 'unused',
    getMaxConcurrentJobs: () => maxConcurrentJobs,
    getDownloadFormat: () => downloadFormat,
  });
  return { queue, jobsRepository };
}

async function waitForAsyncWork() {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

test('enqueueing several jobs quickly starts each job exactly once', async () => {
  const { queue } = createQueue(3);

  for (const url of VIDEO_URLS.slice(0, 3)) {
    const result = queue.enqueue(url, {});
    assert.equal(result.ok, true);
  }
  await waitForAsyncWork();

  assert.equal(queue.startCountByJobId.size, 3);
  for (const [jobId, startCount] of queue.startCountByJobId) {
    assert.equal(startCount, 1, `job ${jobId} was started ${startCount} times`);
  }
});

test('never runs more jobs than the limit, and starts the next when one finishes', async () => {
  const { queue, jobsRepository } = createQueue(2);
  const jobIds = VIDEO_URLS.map((url) => queue.enqueue(url, {}).job.id);
  await waitForAsyncWork();

  assert.equal(queue.runningJobs.size, 2);
  assert.equal(jobsRepository.findById(jobIds[2]).status, 'waiting');

  queue.releaseByJobId.get(jobIds[0])();
  await waitForAsyncWork();

  assert.equal(jobsRepository.findById(jobIds[0]).status, 'done');
  assert.equal(jobsRepository.findById(jobIds[2]).status, 'downloading');
  assert.equal(queue.runningJobs.size, 2);
});

test('rejects a video that is already queued', () => {
  const { queue } = createQueue(1);
  queue.enqueue('https://www.youtube.com/watch?v=aaaaaaaaaaa', {});
  const duplicate = queue.enqueue('https://youtu.be/aaaaaaaaaaa', {});
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.error, /already in the download queue/);
});

test('cancelling a waiting job marks it cancelled without starting it', async () => {
  const { queue, jobsRepository } = createQueue(1);
  const firstJobId = queue.enqueue(VIDEO_URLS[0], {}).job.id;
  const secondJobId = queue.enqueue(VIDEO_URLS[1], {}).job.id;

  const result = await queue.cancel(secondJobId);
  assert.equal(result.ok, true);
  assert.equal(jobsRepository.findById(secondJobId).status, 'cancelled');

  await waitForAsyncWork();
  queue.releaseByJobId.get(firstJobId)();
  await waitForAsyncWork();
  assert.equal(queue.startCountByJobId.has(secondJobId), false);
});

test('start() puts jobs interrupted by a crash back in the queue', async () => {
  const { queue, jobsRepository } = createQueue(3);
  jobsRepository.insert({
    id: 'interrupted',
    url: VIDEO_URLS[0],
    status: 'downloading',
    options: { videoId: 'aaaaaaaaaaa', title: '', artist: '', splitArtistTitle: true },
  });

  await queue.start();
  await waitForAsyncWork();

  assert.equal(queue.startCountByJobId.get('interrupted'), 1);
  assert.equal(jobsRepository.findById('interrupted').status, 'downloading');
});

test('holdNewJobs keeps added jobs waiting until releaseHeldJobs', async () => {
  const { queue, jobsRepository } = createQueue(3);
  queue.holdNewJobs();
  const result = queue.enqueue(VIDEO_URLS[0]);
  await waitForAsyncWork();
  assert.equal(queue.hasRunningJobs(), false);
  assert.equal(jobsRepository.findById(result.job.id).status, 'waiting');

  queue.releaseHeldJobs();
  await waitForAsyncWork();
  assert.equal(queue.hasRunningJobs(), true);
  assert.equal(queue.startCountByJobId.get(result.job.id), 1);
});

test('a job keeps the download format chosen in Settings when it was added', () => {
  const m4aQueue = createQueue(0, 'm4a').queue;
  assert.equal(m4aQueue.enqueue(VIDEO_URLS[0], {}).job.options.audioFormat, 'm4a');

  const mp3Queue = createQueue(0, 'mp3').queue;
  assert.equal(mp3Queue.enqueue(VIDEO_URLS[0], {}).job.options.audioFormat, 'mp3');
});
