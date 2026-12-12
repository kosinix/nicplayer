// The download queue: runs at most N jobs at once (default 3) and stores every job
// in SQLite so the queue survives an app restart.
//
// Job lifecycle (status column):
//   waiting -> downloading -> converting -> done
//                         \-> failed       (error message kept; can be retried)
//   any unfinished state  -> cancelled    (process killed, partial files deleted)
//
// Each job works inside its own folder, <library>/.incomplete/<jobId>/. Only the
// finished audio file (MP3 or M4A) and JPG are moved into the library, so cancelling or failing a job
// simply deletes that folder and can never touch files of other tracks.

import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { AUDIO_FORMATS, isAudioFormatKey } from '../audio-formats.js';
import { writeTitleAndArtist } from '../ffmpeg/write-tags.js';
import { sha256OfFile } from '../hash-file.js';
import { DownloadCancelledError, startAudioDownload } from '../ytdlp/download-audio.js';
import { suggestTitleAndArtist } from '../ytdlp/title-parser.js';
import { parseYouTubeVideoUrl } from '../ytdlp/youtube-url.js';

const ACTIVE_STATUSES = ['waiting', 'downloading', 'converting'];

// Jobs saved before Phase 2 have no art options: they meant "all on".
function getArtOptions(jobOptions) {
  return {
    embedArt: jobOptions.embedArt !== false,
    cropArtToSquare: jobOptions.cropArtToSquare !== false,
    saveArtAsJpg: jobOptions.saveArtAsJpg !== false,
  };
}

// Jobs saved before the format setting existed were all MP3.
function getAudioFormat(jobOptions) {
  if (isAudioFormatKey(jobOptions.audioFormat)) {
    return jobOptions.audioFormat;
  }
  return 'mp3';
}

const INCOMPLETE_FOLDER_NAME = '.incomplete';

export class DownloadQueue extends EventEmitter {
  /**
   * @param {object} dependencies
   * @param {object} dependencies.jobsRepository
   * @param {object} dependencies.tracksRepository
   * @param {() => string} dependencies.getLibraryDirectory
   * @param {() => number} dependencies.getMaxConcurrentJobs
   * @param {() => string} dependencies.getDownloadFormat  'm4a' or 'mp3' (Settings)
   */
  constructor({ jobsRepository, tracksRepository, getLibraryDirectory, getMaxConcurrentJobs, getDownloadFormat }) {
    super();
    this.jobsRepository = jobsRepository;
    this.tracksRepository = tracksRepository;
    this.getLibraryDirectory = getLibraryDirectory;
    this.getMaxConcurrentJobs = getMaxConcurrentJobs;
    this.getDownloadFormat = getDownloadFormat;

    // jobId -> { cancelRequested, cancelDownload } for jobs that are running now.
    this.runningJobs = new Map();
    // jobId -> { speed, eta } live values that are not worth writing to the database.
    this.liveProgress = new Map();
    // True while yt-dlp updates itself at startup (see holdNewJobs): jobs can
    // still be added, but they wait until releaseHeldJobs is called.
    this.isHoldingNewJobs = false;
  }

  // -------------------------------------------------------------------------
  // Public API (called from IPC handlers)
  // -------------------------------------------------------------------------

  /** Call once at startup: puts interrupted jobs back in the queue and starts work. */
  async start() {
    const interruptedStatuses = ['downloading', 'converting'];
    for (const status of interruptedStatuses) {
      const interruptedJobs = this.jobsRepository.listByStatus(status);
      for (const job of interruptedJobs) {
        await this.deleteWorkDirectory(job.id);
        this.jobsRepository.updateStatus(job.id, { status: 'waiting', progress: 0, error: null });
      }
    }
    this.startWaitingJobs();
  }

