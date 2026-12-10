// Phase 1 test page logic. Runs sandboxed: it can only use window.nicplayer
// (see src/preload/preload.cjs). All user-visible text is set with textContent,
// never innerHTML, so video titles cannot inject markup.

const api = window.nicplayer;

const urlInput = document.getElementById('url-input');
const fetchButton = document.getElementById('fetch-button');
const splitCheckbox = document.getElementById('split-checkbox');
const messageElement = document.getElementById('message');
const videoCard = document.getElementById('video-card');
const videoThumbnail = document.getElementById('video-thumbnail');
const videoOriginalTitle = document.getElementById('video-original-title');
const videoDuration = document.getElementById('video-duration');
const titleInput = document.getElementById('title-input');
const artistInput = document.getElementById('artist-input');
const downloadButton = document.getElementById('download-button');
const jobsContainer = document.getElementById('jobs');
const tracksList = document.getElementById('tracks');
const ytDlpVersionElement = document.getElementById('ytdlp-version');

const STATUS_LABELS = {
  waiting: 'Waiting',
  downloading: 'Downloading',
  converting: 'Converting',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

// jobId -> latest job object; rendered in creation order.
const jobsById = new Map();
// The URL of the video shown in the card (the canonical one from fetchInfo).
let currentVideoUrl = null;

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

function showMessage(text) {
  messageElement.textContent = text;
  messageElement.classList.remove('error');
}

function showError(text) {
  messageElement.textContent = text;
  messageElement.classList.add('error');
}

function formatDuration(totalSeconds) {
  if (typeof totalSeconds !== 'number') {
    return '';
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(Math.round(totalSeconds % 60)).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

// ---------------------------------------------------------------------------
// Step 1: fetch info
// ---------------------------------------------------------------------------

async function fetchInfo() {
  const url = urlInput.value.trim();
  videoCard.hidden = true;
  currentVideoUrl = null;
  fetchButton.disabled = true;
  showMessage('Fetching info…');

  try {
    const result = await api.fetchInfo(url, { splitArtistTitle: splitCheckbox.checked });
    if (!result.ok) {
      showError(result.error);
      return;
    }
    const info = result.info;
    currentVideoUrl = info.url;
    videoThumbnail.src = info.thumbnailUrl ?? '';
    videoOriginalTitle.textContent = `${info.videoTitle} · ${info.uploader}`;
    videoDuration.textContent = formatDuration(info.durationSec);
    titleInput.value = info.suggestedTitle;
    artistInput.value = info.suggestedArtist;
    videoCard.hidden = false;
    showMessage('');
  } finally {
    fetchButton.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Step 2: enqueue download
// ---------------------------------------------------------------------------

async function enqueueCurrentVideo() {
  if (currentVideoUrl === null) {
    showError('Fetch the video info first.');
    return;
  }
  const options = {
    title: titleInput.value,
    artist: artistInput.value,
    splitArtistTitle: splitCheckbox.checked,
  };
  const result = await api.enqueueDownload(currentVideoUrl, options);
  if (!result.ok) {
    showError(result.error);
    return;
  }
  showMessage(`Queued "${options.title}".`);
  videoCard.hidden = true;
  urlInput.value = '';
  currentVideoUrl = null;
}

// ---------------------------------------------------------------------------
// Queue rendering
// ---------------------------------------------------------------------------

function describeJob(job) {
  const label = STATUS_LABELS[job.status] ?? job.status;
  if (job.status === 'downloading') {
    const parts = [`${label} ${Math.round(job.progress)}%`];
    if (job.speed !== null) {
      parts.push(job.speed);
    }
    if (job.eta !== null) {
      parts.push(`ETA ${job.eta}`);
    }
    return parts.join(' · ');
  }
  return label;
}

function createJobElement(job) {
  const element = document.createElement('div');
  element.className = 'job';

  const title = document.createElement('div');
  title.className = 'title';
  const displayTitle = job.options.title !== '' ? job.options.title : job.url;
  title.textContent = job.options.artist !== '' ? `${job.options.artist} – ${displayTitle}` : displayTitle;
  element.append(title);

  const bar = document.createElement('div');
  bar.className = 'bar';
  const fill = document.createElement('div');
  fill.style.width = `${Math.max(0, Math.min(100, job.progress))}%`;
  bar.append(fill);
  element.append(bar);

  const statusRow = document.createElement('div');
  statusRow.className = 'row';
  const status = document.createElement('span');
  status.className = 'status';
  status.textContent = describeJob(job);
  statusRow.append(status);

  const isActive = job.status === 'waiting' || job.status === 'downloading' || job.status === 'converting';
  if (isActive) {
    const cancelButton = document.createElement('button');
    cancelButton.className = 'secondary';
    cancelButton.textContent = 'Cancel';
    cancelButton.addEventListener('click', async () => {
      const result = await api.cancelJob(job.id);
      if (!result.ok) {
        showError(result.error);
      }
    });
    statusRow.append(cancelButton);
  }

  const canRetry = job.status === 'failed' || job.status === 'cancelled';
  if (canRetry) {
    const retryButton = document.createElement('button');
    retryButton.className = 'secondary';
    retryButton.textContent = 'Retry';
    retryButton.addEventListener('click', async () => {
      const result = await api.retryJob(job.id);
      if (!result.ok) {
        showError(result.error);
      }
    });
    statusRow.append(retryButton);
  }
  element.append(statusRow);

  if (job.status === 'failed' && job.error) {
    const error = document.createElement('div');
    error.className = 'error';
    error.textContent = job.error;
    element.append(error);
  }
  return element;
}

function renderJobs() {
  const sortedJobs = [...jobsById.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const elements = sortedJobs.map(createJobElement);
  jobsContainer.replaceChildren(...elements);
}

// ---------------------------------------------------------------------------
// Tracks
// ---------------------------------------------------------------------------

async function renderTracks() {
  const result = await api.listTracks();
  if (!result.ok) {
    showError(result.error);
    return;
  }
  const items = result.tracks.map((track) => {
    const item = document.createElement('li');
    item.textContent = `${track.artist} – ${track.title} (${formatDuration(track.durationSec)}) · ${track.filePath}`;
    return item;
  });
  tracksList.replaceChildren(...items);
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

fetchButton.addEventListener('click', fetchInfo);
downloadButton.addEventListener('click', enqueueCurrentVideo);
urlInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    fetchInfo();
  }
});

// Ctrl+V anywhere in the window (outside a text box) fills the URL box and fetches info.
document.addEventListener('paste', (event) => {
  const target = event.target;
  const pastedIntoTextBox = target instanceof HTMLInputElement && target.type === 'text';
  if (pastedIntoTextBox) {
    return;
  }
  const pastedText = event.clipboardData.getData('text');
  urlInput.value = pastedText.trim();
  fetchInfo();
});

api.onJobProgress((job) => {
  jobsById.set(job.id, job);
  renderJobs();
});
api.onTrackAdded(() => {
  renderTracks();
});

async function loadInitialState() {
  const jobsResult = await api.listJobs();
  if (jobsResult.ok) {
    for (const job of jobsResult.jobs) {
      jobsById.set(job.id, job);
    }
    renderJobs();
  }
  await renderTracks();

  const versionResult = await api.getYtDlpVersion();
  if (versionResult.ok) {
    ytDlpVersionElement.textContent = `yt-dlp ${versionResult.version}`;
  } else {
    ytDlpVersionElement.textContent = 'yt-dlp: not available';
  }
}

loadInitialState();
