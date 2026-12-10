// Sync (mockup "Phone: Sync"): the paired computer and "Sync now", the sync's
// progress and result, the songs waiting to download (each can be skipped), the
// songs kept on the computer only (each can be downloaded), and this phone's
// storage, Local Network Access status and the "Remove songs deleted on the
// computer" setting.

import { createButton, createElement } from '../dom.js';
import { formatArtist, formatBytes, formatDate, formatDuration, formatTimeAgo } from '../format.js';
import { describeLocalNetworkPermission, queryLocalNetworkPermission } from '../local-network-permission.js';
import { countPendingEvents, getSetting } from '../database.js';
import { createArtwork, showToast } from '../ui-parts.js';
import { createInstallButton } from '../install-prompt.js';

function plural(count, singular, pluralWord) {
  if (count === 1) {
    return `1 ${singular}`;
  }
  return `${count} ${pluralWord}`;
}

/** One sentence about what the last sync did. */
function describeSummary(summary) {
  const parts = [];
  if (summary.downloadedCount > 0) {
    parts.push(`downloaded ${plural(summary.downloadedCount, 'song', 'songs')}`);
  }
  if (summary.removedCount > 0) {
    parts.push(`removed ${plural(summary.removedCount, 'song', 'songs')} deleted on the computer`);
  }
  if (summary.sentEventCount > 0) {
    parts.push(`sent ${plural(summary.sentEventCount, 'play or like', 'plays and likes')}`);
  }
  if (summary.sentPlaylistCount > 0) {
    parts.push(`sent ${plural(summary.sentPlaylistCount, 'playlist change', 'playlist changes')}`);
  }
  if (parts.length === 0) {
    return 'Everything was already up to date.';
  }
  const sentence = parts.join(', ');
  return `Sync finished: ${sentence}.`;
}

/** The line at the bottom of the Sync screen: which version of the app is running. */
export function describeAppVersion(version) {
  if (version === null) {
    return 'App version: unknown';
  }
  if (version === 'dev') {
    return 'App version: development copy';
  }
  return `App version: ${version}`;
}