  /**
   * Adds a download. options = { title, artist, splitArtistTitle, embedArt,
   * cropArtToSquare, saveArtAsJpg } (all optional: empty title/artist are filled
   * from the video title after the download; the art options default to true).
   * The audio format is the one chosen in Settings when the job is added.
   * Returns { ok: true, job } or { ok: false, error }.
   */
  enqueue(pastedUrl, options = {}) {
    const parsedUrl = parseYouTubeVideoUrl(pastedUrl);
    if (!parsedUrl.ok) {
      return { ok: false, error: parsedUrl.error };
    }
    const videoId = parsedUrl.videoId;

    const existingTrack = this.tracksRepository.findById(videoId);
    const trackIsInLibrary = existingTrack !== null && existingTrack.deletedAt === null;
    if (trackIsInLibrary) {
      return { ok: false, error: `"${existingTrack.title}" is already in your library.` };
    }

    const sameVideoIsQueued = this.findActiveJobForVideo(videoId) !== null;
    if (sameVideoIsQueued) {
      return { ok: false, error: 'This video is already in the download queue.' };
    }

    const jobOptions = {
      videoId,
      title: typeof options.title === 'string' ? options.title.trim() : '',
      artist: typeof options.artist === 'string' ? options.artist.trim() : '',
      splitArtistTitle: options.splitArtistTitle !== false,
      embedArt: options.embedArt !== false,
      cropArtToSquare: options.cropArtToSquare !== false,
      saveArtAsJpg: options.saveArtAsJpg !== false,
      audioFormat: this.getDownloadFormat(),
    };

    const jobId = randomUUID();
    this.jobsRepository.insert({ id: jobId, url: parsedUrl.canonicalUrl, status: 'waiting', options: jobOptions });
    this.emitJobUpdate(jobId);
    this.startWaitingJobs();

    return { ok: true, job: this.getJobSnapshot(jobId) };
  }

  /** Returns { ok: true } or { ok: false, error }. */
  async cancel(jobId) {
    const job = this.jobsRepository.findById(jobId);
    if (job === null) {
      return { ok: false, error: 'That download no longer exists.' };
    }
    if (!ACTIVE_STATUSES.includes(job.status)) {
      return { ok: false, error: `This download is already ${job.status}.` };
    }

    const runningJob = this.runningJobs.get(jobId);
    if (runningJob === undefined) {
      // Still waiting: nothing is running, so just mark it.
      this.setStatus(jobId, 'cancelled', 0, null);
      return { ok: true };
    }

    // Once files are being moved into the library, stopping halfway would leave an
    // audio file without a database row, so the last few seconds cannot be cancelled.
    if (runningJob.isSavingToLibrary) {
      return { ok: false, error: 'Too late to cancel: the track is already being saved to your library.' };
    }

    // Running: stop the process. runJob() notices and cleans up.
    runningJob.cancelRequested = true;
    if (runningJob.cancelDownload !== null) {
      await runningJob.cancelDownload();
    }
    return { ok: true };
  }

  /** Puts a failed or cancelled job back in the queue. Returns { ok } or { ok: false, error }. */
  retry(jobId) {
    const job = this.jobsRepository.findById(jobId);
    if (job === null) {
      return { ok: false, error: 'That download no longer exists.' };
    }
    const canRetry = job.status === 'failed' || job.status === 'cancelled';
    if (!canRetry) {
      return { ok: false, error: `Only failed or cancelled downloads can be retried (this one is ${job.status}).` };
    }
    const sameVideoIsQueued = this.findActiveJobForVideo(job.options.videoId) !== null;
    if (sameVideoIsQueued) {
      return { ok: false, error: 'This video is already in the download queue.' };
    }

    this.setStatus(jobId, 'waiting', 0, null);
    this.startWaitingJobs();
    return { ok: true };
  }

  /** Deletes done and cancelled jobs from the list. Returns { ok: true, deletedCount }. */
  clearFinished() {
    const deletedCount = this.jobsRepository.deleteFinished();
    return { ok: true, deletedCount };
  }

