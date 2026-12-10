// The "Install app" button (Welcome, Pair and Sync screens).
//
// Chrome fires "beforeinstallprompt" when the page can be installed; the event is
// kept and the button opens Chrome's own install dialog with it. Without the event
// (dismissed before, already installed, another browser) the button shows how to
// install from the browser menu instead. Hidden inside the installed app.
//
// The listeners are added when this module loads (app.js imports it first thing),
// so an early event is not missed.
//
// Pairing in the browser and then installing keeps the pairing and the songs: the
// browser tab and the installed app share this site's storage.

import { createButton, createElement } from './dom.js';
import { createIcon } from './icons.js';
import { openActionSheet, showToast } from './ui-parts.js';

/**
 * What the button does. Pure, for tests.
 * @returns {'hidden'|'prompt'|'instructions'}
 */
export function decideInstallButton({ isStandalone, installedThisSession, hasPromptEvent }) {
  if (isStandalone) {
    return 'hidden';
  }
  if (installedThisSession) {
    return 'hidden';
  }
  if (hasPromptEvent) {
    return 'prompt';
  }
  return 'instructions';
}

// Module state, shared by every button.
let deferredPromptEvent = null;
let installedThisSession = false;
const buttonUpdaters = new Set();

function isStandaloneDisplay() {
  if (typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(display-mode: standalone)').matches;
}

function currentDecision() {
  return decideInstallButton({
    isStandalone: isStandaloneDisplay(),
    installedThisSession,
    hasPromptEvent: deferredPromptEvent !== null,
  });
}

function updateAllButtons() {
  for (const updateButton of buttonUpdaters) {
    updateButton();
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    // Our button replaces Chrome's small install bar.
    event.preventDefault();
    deferredPromptEvent = event;
    updateAllButtons();
  });

  window.addEventListener('appinstalled', () => {
    deferredPromptEvent = null;
    installedThisSession = true;
    updateAllButtons();
    showToast('nicplayer is installed. Open it from your home screen.');
  });
}

function openInstallInstructions() {
  const header = createElement('div', { className: 'sheet-instructions' }, [
    createElement('h2', { text: 'Install nicplayer' }),
    createElement('ol', { className: 'steps' }, [
      createElement('li', { text: 'Tap the ⋮ menu at the top right of Chrome.' }),
      createElement('li', { text: 'Tap "Install app" (or "Add to Home screen").' }),
      createElement('li', { text: 'Open nicplayer from your home screen or app list.' }),
    ]),
    createElement('p', {
      className: 'muted',
      text: 'Already installed? Open it from your home screen: this tab and the app share the same songs and pairing.',
    }),
  ]);
  openActionSheet({
    label: 'Install nicplayer',
    header,
    actions: [{ icon: 'close', label: 'Close', onSelect: () => {} }],
  });
}

async function openChromeInstallDialog() {
  const promptEvent = deferredPromptEvent;
  // The event works only once.
  deferredPromptEvent = null;
  try {
    await promptEvent.prompt();
  } catch (error) {
    // Chrome refused to show its dialog (for example no real tap); the menu steps still work.
    console.warn('Chrome did not show the install dialog:', error);
    updateAllButtons();
    openInstallInstructions();
    return;
  }
  const choice = await promptEvent.userChoice;
  if (choice.outcome !== 'accepted') {
    // Chrome may offer the event again later; until then the button shows the menu steps.
    updateAllButtons();
  }
}

/** A full-width "Install app" button that keeps itself up to date. */
export function createInstallButton() {
  const button = createButton(
    {
      className: 'button button-primary button-wide install-button',
      onClick: () => {
        const decision = currentDecision();
        if (decision === 'prompt') {
          openChromeInstallDialog();
          return;
        }
        if (decision === 'instructions') {
          openInstallInstructions();
        }
      },
    },
    [createIcon('download', 22), createElement('span', { text: 'Install app' })],
  );

  function updateButton() {
    button.hidden = currentDecision() === 'hidden';
  }
  buttonUpdaters.add(updateButton);
  updateButton();
  return button;
}

// The installed app opened in a tab can switch display mode (rare); keep buttons right.
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  window.matchMedia('(display-mode: standalone)').addEventListener('change', updateAllButtons);
}
