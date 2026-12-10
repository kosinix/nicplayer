// The screens around pairing (not in the mockups; kept simple):
//   welcome           how to pair: scan the QR code shown by the desktop app
//   pairing           opened from the QR link: name this phone, tap Pair
//   permission-help   what to do when Chrome blocks Local Network Access

import { createButton, createElement } from '../dom.js';
import { createIcon } from '../icons.js';
import { createInstallButton } from '../install-prompt.js';
import { showToast } from '../ui-parts.js';

const DEFAULT_DEVICE_NAME = 'Android phone';

function createSteps(stepTexts) {
  const items = stepTexts.map((text) => createElement('li', { text }));
  return createElement('ol', { className: 'steps' }, items);
}

/**
 * A link to the about page (site/, deployed at about/). Someone who opens the
 * app's address on a computer lands on this screen; the about page has the
 * Windows installer.
 */
function createAboutLink() {
  return createElement('p', { className: 'about-link' }, [
    createElement('span', { className: 'muted', text: 'Don\'t have nicplayer on your computer yet? ' }),
    createElement('a', { text: 'Get it for Windows', attributes: { href: 'about/' } }),
  ]);
}

// ---------------------------------------------------------------------------
// Welcome
// ---------------------------------------------------------------------------

export function createWelcomeView({ store, navigate }) {
  const pairedNote = createElement('p', { className: 'message', attributes: { hidden: '' } });
  const backButton = createButton({ className: 'button button-link', text: 'Back to Sync', onClick: () => navigate('sync') });

  const element = createElement('section', { className: 'screen screen-centered', attributes: { 'aria-label': 'Pair with your computer' } }, [
    createInstallButton(),
    createElement('div', { className: 'welcome-icon' }, [createIcon('music', 40)]),
    createElement('h1', { text: 'Pair with your computer' }),
    createElement('p', { className: 'muted', text: 'nicplayer copies the songs from your computer to this phone, so they play without a connection.' }),
    createSteps([
      'Open nicplayer on your computer.',
      'Click "Show pairing QR code" at the bottom of the window.',
      'Scan the code with this phone\'s camera and open the link.',
    ]),
    createElement('p', { className: 'muted', text: 'The phone must be on the same Wi-Fi as the computer.' }),
    pairedNote,
    backButton,
    createAboutLink(),
  ]);

  function onShow() {
    const isPaired = store.isPaired();
    backButton.hidden = !isPaired;
    pairedNote.hidden = !isPaired;
    if (isPaired) {
      pairedNote.textContent = `This phone is paired with the computer at ${store.pairing.host}. Scanning a code from a different computer replaces that pairing and removes its songs from this phone.`;
    }
  }

  return { element, onShow };
}

// ---------------------------------------------------------------------------
// Pairing (from the QR link)
// ---------------------------------------------------------------------------