  /** Removes one failed or cancelled job from the list. Returns { ok } or { ok: false, error }. */
  dismiss(jobId) {
    const job = this.jobsRepository.findById(jobId);
    if (job === null) {
      return { ok: false, error: 'That download no longer exists.' };
    }
    const canDismiss = job.status === 'failed' || job.status === 'cancelled' || job.status === 'done';
    if (!canDismiss) {
      return { ok: false, error: `Cancel this download first (it is ${job.status}).` };
    }
    this.jobsRepository.deleteById(jobId);
    return { ok: true };
  }

  listJobs() {
    const jobs = this.jobsRepository.listAll();
    return jobs.map((job) => this.addLiveProgress(job));
  }

  hasRunningJobs() {
    return this.runningJobs.size > 0;
  }

  /**
   * Stops new jobs from starting (running jobs carry on). Used while yt-dlp.exe
   * updates itself, because Windows cannot replace an exe that a download is using.
   */
  holdNewJobs() {
    this.isHoldingNewJobs = true;
  }

  /** Undoes holdNewJobs and starts the jobs that waited. */
  releaseHeldJobs() {
    this.isHoldingNewJobs = false;
    this.startWaitingJobs();
  }

  // -------------------------------------------------------------------------
  // Scheduling
  // -------------------------------------------------------------------------

  startWaitingJobs() {
    if (this.isHoldingNewJobs) {
      return;
    }
    const maxConcurrentJobs = this.getMaxConcurrentJobs();
    const waitingJobs = this.jobsRepository.listByStatus('waiting');

    for (const job of waitingJobs) {
      const hasFreeSlot = this.runningJobs.size < maxConcurrentJobs;
      if (!hasFreeSlot) {
        break;
      }
      // A job that was just started is still "waiting" in the database until
      // runJob() reaches its first status update (after a few awaits). Without
      // this check the same job could be started twice: two yt-dlp processes in
      // one work folder, deleting each other's files.
      const isAlreadyRunning = this.runningJobs.has(job.id);
      if (isAlreadyRunning) {
        continue;
      }
      // runJob handles its own errors; we do not await it so jobs run in parallel.
      this.runJob(job);
    }
  }

  async runJob(job) {
    const runningJob = { cancelRequested: false, cancelDownload: null, isSavingToLibrary: false };
    this.runningJobs.set(job.id, runningJob);

    try {
      await this.downloadAndAddTrack(job, runningJob);
    } catch (error) {
      const wasCancelled = error instanceof DownloadCancelledError || runningJob.cancelRequested;
      if (wasCancelled) {
        this.setStatus(job.id, 'cancelled', 0, null);
      } else {
        this.setStatus(job.id, 'failed', 0, error.message);
      }
    } finally {
      await this.deleteWorkDirectory(job.id);
      this.runningJobs.delete(job.id);
      this.liveProgress.delete(job.id);
      this.startWaitingJobs();
    }
  }

