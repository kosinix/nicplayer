// The Settings screen: library folder, downloads at once, and yt-dlp updates.

import { createButton, createElement } from '../dom.js';

export function createSettingsView(context) {
  const { api, toast } = context;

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

  const element = createElement('div', { className: 'view' }, [
    createElement('div', { className: 'view-header' }, [createElement('h1', { text: 'Settings' })]),
    libraryPanel,
    downloadsPanel,
    ytDlpPanel,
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

  concurrencyInput.addEventListener('change', saveConcurrency);

  return {
    element,
    title: 'Settings',
    onShow() {
      loadSettings();
      loadYtDlpVersion();
    },
  };
}
