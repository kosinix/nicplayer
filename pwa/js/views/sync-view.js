// Sync (mockup "Phone: Sync"): the paired computer, "Check for new songs",
// the songs to download (all, or one at a time) with progress, and this
// phone's storage and Local Network Access status.
//
// Phase 4 version: the user starts each step. Phase 5 makes "Sync now" do it all.

import { createButton, createElement } from '../dom.js';
import { formatArtist, formatBytes, formatDate, formatDuration, formatTimeAgo } from '../format.js';
import { describeLocalNetworkPermission, queryLocalNetworkPermission } from '../local-network-permission.js';
import { countPendingEvents, getSetting } from '../database.js';
import { createArtwork, showToast } from '../ui-parts.js';

export function createSyncView({ store, sync, navigate }) {
  // Computer card
  const computerName = createElement('div', { className: 'card-title' });
  const computerDetails = createElement('div', { className: 'muted' });
  const lastCheckedElement = createElement('div', { className: 'muted' });
  const checkButton = createButton({ className: 'button button-primary', text: 'Check for new songs', onClick: checkComputer });

  // Messages
  const errorBox = createElement('div', { className: 'message message-error', attributes: { hidden: '', role: 'alert' } });

  // Download progress
  const progressText = createElement('div', { className: 'progress-text' });
  const progressFill = createElement('div', { className: 'progress-fill' });
  const cancelButton = createButton({ className: 'button', text: 'Stop after this song', onClick: () => sync.cancelDownloads() });
  const progressBox = createElement('div', { className: 'card', attributes: { hidden: '' } }, [
    progressText,
    createElement('div', { className: 'progress-bar' }, [progressFill]),
    createElement('p', { className: 'muted', text: 'Keep this screen open until the downloads finish.' }),
    cancelButton,
  ]);
  const failuresBox = createElement('div', { className: 'message message-warning', attributes: { hidden: '' } });

  // Songs to download
  const toDownloadHeading = createElement('h2', { className: 'section-heading' });
  const downloadAllButton = createButton({ className: 'button button-primary', text: 'Download all', onClick: downloadAll });
  const toDownloadList = createElement('ol', { className: 'track-list' });
  const toDownloadSection = createElement('div', {}, [
    createElement('div', { className: 'section-row' }, [toDownloadHeading, downloadAllButton]),
    toDownloadList,
  ]);

  // This phone
  const savedCountElement = createElement('div');
  const storageText = createElement('div', { className: 'muted' });
  const storageFill = createElement('div', { className: 'progress-fill' });
  const persistedText = createElement('div', { className: 'muted' });
  const permissionText = createElement('div', { className: 'muted' });
  const pendingEventsText = createElement('div', { className: 'muted' });

  const element = createElement('section', { className: 'screen', attributes: { 'aria-label': 'Sync' } }, [
    createElement('h1', { text: 'Sync' }),
    createElement('div', { className: 'card' }, [computerName, computerDetails, lastCheckedElement, checkButton]),
    errorBox,
    progressBox,
    failuresBox,
    toDownloadSection,
    createElement('h2', { className: 'section-heading', text: 'This phone' }),
    createElement('div', { className: 'card' }, [
      savedCountElement,
      createElement('div', { className: 'progress-bar' }, [storageFill]),
      storageText,
      persistedText,
      permissionText,
      pendingEventsText,
    ]),
    createButton({ className: 'button button-link', text: 'Pair a different computer', onClick: () => navigate('welcome') }),
  ]);

  async function checkComputer() {
    const succeeded = await sync.checkComputer();
    if (succeeded) {
      const newCount = store.tracksToDownload().length;
      if (newCount === 0) {
        showToast('This phone has every song from your computer.');
      } else {
        showToast(`${newCount} new ${newCount === 1 ? 'song' : 'songs'} on your computer.`);
      }
    }
    renderPhoneDetails();
  }

  async function downloadAll() {
    const trackIds = store.tracksToDownload().map((record) => record.id);
    await sync.downloadTracks(trackIds);
    afterDownloads();
  }

  async function downloadOne(record) {
    await sync.downloadTracks([record.id]);
    afterDownloads();
  }

  function afterDownloads() {
    if (sync.lastError === null && sync.lastFailures.length === 0) {
      showToast('Downloads finished.');
    }
    renderPhoneDetails();
  }

  function renderComputer() {
    const pairing = store.pairing;
    if (pairing === null) {
      computerName.textContent = 'Not paired';
      computerDetails.textContent = 'Pair this phone with your computer first.';
      lastCheckedElement.textContent = '';
      checkButton.hidden = true;
      return;
    }
    checkButton.hidden = false;
    computerName.textContent = `Computer at ${pairing.host}`;
    computerDetails.textContent = `This phone is "${pairing.deviceName}" · paired ${formatDate(pairing.pairedAt)}`;
    lastCheckedElement.textContent = `Last checked: ${formatTimeAgo(store.lastManifestAt)}`;
  }

  function renderError() {
    const error = sync.lastError;
    errorBox.hidden = error === null;
    if (error === null) {
      errorBox.replaceChildren();
      return;
    }
    const parts = [createElement('p', { text: error.message })];
    if (error.kind === 'permission-denied') {
      parts.push(createButton({ className: 'button', text: 'How to allow it', onClick: () => navigate('permission-help') }));
    }
    if (error.kind === 'unpaired') {
      parts.push(createButton({ className: 'button', text: 'Pair again', onClick: () => navigate('welcome') }));
    }
    if (error.kind === 'unreachable' || error.kind === 'timeout') {
      parts.push(createElement('p', {
        className: 'muted',
        text: 'If the computer\'s address changed, show a new pairing QR code on it and scan it again.',
      }));
    }
    errorBox.replaceChildren(...parts);
  }

  function renderProgress() {
    const isDownloading = sync.state === 'downloading';
    progressBox.hidden = !isDownloading || sync.progress === null;
    if (!progressBox.hidden) {
      const { done, total, currentTitle } = sync.progress;
      progressText.textContent = `Downloading ${done + 1} of ${total}: ${currentTitle}`;
      progressFill.style.width = `${(done / total) * 100}%`;
      cancelButton.disabled = sync.cancelRequested;
    }

    const failures = sync.lastFailures;
    failuresBox.hidden = failures.length === 0 || isDownloading;
    const failureItems = failures.map((failure) =>
      createElement('li', { text: `${failure.title}: ${failure.message}` }),
    );
    failuresBox.replaceChildren(
      createElement('p', { text: 'Some songs were not downloaded:' }),
      createElement('ul', {}, failureItems),
    );
  }

  function renderToDownload() {
    const records = store.tracksToDownload();
    const isBusy = sync.isBusy();
    toDownloadSection.hidden = records.length === 0;
    toDownloadHeading.textContent = `On your computer, not on this phone (${records.length})`;
    downloadAllButton.disabled = isBusy;
    checkButton.disabled = isBusy;
    checkButton.textContent = sync.state === 'checking' ? 'Checking…' : 'Check for new songs';

    const rows = records.map((record) => {
      let sizeText = '';
      if (typeof record.size === 'number') {
        sizeText = formatBytes(record.size);
      }
      const updateNote = record.savedSha256 === null ? '' : ' · changed on the computer';
      return createElement('li', { className: 'track-row track-row-static' }, [
        createArtwork(null, 'artwork-small'),
        createElement('div', { className: 'track-text' }, [
          createElement('div', { className: 'track-title', text: record.title }),
          createElement('div', {
            className: 'track-subtitle',
            text: `${formatArtist(record)} · ${formatDuration(record.durationSec)} · ${sizeText}${updateNote}`,
          }),
        ]),
        createButton({
          className: 'button button-small',
          text: 'Download',
          attributes: { disabled: isBusy ? '' : null },
          onClick: () => downloadOne(record),
        }),
      ]);
    });
    toDownloadList.replaceChildren(...rows);
  }

  async function renderPhoneDetails() {
    const savedCount = store.savedTracks().length;
    savedCountElement.textContent = `${savedCount} ${savedCount === 1 ? 'song' : 'songs'} saved on this phone`;

    if (typeof navigator.storage?.estimate === 'function') {
      const estimate = await navigator.storage.estimate();
      const usage = estimate.usage ?? 0;
      const quota = estimate.quota ?? 0;
      storageText.textContent = `${formatBytes(usage)} used of ${formatBytes(quota)} this app may use`;
      let percent = 0;
      if (quota > 0) {
        percent = (usage / quota) * 100;
      }
      storageFill.style.width = `${Math.max(1, percent)}%`;
    } else {
      storageText.textContent = 'Storage usage is not available in this browser.';
    }

    const persisted = await getSetting('storagePersisted', null);
    if (persisted === true) {
      persistedText.textContent = 'Songs are kept even when the phone is low on space.';
    } else if (persisted === false) {
      persistedText.textContent = 'Chrome may clear the songs if the phone runs very low on space (installing the app usually prevents this).';
    } else {
      persistedText.textContent = '';
    }

    const permission = await queryLocalNetworkPermission();
    let permissionLine = `Local network access: ${describeLocalNetworkPermission(permission)}`;
    if (permission.permissionName !== null) {
      permissionLine += ` (permission "${permission.permissionName}")`;
    }
    permissionText.textContent = permissionLine;

    const pendingCount = await countPendingEvents();
    pendingEventsText.textContent = `${pendingCount} plays and likes waiting to be sent to the computer`;
  }

  function render() {
    renderComputer();
    renderError();
    renderProgress();
    renderToDownload();
  }

  store.addEventListener('change', render);
  sync.addEventListener('change', render);

  function onShow() {
    render();
    renderPhoneDetails();
  }

  return { element, onShow, checkComputer };
}