  async downloadAndAddTrack(job, runningJob) {
    const libraryDirectory = this.getLibraryDirectory();
    const workDirectory = this.getWorkDirectory(job.id);
    await rm(workDirectory, { recursive: true, force: true });
    await mkdir(workDirectory, { recursive: true });
    // Cancel may have been pressed during the awaits above, before yt-dlp started.
    this.throwIfCancelled(runningJob);

    this.setStatus(job.id, 'downloading', 0, null);

    // 1. Download + convert with yt-dlp.
    const download = startAudioDownload({
      videoUrl: job.url,
      workDirectory,
      artOptions: getArtOptions(job.options),
      audioFormat: getAudioFormat(job.options),
      onProgress: (progress) => this.handleDownloadProgress(job.id, progress),
    });
    runningJob.cancelDownload = download.cancel;
    const downloadResult = await download.completion;
    runningJob.cancelDownload = null;
    this.throwIfCancelled(runningJob);

    this.setStatus(job.id, 'converting', 100, null);

    // 2. Decide the final Title/Artist: the user's edits win, otherwise suggestions.
    const metadata = downloadResult.metadata ?? {};
    const suggestion = suggestTitleAndArtist(metadata.title, metadata.uploader, job.options.splitArtistTitle);
    const title = job.options.title !== '' ? job.options.title : suggestion.title;
    const artist = job.options.artist !== '' ? job.options.artist : suggestion.artist;

    // From here on the job cannot be cancelled (see cancel()).
    this.throwIfCancelled(runningJob);
    runningJob.isSavingToLibrary = true;

    // 3. Write tags while moving the audio file into the library (no re-encode).
    await mkdir(libraryDirectory, { recursive: true });
    const videoId = job.options.videoId;
    const audioFormat = AUDIO_FORMATS[getAudioFormat(job.options)];
    const finalAudioPath = path.join(libraryDirectory, `${videoId}${audioFormat.extension}`);
    await writeTitleAndArtist({ sourcePath: downloadResult.filePath, destinationPath: finalAudioPath, title, artist });

    // 4. Move the square JPG next to it (yt-dlp names it <id>.jpg in the work folder),
    //    unless the user unticked "Save art as JPG".
    const workArtPath = path.join(workDirectory, `${videoId}.jpg`);
    let finalArtPath = null;
    const keepArtFile = getArtOptions(job.options).saveArtAsJpg;
    if (keepArtFile && existsSync(workArtPath)) {
      finalArtPath = path.join(libraryDirectory, `${videoId}.jpg`);
      await copyFile(workArtPath, finalArtPath);
    }

    // 5. Record the track.
    const fileSha256 = await sha256OfFile(finalAudioPath);
    const fileStats = await stat(finalAudioPath);
    const durationSec = typeof metadata.duration === 'number' ? Math.round(metadata.duration) : null;

    this.tracksRepository.upsert({
      id: videoId,
      title,
      artist,
      durationSec,
      filePath: finalAudioPath,
      artPath: finalArtPath,
      sha256: fileSha256,
      size: fileStats.size,
      sourceUrl: job.url,
    });

    this.setStatus(job.id, 'done', 100, null);
    this.emit('track-added', this.tracksRepository.findById(videoId));
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  throwIfCancelled(runningJob) {
    if (runningJob.cancelRequested) {
      throw new DownloadCancelledError();
    }
  }

  handleDownloadProgress(jobId, progress) {
    this.liveProgress.set(jobId, { speed: progress.speed, eta: progress.eta });

    const currentJob = this.jobsRepository.findById(jobId);
    const stageChanged = currentJob.status !== progress.stage;
    if (stageChanged) {
      // Status changes are written to the database.
      this.setStatus(jobId, progress.stage, progress.percent ?? 0, null);
      return;
    }
    // Plain progress ticks are only sent to the UI, not written (they arrive twice a second).
    const snapshot = { ...currentJob, progress: progress.percent ?? currentJob.progress };
    this.emit('job-updated', this.addLiveProgress(snapshot));
  }

  setStatus(jobId, status, progress, error) {
    this.jobsRepository.updateStatus(jobId, { status, progress, error });
    this.emitJobUpdate(jobId);
  }

  emitJobUpdate(jobId) {
    this.emit('job-updated', this.getJobSnapshot(jobId));
  }

  getJobSnapshot(jobId) {
    const job = this.jobsRepository.findById(jobId);
    return this.addLiveProgress(job);
  }

  addLiveProgress(job) {
    const live = this.liveProgress.get(job.id);
    if (live === undefined) {
      return { ...job, speed: null, eta: null };
    }
    return { ...job, speed: live.speed, eta: live.eta };
  }

  findActiveJobForVideo(videoId) {
    for (const status of ACTIVE_STATUSES) {
      const jobs = this.jobsRepository.listByStatus(status);
      const match = jobs.find((job) => job.options.videoId === videoId);
      if (match !== undefined) {
        return match;
      }
    }
    return null;
  }

  getWorkDirectory(jobId) {
    return path.join(this.getLibraryDirectory(), INCOMPLETE_FOLDER_NAME, jobId);
  }

  async deleteWorkDirectory(jobId) {
    // Windows can keep a file locked for a moment after taskkill, so retry a few times.
    await rm(this.getWorkDirectory(jobId), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
