// The Download screen (mockup "Desktop app: Download screen"):
// a tabbed panel (paste a YouTube link, or search YouTube) + options, the
// detected-video card with editable tags, the queue, and a "Recently added" grid.

import { createButton, createElement } from '../dom.js';
import { formatDuration, formatTrackName, getArtUrl } from '../format.js';
import { createIcon } from '../icons.js';
import { createTrackCard, markPlayingTrack } from '../track-components.js';

const OPTIONS_STORAGE_KEY = 'nicplayer.downloadOptions';
const TAB_STORAGE_KEY = 'nicplayer.downloadTab';
const RECENTLY_ADDED_COUNT = 12;
const ACTIVE_STATUSES = new Set(['waiting', 'downloading', 'converting']);

const STATUS_LABELS = {
  waiting: 'Waiting',
  downloading: 'Downloading',
  converting: 'Converting to MP3',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

// The four checkboxes; all on by default. Remembered between app starts.
const OPTION_DEFINITIONS = [
  { key: 'embedArt', label: 'Embed album art' },
  { key: 'cropArtToSquare', label: 'Crop art to square' },
  { key: 'saveArtAsJpg', label: 'Save art as JPG' },
  { key: 'splitArtistTitle', label: 'Split "Artist - Title"' },
];

function loadSavedOptions() {
  const options = {};
  for (const definition of OPTION_DEFINITIONS) {
    options[definition.key] = true;
  }
  const savedText = localStorage.getItem(OPTIONS_STORAGE_KEY);
  if (savedText === null) {
    return options;
  }
  try {
    const saved = JSON.parse(savedText);
    for (const definition of OPTION_DEFINITIONS) {
      if (typeof saved[definition.key] === 'boolean') {
        options[definition.key] = saved[definition.key];
      }
    }
  } catch {
    // Unreadable saved options: use the defaults.
  }
  return options;
}

export function createDownloadView(context) {
  const { api, player, library } = context;

  // -------------------------------------------------------------------------
  // New download panel
  // -------------------------------------------------------------------------

  const urlInput = createElement('input', {
    attributes: {
      id: 'url-input',
      type: 'text',
      placeholder: 'Paste a link, or press Ctrl+V anywhere',
      spellcheck: 'false',
      autocomplete: 'off',
    },
  });
  const urlBox = createElement('div', { className: 'url-box' }, [createIcon('link', 18), urlInput]);

  const formatSelect = createElement('select', { className: 'select-input', attributes: { id: 'format-select' } }, [
    createElement('option', { text: 'MP3 · best quality', attributes: { value: 'mp3' } }),
    createElement('option', { text: 'M4A · coming later', attributes: { value: 'm4a', disabled: '' } }),
  ]);
  const formatLabel = createElement('label', {
    className: 'visually-hidden',
    text: 'Format',
    attributes: { for: 'format-select' },
  });

  const downloadButton = createButton(
    { className: 'button button-primary button-large', onClick: enqueueDownload },
    [createIcon('download', 18), 'Download'],
  );

  const options = loadSavedOptions();
  const optionCheckboxes = {};
  const optionRow = createElement('div', { className: 'option-row' });
  for (const definition of OPTION_DEFINITIONS) {
    const checkbox = createElement('input', { attributes: { type: 'checkbox' } });
    checkbox.checked = options[definition.key];
    checkbox.addEventListener('change', () => {
      options[definition.key] = checkbox.checked;
      localStorage.setItem(OPTIONS_STORAGE_KEY, JSON.stringify(options));
      const splitChanged = definition.key === 'splitArtistTitle';
      if (splitChanged && currentInfo !== null) {
        // The suggested Title/Artist depend on this option: ask again.
        fetchInfo();
      }
    });
    optionCheckboxes[definition.key] = checkbox;
    optionRow.append(createElement('label', { className: 'checkbox-label' }, [checkbox, definition.label]));
  }

  const formMessage = createElement('div', { className: 'message', attributes: { role: 'status' } });

  const linkTabPanel = createElement('div', {
    className: 'panel-tab-content',
    attributes: { id: 'download-tab-link', role: 'tabpanel', 'aria-labelledby': 'download-tab-button-link' },
  }, [
    createElement('label', { className: 'visually-hidden', text: 'YouTube link', attributes: { for: 'url-input' } }),
    createElement('div', { className: 'url-row' }, [urlBox, formatLabel, formatSelect, downloadButton]),
    formMessage,
  ]);

  // -------------------------------------------------------------------------
  // YouTube search tab
  // -------------------------------------------------------------------------

  const searchInput = createElement('input', {
    attributes: {
      id: 'search-input',
      type: 'search',
      placeholder: 'Type a song, artist or keywords',
      spellcheck: 'false',
      autocomplete: 'off',
    },
  });
  const searchBox = createElement('div', { className: 'url-box' }, [createIcon('search', 18), searchInput]);
  const searchButton = createButton(
    { className: 'button button-primary button-large', onClick: runSearch },
    [createIcon('search', 18), 'Search'],
  );
  const searchMessage = createElement('div', { className: 'message', attributes: { role: 'status' } });
  const searchResultList = createElement('div', { className: 'search-results', attributes: { 'aria-label': 'Search results' } });

  const searchTabPanel = createElement('div', {
    className: 'panel-tab-content',
    attributes: { id: 'download-tab-search', role: 'tabpanel', 'aria-labelledby': 'download-tab-button-search' },
  }, [
    createElement('label', { className: 'visually-hidden', text: 'Search YouTube', attributes: { for: 'search-input' } }),
    createElement('div', { className: 'url-row' }, [searchBox, searchButton]),
    searchMessage,
    searchResultList,
  ]);

  // -------------------------------------------------------------------------
  // Tabs
  // -------------------------------------------------------------------------

  const TAB_DEFINITIONS = [
    { key: 'link', label: 'YouTube link', panel: linkTabPanel, focusTarget: urlInput },
    { key: 'search', label: 'YouTube search', panel: searchTabPanel, focusTarget: searchInput },
  ];
  const tabButtonsByKey = new Map();
  const tabList = createElement('div', { className: 'panel-tabs', attributes: { role: 'tablist', 'aria-label': 'How to find a video' } });
  for (const tab of TAB_DEFINITIONS) {
    const tabButton = createButton({
      className: 'panel-tab',
      text: tab.label,
      onClick: () => {
        selectTab(tab.key);
        tab.focusTarget.focus();
      },
      attributes: {
        id: `download-tab-button-${tab.key}`,
        role: 'tab',
        'aria-controls': tab.panel.id,
      },
    });
    tabButton.addEventListener('keydown', handleTabKeydown);
    tabButtonsByKey.set(tab.key, tabButton);
    tabList.append(tabButton);
  }

  const newDownloadPanel = createElement('section', { className: 'panel', attributes: { 'aria-label': 'New download' } }, [
    tabList,
    linkTabPanel,
    searchTabPanel,
    optionRow,
  ]);

  // -------------------------------------------------------------------------
  // Detected video card (editable Title/Artist)
  // -------------------------------------------------------------------------

  const cardThumbnail = createElement('img', { className: 'video-card-thumbnail', attributes: { alt: '' } });
  const titleInput = createElement('input', { className: 'text-input', attributes: { type: 'text', spellcheck: 'false' } });
  const artistInput = createElement('input', { className: 'text-input', attributes: { type: 'text', spellcheck: 'false' } });
  const cardSource = createElement('div', { className: 'muted' });
  const videoCard = createElement(
    'section',
    { className: 'panel video-card', attributes: { 'aria-label': 'Detected video' } },
    [
      cardThumbnail,
      createElement('div', { className: 'video-card-body' }, [
        createElement('div', { className: 'eyebrow', text: 'Ready to download · tags you can edit' }),
        createElement('div', { className: 'tag-fields' }, [
          createElement('label', { className: 'field' }, ['Title', titleInput]),
          createElement('label', { className: 'field' }, ['Artist', artistInput]),
        ]),
        cardSource,
      ]),
    ],
  );
  videoCard.hidden = true;

  // Enter in the tag fields downloads, like pressing the button.
  for (const input of [titleInput, artistInput]) {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        enqueueDownload();
      }
    });
  }

  // -------------------------------------------------------------------------
  // Queue
  // -------------------------------------------------------------------------

  const queueSummary = createElement('span', { className: 'muted' });
  const clearFinishedButton = createButton({ className: 'button', text: 'Clear finished', onClick: clearFinishedJobs });
  const jobList = createElement('div', { className: 'section' });
  const queueEmptyState = createElement('div', {
    className: 'empty-state',
    text: 'No downloads yet. Paste a YouTube link or search YouTube above to start one.',
  });
  const queueSection = createElement('section', { className: 'section', attributes: { 'aria-label': 'Queue' } }, [
    createElement('div', { className: 'section-header' }, [
      createElement('h2', { text: 'Queue' }),
      queueSummary,
      createElement('div', { className: 'section-header-end' }, [clearFinishedButton]),
    ]),
    queueEmptyState,
    jobList,
  ]);

  // -------------------------------------------------------------------------
  // Recently added
  // -------------------------------------------------------------------------

  const recentGrid = createElement('div', { className: 'track-grid' });
  const openLibraryButton = createButton({
    className: 'link-button',
    text: 'Open library',
    onClick: () => context.navigate('library'),
  });
  const recentSection = createElement('section', { className: 'section', attributes: { 'aria-label': 'Recently added' } }, [
    createElement('div', { className: 'section-header' }, [
      createElement('h2', { text: 'Recently added' }),
      createElement('div', { className: 'section-header-end' }, [openLibraryButton]),
    ]),
    recentGrid,
  ]);

  const element = createElement('div', { className: 'view' }, [
    createElement('div', { className: 'view-header' }, [createElement('h1', { text: 'Download' })]),
    newDownloadPanel,
    videoCard,
    queueSection,
    recentSection,
  ]);

  // -------------------------------------------------------------------------
  // Fetch info and enqueue
  // -------------------------------------------------------------------------

  // The info shown in the card, and the URL text it was fetched for.
  let currentInfo = null;
  let infoFetchedForText = null;
  // Each fetch gets a number; answers to older fetches are ignored.
  let latestFetchNumber = 0;

  function showFormMessage(text, isError) {
    formMessage.textContent = text;
    formMessage.classList.toggle('error', isError);
  }

  // The card belongs to the link tab: it shows only while that tab is open
  // and there is fetched info for the link.
  function updateVideoCardVisibility() {
    if (activeTabKey !== 'link') {
      videoCard.hidden = true;
      return;
    }
    if (currentInfo === null) {
      videoCard.hidden = true;
      return;
    }
    videoCard.hidden = false;
  }

  function hideVideoCard() {
    currentInfo = null;
    infoFetchedForText = null;
    updateVideoCardVisibility();
  }

  async function fetchInfo() {
    const urlText = urlInput.value.trim();
    if (urlText === '') {
      hideVideoCard();
      showFormMessage('', false);
      return;
    }

    latestFetchNumber += 1;
    const thisFetchNumber = latestFetchNumber;
    showFormMessage('Reading the video details…', false);

    const result = await api.fetchInfo(urlText, { splitArtistTitle: options.splitArtistTitle });
    const isStale = thisFetchNumber !== latestFetchNumber;
    if (isStale) {
      return;
    }
    if (!result.ok) {
      hideVideoCard();
      showFormMessage(result.error, true);
      return;
    }

    const info = result.info;
    currentInfo = info;
    infoFetchedForText = urlText;
    cardThumbnail.src = info.thumbnailUrl ?? '';
    titleInput.value = info.suggestedTitle;
    artistInput.value = info.suggestedArtist;
    const durationText = formatDuration(info.durationSec);
    let sourceText = `From the video title "${info.videoTitle}" by ${info.uploader}`;
    if (durationText !== '') {
      sourceText = `${sourceText} · ${durationText}`;
    }
    cardSource.textContent = sourceText;
    updateVideoCardVisibility();
    showFormMessage('', false);
  }

  async function enqueueDownload() {
    const urlText = urlInput.value.trim();
    if (urlText === '') {
      showFormMessage('Paste a YouTube link first.', true);
      urlInput.focus();
      return;
    }

    const enqueueOptions = {
      splitArtistTitle: options.splitArtistTitle,
      embedArt: options.embedArt,
      cropArtToSquare: options.cropArtToSquare,
      saveArtAsJpg: options.saveArtAsJpg,
      title: '',
      artist: '',
    };
    // Without fetched info (Download pressed right away), the title and artist
    // are filled in from the video title after the download.
    let urlToDownload = urlText;
    const cardMatchesUrl = currentInfo !== null && infoFetchedForText === urlText;
    if (cardMatchesUrl) {
      urlToDownload = currentInfo.url;
      enqueueOptions.title = titleInput.value;
      enqueueOptions.artist = artistInput.value;
    }

    downloadButton.disabled = true;
    try {
      const result = await api.enqueueDownload(urlToDownload, enqueueOptions);
      if (!result.ok) {
        showFormMessage(result.error, true);
        return;
      }
      // Ignore a fetch that may still be running for this URL.
      latestFetchNumber += 1;
      urlInput.value = '';
      hideVideoCard();
      showFormMessage('Added to the queue.', false);
    } finally {
      downloadButton.disabled = false;
    }
  }

  urlInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      fetchInfo();
    }
  });
  // Pasting into the box itself fetches right away (after the text lands).
  urlInput.addEventListener('paste', () => {
    setTimeout(fetchInfo, 0);
  });
  // Editing the link makes the card out of date.
  urlInput.addEventListener('input', () => {
    const textNow = urlInput.value.trim();
    if (currentInfo !== null && textNow !== infoFetchedForText) {
      hideVideoCard();
    }
  });

  /** Ctrl+V outside a text box (handled in app.js). */
  function handlePastedText(text) {
    selectTab('link');
    urlInput.value = text.trim();
    urlInput.focus();
    fetchInfo();
  }

  // -------------------------------------------------------------------------
  // Tabs
  // -------------------------------------------------------------------------

  const DEFAULT_TAB_KEY = 'search';
  let activeTabKey = DEFAULT_TAB_KEY;

  function loadSavedTabKey() {
    const savedKey = localStorage.getItem(TAB_STORAGE_KEY);
    const isKnownKey = TAB_DEFINITIONS.some((tab) => tab.key === savedKey);
    if (isKnownKey) {
      return savedKey;
    }
    return DEFAULT_TAB_KEY;
  }

  function selectTab(tabKey) {
    activeTabKey = tabKey;
    localStorage.setItem(TAB_STORAGE_KEY, tabKey);
    for (const tab of TAB_DEFINITIONS) {
      const isSelected = tab.key === tabKey;
      const tabButton = tabButtonsByKey.get(tab.key);
      tabButton.setAttribute('aria-selected', String(isSelected));
      // Only the selected tab is in the Tab order; arrow keys move between tabs.
      if (isSelected) {
        tabButton.tabIndex = 0;
      } else {
        tabButton.tabIndex = -1;
      }
      tab.panel.hidden = !isSelected;
    }
    updateVideoCardVisibility();
  }

  /** Left/Right (and Home/End) move between the tabs, as in the ARIA tabs pattern. */
  function handleTabKeydown(event) {
    const currentIndex = TAB_DEFINITIONS.findIndex((tab) => tab.key === activeTabKey);
    let nextIndex = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % TAB_DEFINITIONS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + TAB_DEFINITIONS.length) % TAB_DEFINITIONS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TAB_DEFINITIONS.length - 1;
    }
    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    const nextTab = TAB_DEFINITIONS[nextIndex];
    selectTab(nextTab.key);
    tabButtonsByKey.get(nextTab.key).focus();
  }

  // -------------------------------------------------------------------------
  // YouTube search
  // -------------------------------------------------------------------------

  // Each search gets a number; answers to older searches are ignored.
  let latestSearchNumber = 0;

  function showSearchMessage(text, isError) {
    searchMessage.textContent = text;
    searchMessage.classList.toggle('error', isError);
  }

  async function runSearch() {
    const query = searchInput.value.trim();
    if (query === '') {
      showSearchMessage('Type some words to search for.', true);
      searchInput.focus();
      return;
    }

    latestSearchNumber += 1;
    const thisSearchNumber = latestSearchNumber;
    stopPreview();
    showSearchMessage(`Searching YouTube for "${query}"…`, false);
    searchButton.disabled = true;

    let result;
    try {
      result = await api.searchVideos(query);
    } finally {
      const isLatestSearch = thisSearchNumber === latestSearchNumber;
      if (isLatestSearch) {
        searchButton.disabled = false;
      }
    }

    const isStale = thisSearchNumber !== latestSearchNumber;
    if (isStale) {
      return;
    }
    if (!result.ok) {
      searchResultList.replaceChildren();
      showSearchMessage(result.error, true);
      return;
    }
    if (result.results.length === 0) {
      searchResultList.replaceChildren();
      showSearchMessage(`No results for "${query}".`, false);
      return;
    }

    showSearchMessage('', false);
    const rows = result.results.map((searchResult) => createSearchResultRow(searchResult));
    searchResultList.replaceChildren(...rows);
  }

  function describeSearchResult(searchResult) {
    const parts = [];
    if (searchResult.channel !== '') {
      parts.push(searchResult.channel);
    }
    if (searchResult.isLive) {
      parts.push('Live stream');
    } else {
      const durationText = formatDuration(searchResult.durationSec);
      if (durationText !== '') {
        parts.push(durationText);
      }
    }
    return parts.join(' · ');
  }

  function createSearchResultRow(searchResult) {
    const thumbnail = createElement('img', {
      className: 'search-result-thumbnail',
      attributes: { alt: '', src: `https://i.ytimg.com/vi/${searchResult.videoId}/mqdefault.jpg` },
    });
    let titleText = searchResult.title;
    if (titleText === '') {
      titleText = searchResult.url;
    }
    const title = createElement('div', { className: 'job-title', text: titleText, attributes: { title: titleText } });
    const detail = createElement('div', { className: 'job-detail', text: describeSearchResult(searchResult) });

    // Preview: play the song from YouTube before downloading it.
    const playButton = createButton(
      { className: 'icon-button bordered', label: `Play ${titleText}` },
      [createIcon('play', 18)],
    );
    const progressFill = createElement('div', { className: 'progress-fill' });
    const progressTrack = createElement('div', {
      className: 'progress-track preview-progress-track',
      attributes: { title: 'Click to jump to a point in the song' },
    }, [progressFill]);
    const timeText = createElement('span', { className: 'preview-time' });
    const previewRow = createElement('div', { className: 'preview-row' }, [progressTrack, timeText]);
    previewRow.hidden = true;
    const rowControls = { searchResult, titleText, playButton, previewRow, progressFill, timeText };

    if (searchResult.isLive) {
      playButton.disabled = true;
      playButton.title = 'Live streams cannot be played here';
    }
    playButton.addEventListener('click', () => togglePreview(rowControls));
    progressTrack.addEventListener('click', (event) => seekPreview(rowControls, event, progressTrack));

    const rowDownloadButton = createButton(
      { className: 'button', label: `Download ${titleText}` },
      [createIcon('download', 18), 'Download'],
    );
    if (searchResult.isLive) {
      rowDownloadButton.disabled = true;
      rowDownloadButton.title = 'Live streams cannot be downloaded';
    }
    rowDownloadButton.addEventListener('click', () => downloadSearchResult(searchResult, rowDownloadButton));

    return createElement('div', { className: 'job-row search-result' }, [
      thumbnail,
      createElement('div', { className: 'job-body' }, [title, detail, previewRow]),
      createElement('div', { className: 'job-actions' }, [playButton, rowDownloadButton]),
    ]);
  }

  async function downloadSearchResult(searchResult, rowDownloadButton) {
    // No fetched info here: the title and artist are filled in from the video
    // title after the download, following the "Split" option.
    const enqueueOptions = {
      splitArtistTitle: options.splitArtistTitle,
      embedArt: options.embedArt,
      cropArtToSquare: options.cropArtToSquare,
      saveArtAsJpg: options.saveArtAsJpg,
      title: '',
      artist: '',
    };

    rowDownloadButton.disabled = true;
    const result = await api.enqueueDownload(searchResult.url, enqueueOptions);
    if (!result.ok) {
      rowDownloadButton.disabled = false;
      context.toast.error(result.error);
      return;
    }
    rowDownloadButton.replaceChildren(createIcon('check', 18), 'Added');
    rowDownloadButton.title = 'Added to the queue';
  }

  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      runSearch();
    }
  });

  // Clearing the search box (typing it empty, or its x button) clears the results.
  searchInput.addEventListener('input', () => {
    const isEmpty = searchInput.value.trim() === '';
    if (isEmpty) {
      clearSearchResults();
    }
  });

  function clearSearchResults() {
    // Ignore a search that may still be running.
    latestSearchNumber += 1;
    searchButton.disabled = false;
    stopPreview();
    searchResultList.replaceChildren();
    showSearchMessage('', false);
  }

  // -------------------------------------------------------------------------
  // Preview player for search results. Its own <audio> element, separate from
  // the music player (which only plays songs in the library). The two never play
  // at the same time.
  // -------------------------------------------------------------------------

  const previewAudio = new Audio();
  previewAudio.preload = 'auto';
  // The row whose song is loaded in previewAudio (or being loaded), or null.
  let previewControls = null;
  // Each stream-URL request gets a number; answers to older ones are ignored.
  let latestPreviewNumber = 0;

  function setPlayButtonIcon(controls, iconName, labelVerb) {
    const label = `${labelVerb} ${controls.titleText}`;
    controls.playButton.replaceChildren(createIcon(iconName, 18));
    controls.playButton.setAttribute('aria-label', label);
    controls.playButton.title = label;
  }

  function resetRowControls(controls) {
    controls.playButton.disabled = false;
    controls.playButton.classList.remove('is-loading');
    setPlayButtonIcon(controls, 'play', 'Play');
    controls.previewRow.hidden = true;
    controls.progressFill.style.width = '0%';
    controls.timeText.textContent = '';
  }

  function stopPreview() {
    latestPreviewNumber += 1;
    const controls = previewControls;
    // Cleared first, so the 'error' event fired by removing the src is ignored.
    previewControls = null;
    previewAudio.pause();
    previewAudio.removeAttribute('src');
    previewAudio.load();
    if (controls !== null) {
      resetRowControls(controls);
    }
  }

  function pauseMusicPlayer() {
    if (player.isPlaying) {
      player.togglePlayPause();
    }
  }

  function startPreviewPlayback() {
    pauseMusicPlayer();
    previewAudio.play().catch((error) => {
      // AbortError just means the source was replaced or removed meanwhile.
      if (error.name === 'AbortError') {
        return;
      }
      context.toast.error(`Could not play the preview: ${error.message}`);
    });
  }

  async function togglePreview(controls) {
    const isLoadedRow = previewControls === controls;
    if (isLoadedRow) {
      const isLoading = controls.playButton.classList.contains('is-loading');
      if (isLoading) {
        return;
      }
      if (previewAudio.paused) {
        startPreviewPlayback();
      } else {
        previewAudio.pause();
      }
      return;
    }

    stopPreview();
    previewControls = controls;
    latestPreviewNumber += 1;
    const thisPreviewNumber = latestPreviewNumber;

    controls.playButton.classList.add('is-loading');
    controls.previewRow.hidden = false;
    controls.timeText.textContent = 'Loading…';

    const result = await api.getPreviewStreamUrl(controls.searchResult.videoId);
    const isStale = thisPreviewNumber !== latestPreviewNumber;
    if (isStale) {
      return;
    }
    controls.playButton.classList.remove('is-loading');
    if (!result.ok) {
      stopPreview();
      context.toast.error(result.error);
      return;
    }

    previewAudio.src = result.streamUrl;
    startPreviewPlayback();
  }

  function seekPreview(controls, event, progressTrack) {
    if (previewControls !== controls) {
      return;
    }
    const duration = previewAudio.duration;
    const isDurationKnown = Number.isFinite(duration) && duration > 0;
    if (!isDurationKnown) {
      return;
    }
    const trackBounds = progressTrack.getBoundingClientRect();
    const clickOffset = event.clientX - trackBounds.left;
    const fraction = Math.max(0, Math.min(1, clickOffset / trackBounds.width));
    previewAudio.currentTime = fraction * duration;
  }

  function showPreviewProgress() {
    if (previewControls === null) {
      return;
    }
    const position = previewAudio.currentTime;
    const duration = previewAudio.duration;
    const isDurationKnown = Number.isFinite(duration) && duration > 0;
    if (!isDurationKnown) {
      return;
    }
    const percent = (position / duration) * 100;
    previewControls.progressFill.style.width = `${percent}%`;
    previewControls.timeText.textContent = `${formatDuration(position)} / ${formatDuration(duration)}`;
  }

  previewAudio.addEventListener('play', () => {
    if (previewControls !== null) {
      setPlayButtonIcon(previewControls, 'pause', 'Pause');
    }
  });
  previewAudio.addEventListener('pause', () => {
    if (previewControls !== null) {
      setPlayButtonIcon(previewControls, 'play', 'Play');
    }
  });
  previewAudio.addEventListener('timeupdate', showPreviewProgress);
  previewAudio.addEventListener('durationchange', showPreviewProgress);
  previewAudio.addEventListener('ended', () => {
    // Back to the start, ready to play again.
    previewAudio.currentTime = 0;
    showPreviewProgress();
  });
  previewAudio.addEventListener('error', () => {
    if (previewControls === null) {
      return;
    }
    stopPreview();
    context.toast.error('The preview stopped: YouTube did not send the audio. Try playing it again.');
  });

  // When the music player starts, the preview pauses.
  player.addEventListener('statechange', () => {
    if (player.isPlaying) {
      previewAudio.pause();
    }
  });

  // -------------------------------------------------------------------------
  // Queue rendering. Rows are updated in place (progress arrives twice a second
  // per job), so buttons keep their focus while a download runs.
  // -------------------------------------------------------------------------

  const jobsById = new Map();
  const rowsByJobId = new Map();
  let maxConcurrentJobs = null;

  function findTrackForJob(job) {
    if (job.status !== 'done') {
      return null;
    }
    return library.findById(job.options.videoId);
  }

  function describeJobTitle(job) {
    const track = findTrackForJob(job);
    if (track !== null) {
      return formatTrackName(track);
    }
    const title = job.options.title ?? '';
    const artist = job.options.artist ?? '';
    if (title !== '' && artist !== '') {
      return `${artist} – ${title}`;
    }
    if (title !== '') {
      return title;
    }
    return job.url;
  }

  function describeJobStatus(job) {
    const label = STATUS_LABELS[job.status] ?? job.status;
    if (job.status === 'downloading') {
      return `${label} ${Math.round(job.progress)}%`;
    }
    return label;
  }

  function describeJobDetail(job) {
    if (job.status === 'waiting') {
      return 'Waiting for a free slot';
    }
    if (job.status === 'downloading') {
      const parts = [];
      if (job.speed !== null && job.speed !== undefined) {
        parts.push(job.speed);
      }
      if (job.eta !== null && job.eta !== undefined) {
        parts.push(`${job.eta} left`);
      }
      if (parts.length === 0) {
        return 'Starting…';
      }
      return parts.join(' · ');
    }
    if (job.status === 'converting') {
      return 'ffmpeg: converting to MP3 · writing tags and album art';
    }
    if (job.status === 'done') {
      const parts = ['MP3'];
      if (job.options.embedArt === false) {
        parts.push('tags embedded');
      } else {
        parts.push('tags and album art embedded');
      }
      if (job.options.saveArtAsJpg !== false) {
        parts.push('art saved as JPG');
      }
      return parts.join(' · ');
    }
    if (job.status === 'failed') {
      return job.error ?? 'Unknown error';
    }
    return 'Cancelled. Retry to download it again.';
  }

  function describeProgressPercent(job) {
    if (job.status === 'downloading') {
      return Math.max(0, Math.min(100, job.progress));
    }
    const isComplete = job.status === 'converting' || job.status === 'done';
    if (isComplete) {
      return 100;
    }
    return 0;
  }

  async function runJobCommand(command, jobId) {
    const result = await command(jobId);
    if (!result.ok) {
      context.toast.error(result.error);
    }
    return result;
  }

  function buildJobActions(job) {
    const buttons = [];
    if (ACTIVE_STATUSES.has(job.status)) {
      buttons.push(createButton(
        { className: 'icon-button bordered', label: 'Cancel download', onClick: () => runJobCommand(api.cancelJob, job.id) },
        [createIcon('close', 18)],
      ));
      return buttons;
    }
    if (job.status === 'done') {
      const track = findTrackForJob(job);
      if (track !== null) {
        buttons.push(createButton(
          { className: 'icon-button bordered', label: `Play ${track.title}`, onClick: () => player.playList([track], 0) },
          [createIcon('play', 18)],
        ));
      }
      return buttons;
    }
    // failed or cancelled
    buttons.push(createButton(
      { className: 'icon-button bordered', label: 'Retry download', onClick: () => runJobCommand(api.retryJob, job.id) },
      [createIcon('retry', 18)],
    ));
    buttons.push(createButton(
      {
        className: 'icon-button bordered',
        label: 'Remove from the list',
        onClick: async () => {
          const result = await runJobCommand(api.dismissJob, job.id);
          if (result.ok) {
            removeJobFromList(job.id);
          }
        },
      },
      [createIcon('close', 18)],
    ));
    return buttons;
  }

  function createJobRow() {
    const thumbnail = createElement('img', { className: 'job-thumbnail', attributes: { alt: '' } });
    const title = createElement('span', { className: 'job-title' });
    const status = createElement('span', { className: 'job-status' });
    const progressFill = createElement('div', { className: 'progress-fill' });
    const detail = createElement('div', { className: 'job-detail' });
    const actions = createElement('div', { className: 'job-actions' });
    const rowElement = createElement('div', { className: 'job-row' }, [
      thumbnail,
      createElement('div', { className: 'job-body' }, [
        createElement('div', { className: 'job-title-row' }, [title, status]),
        createElement('div', { className: 'progress-track' }, [progressFill]),
        detail,
      ]),
      actions,
    ]);

    let shownStatus = null;
    let shownThumbnailUrl = null;
    let shownTrackFound = null;

    function update(job) {
      const track = findTrackForJob(job);

      let thumbnailUrl = `https://i.ytimg.com/vi/${job.options.videoId}/default.jpg`;
      if (track !== null && getArtUrl(track) !== null) {
        thumbnailUrl = getArtUrl(track);
      }
      if (thumbnailUrl !== shownThumbnailUrl) {
        thumbnail.src = thumbnailUrl;
        shownThumbnailUrl = thumbnailUrl;
      }

      rowElement.setAttribute('data-status', job.status);
      title.textContent = describeJobTitle(job);
      title.title = title.textContent;
      status.textContent = describeJobStatus(job);
      status.className = `job-status status-${job.status}`;
      progressFill.className = `progress-fill fill-${job.status}`;
      progressFill.style.width = `${describeProgressPercent(job)}%`;
      detail.textContent = describeJobDetail(job);

      // Rebuild the buttons only when they change, so focus is not lost.
      const trackFound = track !== null;
      const buttonsChanged = job.status !== shownStatus || trackFound !== shownTrackFound;
      if (buttonsChanged) {
        actions.replaceChildren(...buildJobActions(job));
        shownStatus = job.status;
        shownTrackFound = trackFound;
      }
    }

    return { element: rowElement, update };
  }

  function renderQueueSummary() {
    const jobs = [...jobsById.values()];
    const runningCount = jobs.filter((job) => job.status === 'downloading' || job.status === 'converting').length;
    const waitingCount = jobs.filter((job) => job.status === 'waiting').length;
    const finishedCount = jobs.filter((job) => job.status === 'done' || job.status === 'cancelled').length;

    const parts = [`${runningCount} running`, `${waitingCount} waiting`];
    if (maxConcurrentJobs !== null) {
      parts.push(`up to ${maxConcurrentJobs} at a time`);
    }
    queueSummary.textContent = parts.join(' · ');
    clearFinishedButton.disabled = finishedCount === 0;
    queueEmptyState.hidden = jobs.length > 0;
  }

  function showJob(job) {
    jobsById.set(job.id, job);
    let row = rowsByJobId.get(job.id);
    if (row === undefined) {
      row = createJobRow();
      rowsByJobId.set(job.id, row);
      jobList.append(row.element);
    }
    row.update(job);
    renderQueueSummary();
  }

  function removeJobFromList(jobId) {
    jobsById.delete(jobId);
    const row = rowsByJobId.get(jobId);
    if (row !== undefined) {
      row.element.remove();
      rowsByJobId.delete(jobId);
    }
    renderQueueSummary();
  }

  async function clearFinishedJobs() {
    const result = await api.clearFinishedJobs();
    if (!result.ok) {
      context.toast.error(result.error);
      return;
    }
    for (const job of [...jobsById.values()]) {
      const isFinished = job.status === 'done' || job.status === 'cancelled';
      if (isFinished) {
        removeJobFromList(job.id);
      }
    }
  }

  async function loadJobs() {
    const result = await api.listJobs();
    if (!result.ok) {
      context.toast.error(result.error);
      return;
    }
    // listJobs is oldest first, which is the order the rows should appear in.
    for (const job of result.jobs) {
      showJob(job);
    }
  }

  async function loadMaxConcurrentJobs() {
    const result = await api.getSettings();
    if (result.ok) {
      maxConcurrentJobs = result.settings.maxConcurrentJobs;
      renderQueueSummary();
    }
  }

  // -------------------------------------------------------------------------
  // Recently added
  // -------------------------------------------------------------------------

  function renderRecentlyAdded() {
    const recentTracks = library.tracks.slice(0, RECENTLY_ADDED_COUNT);
    recentSection.hidden = recentTracks.length === 0;
    const cards = recentTracks.map((track, index) => {
      return createTrackCard(context, track, {
        onPlay: () => player.playList(recentTracks, index),
        subtitle: `${track.artist === '' ? 'Unknown artist' : track.artist} · MP3`,
      });
    });
    recentGrid.replaceChildren(...cards);
    markCurrentTrack();
  }

  function markCurrentTrack() {
    const currentTrack = player.currentTrack;
    let currentId = null;
    if (currentTrack !== null) {
      currentId = currentTrack.id;
    }
    markPlayingTrack(recentGrid, currentId);
  }

  // -------------------------------------------------------------------------
  // Wiring
  // -------------------------------------------------------------------------

  api.onJobProgress((job) => showJob(job));

  library.addEventListener('change', () => {
    renderRecentlyAdded();
    // Done jobs show the track's final name and art once the library has it.
    for (const job of jobsById.values()) {
      rowsByJobId.get(job.id).update(job);
    }
  });
  player.addEventListener('trackchange', markCurrentTrack);

  selectTab(loadSavedTabKey());
  loadJobs();
  loadMaxConcurrentJobs();
  renderQueueSummary();

  return {
    element,
    title: 'Download',
    onShow() {
      loadMaxConcurrentJobs();
    },
    onHide() {
      // The preview's controls are on this screen: do not keep playing out of sight.
      previewAudio.pause();
    },
    handlePastedText,
  };
}