export function createPairingView({ store, sync, navigate, afterPaired }) {
  const title = createElement('h1', { text: 'Pair this phone' });
  const hostText = createElement('p');
  const replaceWarning = createElement('p', { className: 'message message-warning', attributes: { hidden: '' } });
  const nameInput = createElement('input', {
    className: 'text-input',
    attributes: { type: 'text', maxlength: '100', autocomplete: 'off', id: 'device-name' },
  });
  const pairButton = createButton({ className: 'button button-primary button-wide', text: 'Pair', onClick: pair });
  const errorBox = createElement('div', { className: 'message message-error', attributes: { hidden: '', role: 'alert' } });
  const form = createElement('div', { className: 'pairing-form' }, [
    createElement('label', { className: 'field-label', text: 'Name for this phone', attributes: { for: 'device-name' } }),
    nameInput,
    pairButton,
  ]);

  const element = createElement('section', { className: 'screen', attributes: { 'aria-label': 'Pair this phone' } }, [
    createInstallButton(),
    title,
    hostText,
    replaceWarning,
    form,
    errorBox,
    createElement('p', {
      className: 'muted',
      text: 'Chrome will ask to let this app find and connect to devices on your local network. Choose Allow: that is how the phone reaches your computer.',
    }),
  ]);

  // { host, token } from the link, or null when the link was invalid.
  let pairingLink = null;

  function showError(parts) {
    errorBox.hidden = false;
    errorBox.replaceChildren(...parts);
  }

  async function pair() {
    const deviceName = nameInput.value.trim();
    if (deviceName === '') {
      showError([createElement('p', { text: 'Type a name for this phone (for example "Pixel 9").' })]);
      nameInput.focus();
      return;
    }

    errorBox.hidden = true;
    pairButton.disabled = true;
    pairButton.textContent = 'Pairing…';
    const succeeded = await sync.pair(pairingLink.host, pairingLink.token, deviceName);
    pairButton.disabled = false;
    pairButton.textContent = 'Pair';

    if (succeeded) {
      showToast(`Paired with the computer at ${pairingLink.host}.`);
      afterPaired();
      return;
    }
    renderPairingError(sync.lastError);
  }

  function renderPairingError(error) {
    const parts = [createElement('p', { text: error.message })];
    if (error.kind === 'refused') {
      parts.push(createElement('p', { text: 'Pairing codes work once and only for 5 minutes. Show a new QR code on the computer and scan it again.' }));
    }
    if (error.kind === 'permission-denied') {
      parts.push(createButton({ className: 'button', text: 'How to allow it', onClick: () => navigate('permission-help') }));
    }
    if (error.kind === 'unreachable' || error.kind === 'timeout') {
      parts.push(createSteps([
        'Is this phone on the same Wi-Fi as the computer?',
        'Is nicplayer open on the computer?',
        'On the computer, Phone sync should say the port is open on private networks (Add firewall rule).',
        'Did Chrome ask about the local network? If you chose Block, see "How to allow it" below.',
      ]));
      parts.push(createButton({ className: 'button', text: 'How to allow it', onClick: () => navigate('permission-help') }));
    }
    showError(parts);
  }

  /** @param {{ ok: true, host, token } | { ok: false, error }} linkResult */
  function setLink(linkResult) {
    errorBox.hidden = true;
    if (!linkResult.ok) {
      pairingLink = null;
      hostText.textContent = '';
      form.hidden = true;
      replaceWarning.hidden = true;
      showError([
        createElement('p', { text: linkResult.error }),
        createButton({ className: 'button', text: 'How to pair', onClick: () => navigate('welcome') }),
      ]);
      return;
    }

    pairingLink = { host: linkResult.host, token: linkResult.token };
    form.hidden = false;
    hostText.textContent = `Computer at ${linkResult.host}`;

    const currentPairing = store.pairing;
    const isDifferentComputer = currentPairing !== null && currentPairing.host !== linkResult.host;
    replaceWarning.hidden = !isDifferentComputer;
    if (isDifferentComputer) {
      replaceWarning.textContent = `This phone is paired with ${currentPairing.host}. Pairing with this computer removes the songs from the old one.`;
    }

    let suggestedName = DEFAULT_DEVICE_NAME;
    if (currentPairing !== null) {
      suggestedName = currentPairing.deviceName;
    }
    nameInput.value = suggestedName;
  }

  return { element, onShow: () => {}, setLink };
}

// ---------------------------------------------------------------------------
// Permission help
// ---------------------------------------------------------------------------

export function createPermissionHelpView({ navigate }) {
  const element = createElement('section', { className: 'screen', attributes: { 'aria-label': 'Allow local network access' } }, [
    createElement('h1', { text: 'Allow local network access' }),
    createElement('p', { text: 'Chrome is blocking this app from talking to devices on your Wi-Fi, so it cannot reach your computer. Allow it again:' }),
    createElement('h2', { className: 'section-heading', text: 'In the installed app' }),
    createSteps([
      'Open Chrome (the browser itself).',
      'Tap ⋮ (top right), then Settings.',
      'Tap Site settings, then Local network access.',
      'Find kosinix.github.io and change it to Allow.',
    ]),
    createElement('h2', { className: 'section-heading', text: 'In a Chrome tab' }),
    createSteps([
      'Tap the icon left of the address (it looks like two sliders).',
      'Tap Permissions (or Site settings).',
      'Turn on Local network access.',
    ]),
    createElement('p', { className: 'muted', text: 'Menu names can differ slightly between Chrome versions.' }),
    createButton({ className: 'button button-primary', text: 'Try again', onClick: () => navigate('sync') }),
  ]);
  return { element, onShow: () => {} };
}
