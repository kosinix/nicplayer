// The Settings screen: library folder, downloads at once, yt-dlp updates and
// app updates.

import { describeAppUpdateStatus } from '../app-update-store.js';
import { createButton, createElement } from '../dom.js';

export function createSettingsView(context) {
  const { api, toast, appUpdates } = context;

  // --- Library folder -------------------------------------------------------

  const libraryPath = createElement('div', { className: 'settings-path', text: '…' });
  const changeFolderButton = createButton({ className: 'button', text: 'Change…', onClick: chooseLibraryFolder });
  const folderMessage = createElement('div', { className: 'message' });

  const libraryPanel = createElement('section', { className: 'panel', attributes: { 'aria-label': 'Library folder' } }, [
    createElement('h2', { text: 'Library folder' }),
    createElement('div', { className: 'settings-row' }, [libraryPath, changeFolderButton]),
    createElement('p', {
      className: 'settings-help',
      text: 'New downloads are saved here as <video id>.mp3 and <video id>.jpg. ' +
        'Songs you already downloaded stay where they are and keep playing.',
    }),
    folderMessage,
  ]);

  // --- Downloads at once ----------------------------------------------------

  const concurrencyInput = createElement('input', {
    className: 'text-input settings-number',
    attributes: { type: 'number', min: 1, max: 10, step: 1, id: 'concurrency-input' },
  });
  const concurrencyMessage = createElement('div', { className: 'message' });

  const downloadsPanel = createElement('section', { className: 'panel', attributes: { 'aria-label': 'Downloads' } }, [
    createElement('h2', { text: 'Downloads' }),
    createElement('div', { className: 'settings-row' }, [
      createElement('label', { text: 'Downloads at the same time', attributes: { for: 'concurrency-input' } }),
      concurrencyInput,
    ]),
    createElement('p', {
      className: 'settings-help',
      text: 'More parallel downloads finish a batch sooner but use more bandwidth and CPU (each one runs ffmpeg).',
    }),
    concurrencyMessage,
  ]);

  // --- Playsesh (phone) -------------------------------------------------------

  const skipLimitInput = createElement('input', {
    className: 'text-input settings-number',
    attributes: { type: 'number', min: 0, max: 20, step: 1, id: 'playsesh-skip-limit-input' },
  });
  const skipLimitMessage = createElement('div', { className: 'message' });

  const playseshPanel = createElement('section', { className: 'panel', attributes: { 'aria-label': 'Playsesh' } }, [
    createElement('h2', { text: 'Playsesh (phone)' }),
    createElement('div', { className: 'settings-row' }, [
      createElement('label', {
        text: 'Skips in a row before a song leaves its Playsesh',
        attributes: { for: 'playsesh-skip-limit-input' },
      }),
      skipLimitInput,
    ]),
    createElement('p', {
      className: 'settings-help',
      text: 'While a Playsesh plays on the phone, a song you skip this many times in a row is taken out of it. ' +
        'Listening to the song to the end starts the count again. 0 = never take songs out. ' +
        'The phone uses the new number after its next sync.',
    }),
    skipLimitMessage,
  ]);

  // --- yt-dlp ----------------------------------------------------------------

  const ytDlpVersionText = createElement('span', { text: 'yt-dlp version: …' });
  const updateButton = createButton({ className: 'button', text: 'Check for update', onClick: checkForUpdate });
  const updateOutput = createElement('pre', { className: 'settings-output' });
  updateOutput.hidden = true;

  const ytDlpPanel = createElement('section', { className: 'panel', attributes: { 'aria-label': 'yt-dlp' } }, [
    createElement('h2', { text: 'yt-dlp' }),
    createElement('div', { className: 'settings-row' }, [ytDlpVersionText, updateButton]),
    createElement('p', {
      className: 'settings-help',
      text: 'YouTube changes often break downloads. If downloads start failing, update yt-dlp first.',
    }),
    updateOutput,
  ]);

  // --- App updates -----------------------------------------------------------

  const appVersionText = createElement('span', { className: 'settings-app-version', text: 'nicplayer …' });
  const appUpdateStatusText = createElement('span', { className: 'settings-update-status', attributes: { role: 'status' } });
  // One button whose text and action follow the status (see showAppUpdateStatus).
  const appUpdateButton = createButton({ className: 'button', text: 'Check for updates', onClick: runAppUpdateAction });
  const releasePageButton = createButton({
    className: 'link-button',
    text: 'What\'s new',
    onClick: () => api.appUpdate.openReleasePage(),
  });
  releasePageButton.hidden = true;

  const autoUpdateCheckbox = createElement('input', { attributes: { type: 'checkbox', id: 'auto-update-checkbox' } });
  const appUpdateMessage = createElement('div', { className: 'message' });

  const appUpdatePanel = createElement('section', { className: 'panel', attributes: { 'aria-label': 'App updates' } }, [
    createElement('h2', { text: 'App updates' }),
    createElement('div', { className: 'settings-row' }, [appVersionText, appUpdateStatusText, releasePageButton, appUpdateButton]),
    createElement('label', { className: 'checkbox-label' }, [autoUpdateCheckbox, 'Update automatically']),
    createElement('p', {
      className: 'settings-help',
      text: 'On: nicplayer checks GitHub every few hours, downloads new versions by itself and installs them ' +
        'when you restart or quit it. Off: nothing is checked or downloaded until you click the button.',
    }),
    appUpdateMessage,
  ]);

  const element = createElement('div', { className: 'view' }, [
    createElement('div', { className: 'view-header' }, [createElement('h1', { text: 'Settings' })]),
    libraryPanel,
    downloadsPanel,
    playseshPanel,
    ytDlpPanel,
    appUpdatePanel,
  ]);

  // -------------------------------------------------------------------------

  function showMessage(messageElement, text, isError) {
    messageElement.textContent = text;
    messageElement.classList.toggle('error', isError);
  }

  function showSettings(settings) {
    libraryPath.textContent = settings.libraryDirectory;
    concurrencyInput.value = String(settings.maxConcurrentJobs);
    concurrencyInput.max = String(settings.maxAllowedConcurrentJobs);
    skipLimitInput.value = String(settings.playseshSkipLimit);
    skipLimitInput.max = String(settings.maxPlayseshSkipLimit);
  }

  async function loadSettings() {
    const result = await api.getSettings();
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    showSettings(result.settings);
  }

  async function chooseLibraryFolder() {
    const result = await api.chooseLibraryDirectory();
    if (result.ok) {
      showSettings(result.settings);
      showMessage(folderMessage, 'Saved. New downloads go to this folder.', false);
      return;
    }
    if (result.cancelled === true) {
      return;
    }
    showMessage(folderMessage, result.error, true);
  }

  async function saveConcurrency() {
    const result = await api.setMaxConcurrentJobs(Number(concurrencyInput.value));
    if (!result.ok) {
      showMessage(concurrencyMessage, result.error, true);
      return;
    }
    showSettings(result.settings);
    showMessage(concurrencyMessage, 'Saved.', false);
  }

  async function saveSkipLimit() {
    const result = await api.setPlayseshSkipLimit(Number(skipLimitInput.value));
    if (!result.ok) {
      showMessage(skipLimitMessage, result.error, true);
      return;
    }
    showSettings(result.settings);
    showMessage(skipLimitMessage, 'Saved. Sync the phone to use it there.', false);
  }

  async function loadYtDlpVersion() {
    const result = await api.getYtDlpVersion();
    if (result.ok) {
      ytDlpVersionText.textContent = `yt-dlp version: ${result.version}`;
    } else {
      ytDlpVersionText.textContent = `yt-dlp version: unknown (${result.error})`;
    }
  }

  async function checkForUpdate() {
    updateButton.disabled = true;
    updateButton.textContent = 'Checking…';
    updateOutput.hidden = true;
    try {
      const result = await context.checkForYtDlpUpdate();
      updateOutput.hidden = false;
      if (result.ok) {
        updateOutput.textContent = result.output ?? `yt-dlp ${result.version}`;
        ytDlpVersionText.textContent = `yt-dlp version: ${result.version}`;
      } else {
        updateOutput.textContent = result.error;
      }
    } finally {
      updateButton.disabled = false;
      updateButton.textContent = 'Check for update';
    }
  }

  // --- App updates ------------------------------------------------------------

  function showAppUpdateStatus() {
    const status = appUpdates.status;
    if (status === null) {
      return;
    }
    appVersionText.textContent = `nicplayer ${status.currentVersion}`;
    appUpdateStatusText.textContent = describeAppUpdateStatus(status);
    appUpdateStatusText.classList.toggle('error', status.state === 'error');
    autoUpdateCheckbox.checked = status.autoUpdate;
    releasePageButton.hidden = status.newVersion === null;

    appUpdateButton.className = 'button';
    appUpdateButton.disabled = false;
    if (status.state === 'unavailable') {
      appUpdateButton.textContent = 'Check for updates';
      appUpdateButton.disabled = true;
    } else if (status.state === 'checking') {
      appUpdateButton.textContent = 'Checking…';
      appUpdateButton.disabled = true;
    } else if (status.state === 'available') {
      appUpdateButton.textContent = `Download ${status.newVersion}`;
      appUpdateButton.className = 'button button-primary';
    } else if (status.state === 'downloading') {
      appUpdateButton.textContent = 'Downloading…';
      appUpdateButton.disabled = true;
    } else if (status.state === 'ready') {
      appUpdateButton.textContent = 'Restart to update';
      appUpdateButton.className = 'button button-primary';
    } else {
      appUpdateButton.textContent = 'Check for updates';
    }
  }

  async function runAppUpdateAction() {
    const state = appUpdates.status?.state;
    showMessage(appUpdateMessage, '', false);
    let result;
    if (state === 'available') {
      result = await api.appUpdate.download();
    } else if (state === 'ready') {
      result = await api.appUpdate.installNow();
    } else {
      result = await api.appUpdate.check();
    }
    if (!result.ok) {
      showMessage(appUpdateMessage, result.error, true);
      return;
    }
    appUpdates.applyResult(result);
  }

  async function saveAutoUpdate() {
    const result = await api.appUpdate.setAutoUpdate(autoUpdateCheckbox.checked);
    if (!result.ok) {
      showMessage(appUpdateMessage, result.error, true);
      return;
    }
    appUpdates.applyResult(result);
    showMessage(appUpdateMessage, 'Saved.', false);
  }

  appUpdates.addEventListener('change', showAppUpdateStatus);
  autoUpdateCheckbox.addEventListener('change', saveAutoUpdate);
  concurrencyInput.addEventListener('change', saveConcurrency);
  skipLimitInput.addEventListener('change', saveSkipLimit);

  return {
    element,
    title: 'Settings',
    onShow() {
      loadSettings();
      loadYtDlpVersion();
      showAppUpdateStatus();
    },
  };
}