export function createSyncView({ store, sync, navigate, updater }) {
  // Computer card
  const computerName = createElement('div', { className: 'card-title' });
  const computerDetails = createElement('div', { className: 'muted' });
  const lastSyncElement = createElement('div', { className: 'muted' });
  const syncButton = createButton({ className: 'button button-primary', text: 'Sync now', onClick: syncNow });

  // Messages
  const errorBox = createElement('div', { className: 'message message-error', attributes: { hidden: '', role: 'alert' } });
  const summaryBox = createElement('div', { className: 'message', attributes: { hidden: '', role: 'status' } });
  const failuresBox = createElement('div', { className: 'message message-warning', attributes: { hidden: '' } });

  // Progress
  const progressText = createElement('div', { className: 'progress-text' });
  const progressBytes = createElement('div', { className: 'muted' });
  const progressFill = createElement('div', { className: 'progress-fill' });
  const cancelButton = createButton({ className: 'button', text: 'Stop after this song', onClick: () => sync.cancelDownloads() });
  const progressBox = createElement('div', { className: 'card', attributes: { hidden: '' } }, [
    progressText,
    createElement('div', { className: 'progress-bar' }, [progressFill]),
    progressBytes,
    createElement('p', { className: 'muted', text: 'Keep this screen open until the sync finishes. If it stops, the next sync continues where it left off.' }),
    cancelButton,
  ]);

  // Songs waiting for the next sync
  const toDownloadHeading = createElement('h2', { className: 'section-heading' });
  const toDownloadList = createElement('ol', { className: 'track-list' });
  const toDownloadSection = createElement('div', {}, [toDownloadHeading, toDownloadList]);

  // Songs kept on the computer only
  const keptOffHeading = createElement('h2', { className: 'section-heading' });
  const keptOffList = createElement('ol', { className: 'track-list' });
  const keptOffSection = createElement('div', {}, [
    keptOffHeading,
    createElement('p', { className: 'muted', text: 'You removed these from this phone, so Sync leaves them on your computer.' }),
    keptOffList,
  ]);

  // This phone
  const savedCountElement = createElement('div');
  const storageText = createElement('div', { className: 'muted' });
  const storageFill = createElement('div', { className: 'progress-fill' });
  const persistedText = createElement('div', { className: 'muted' });
  const permissionText = createElement('div', { className: 'muted' });
  const pendingText = createElement('div', { className: 'muted' });
  const removeDeletedCheckbox = createElement('input', { attributes: { type: 'checkbox', id: 'remove-deleted-songs' } });
  removeDeletedCheckbox.addEventListener('change', () => {
    store.setRemoveDeletedSongs(removeDeletedCheckbox.checked);
  });

  const versionText = createElement('p', { className: 'muted app-version', text: describeAppVersion(null) });

  const element = createElement('section', { className: 'screen', attributes: { 'aria-label': 'Sync' } }, [
    createElement('h1', { text: 'Sync' }),
    createInstallButton(),
    createElement('div', { className: 'card' }, [computerName, computerDetails, lastSyncElement, syncButton]),
    errorBox,
    progressBox,
    summaryBox,
    failuresBox,
    toDownloadSection,
    createElement('h2', { className: 'section-heading', text: 'This phone' }),
    createElement('div', { className: 'card' }, [
      savedCountElement,
      createElement('div', { className: 'progress-bar' }, [storageFill]),
      storageText,
      persistedText,
      permissionText,
      pendingText,
      createElement('label', { className: 'checkbox-row', attributes: { for: 'remove-deleted-songs' } }, [
        removeDeletedCheckbox,
        createElement('span', { text: 'Remove songs deleted on the computer' }),
      ]),
    ]),
    keptOffSection,
    createButton({ className: 'button button-link', text: 'Pair a different computer', onClick: () => navigate('welcome') }),
    versionText,
  ]);

  async function syncNow() {
    const succeeded = await sync.syncNow();
    if (succeeded && sync.lastFailures.length === 0) {
      showToast(describeSummary(sync.summary));
    }
    renderPhoneDetails();
  }

  async function downloadKeptOffSong(record) {
    await store.allowOnPhone(record.id);
    const succeeded = await sync.downloadSongs([record.id]);
    if (succeeded && sync.lastFailures.length === 0) {
      showToast(`"${record.title}" is on this phone now.`);
    }
    renderPhoneDetails();
  }

  async function skipSong(record) {
    await store.keepOffPhone(record.id);
    showToast(`"${record.title}" stays on your computer only. You can download it later below.`);
  }

  function renderComputer() {
    const pairing = store.pairing;
    if (pairing === null) {
      computerName.textContent = 'Not paired';
      computerDetails.textContent = 'Pair this phone with your computer first.';
      lastSyncElement.textContent = '';
      syncButton.hidden = true;
      return;
    }
    syncButton.hidden = false;
    computerName.textContent = `Computer at ${pairing.host}`;
    computerDetails.textContent = `This phone is "${pairing.deviceName}" · paired ${formatDate(pairing.pairedAt)}`;
    lastSyncElement.textContent = `Last sync: ${formatTimeAgo(store.lastSyncAt)}`;

    syncButton.disabled = sync.isBusy();
    if (sync.state === 'syncing') {
      syncButton.textContent = 'Syncing…';
    } else if (sync.state === 'checking') {
      syncButton.textContent = 'Checking…';
    } else {
      syncButton.textContent = 'Sync now';
    }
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
        text: 'What was done so far is kept; the next sync continues. If the computer\'s address changed, show a new pairing QR code on it and scan it again.',
      }));
    }
    errorBox.replaceChildren(...parts);
  }

  function describeStep() {
    if (sync.step === 'sending') {
      return 'Sending plays and playlist changes…';
    }
    if (sync.step === 'checking') {
      return 'Checking your computer…';
    }
    if (sync.step === 'removing') {
      return 'Removing songs deleted on the computer…';
    }
    if (sync.step === 'downloading' && sync.progress !== null) {
      const { done, total, currentTitle } = sync.progress;
      return `Downloading ${done + 1} of ${total}: ${currentTitle}`;
    }
    if (sync.step === 'downloading') {
      return 'Getting ready to download…';
    }
    return 'Syncing…';
  }

  function renderProgress() {
    const isSyncing = sync.state === 'syncing';
    progressBox.hidden = !isSyncing;
    if (!isSyncing) {
      return;
    }

    progressText.textContent = describeStep();
    const progress = sync.progress;
    const isDownloading = sync.step === 'downloading' && progress !== null;
    cancelButton.hidden = !isDownloading;
    cancelButton.disabled = sync.cancelRequested;

    if (!isDownloading) {
      progressBytes.textContent = '';
      progressFill.style.width = '0%';
      return;
    }

    let songFraction = 0;
    if (typeof progress.bytesTotal === 'number' && progress.bytesTotal > 0) {
      songFraction = Math.min(1, progress.bytesDone / progress.bytesTotal);
      progressBytes.textContent = `${formatBytes(progress.bytesDone)} of ${formatBytes(progress.bytesTotal)}`;
    } else {
      progressBytes.textContent = '';
    }
    const overallFraction = (progress.done + songFraction) / progress.total;
    progressFill.style.width = `${overallFraction * 100}%`;
  }

  function renderResult() {
    const isIdle = !sync.isBusy();
    const summary = sync.summary;

    const showSummary = isIdle && summary !== null && sync.lastError === null;
    summaryBox.hidden = !showSummary;
    if (showSummary) {
      const lines = [createElement('p', { text: describeSummary(summary) })];
      for (const note of summary.notes) {
        lines.push(createElement('p', { className: 'muted', text: note }));
      }
      summaryBox.replaceChildren(...lines);
    }

    const failures = sync.lastFailures;
    failuresBox.hidden = failures.length === 0 || !isIdle;
    const failureItems = failures.map((failure) =>
      createElement('li', { text: `${failure.title}: ${failure.message}` }),
    );
    failuresBox.replaceChildren(
      createElement('p', { text: 'Some things did not sync (the next sync tries again):' }),
      createElement('ul', {}, failureItems),
    );
  }

  function createSongRow(record, button) {
    let sizeText = '';
    if (typeof record.size === 'number') {
      sizeText = ` · ${formatBytes(record.size)}`;
    }
    let updateNote = '';
    if (record.savedSha256 !== null) {
      updateNote = ' · changed on the computer';
    }
    return createElement('li', { className: 'track-row track-row-static' }, [
      createArtwork(null, 'artwork-small'),
      createElement('div', { className: 'track-text' }, [
        createElement('div', { className: 'track-title', text: record.title }),
        createElement('div', {
          className: 'track-subtitle',
          text: `${formatArtist(record)} · ${formatDuration(record.durationSec)}${sizeText}${updateNote}`,
        }),
      ]),
      button,
    ]);
  }

  function renderSongLists() {
    const isBusy = sync.isBusy();

    const toDownload = store.tracksToDownload();
    toDownloadSection.hidden = toDownload.length === 0 || sync.state === 'syncing';
    toDownloadHeading.textContent = `Waiting for the next sync (${toDownload.length})`;
    const toDownloadRows = toDownload.map((record) =>
      createSongRow(
        record,
        createButton({
          className: 'button button-small',
          text: 'Don\'t download',
          attributes: { disabled: isBusy ? '' : null },
          onClick: () => skipSong(record),
        }),
      ),
    );
    toDownloadList.replaceChildren(...toDownloadRows);

    const keptOff = store.tracksKeptOffPhone();
    keptOffSection.hidden = keptOff.length === 0;
    keptOffHeading.textContent = `On your computer only (${keptOff.length})`;
    const keptOffRows = keptOff.map((record) =>
      createSongRow(
        record,
        createButton({
          className: 'button button-small',
          text: 'Download',
          attributes: { disabled: isBusy ? '' : null },
          onClick: () => downloadKeptOffSong(record),
        }),
      ),
    );
    keptOffList.replaceChildren(...keptOffRows);
  }

  async function renderPhoneDetails() {
    const savedCount = store.savedTracks().length;
    savedCountElement.textContent = `${plural(savedCount, 'song', 'songs')} saved on this phone`;
    removeDeletedCheckbox.checked = store.removeDeletedSongs;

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

    const pendingEventCount = await countPendingEvents();
    const pendingPlaylistCount = store.playlists.filter((playlist) => playlist.changedOnPhone).length;
    pendingText.textContent =
      `Waiting to be sent: ${plural(pendingEventCount, 'play or like', 'plays and likes')}, ` +
      `${plural(pendingPlaylistCount, 'playlist change', 'playlist changes')}`;
  }

  function render() {
    renderComputer();
    renderError();
    renderProgress();
    renderResult();
    renderSongLists();
  }

  store.addEventListener('change', render);
  sync.addEventListener('change', render);

  async function renderVersion() {
    const version = await updater.getVersion();
    versionText.textContent = describeAppVersion(version);
  }

  function onShow() {
    render();
    renderPhoneDetails();
    renderVersion();
  }

  return { element, onShow, syncNow };
}
