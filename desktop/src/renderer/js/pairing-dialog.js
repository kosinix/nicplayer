// The "Pair a phone" dialog: a QR code the phone scans with its camera.
// The code works once and for 5 minutes; a countdown shows the time left, and
// "New code" makes another. When the phone pairs, the dialog says so and closes.

import { createButton, createElement } from './dom.js';

const CLOSE_AFTER_PAIRING_MS = 2000;

function formatCountdown(millisecondsLeft) {
  const secondsLeft = Math.max(0, Math.ceil(millisecondsLeft / 1000));
  const minutes = Math.floor(secondsLeft / 60);
  const seconds = String(secondsLeft % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

/**
 * Opens the dialog. Resolves when it closes.
 * @param {object} context  { api, phoneStatus }
 */
export function showPairingDialog({ api, phoneStatus }) {
  return new Promise((resolve) => {
    const dialog = createElement('dialog', { className: 'app-dialog pairing-dialog' });

    const qrImage = createElement('img', {
      className: 'pairing-qr',
      attributes: { alt: 'QR code for pairing a phone', width: 240, height: 240 },
    });
    const qrFrame = createElement('div', { className: 'pairing-qr-frame' }, [qrImage]);
    const countdownText = createElement('p', { className: 'pairing-countdown' });
    const addressText = createElement('p', { className: 'muted' });
    const linkText = createElement('code', { className: 'pairing-link' });
    const message = createElement('div', { className: 'message' });

    const newCodeButton = createButton({ text: 'New code', onClick: loadNewCode });
    const closeButton = createButton({ className: 'button button-primary', text: 'Close', onClick: () => dialog.close() });

    dialog.append(
      createElement('div', { className: 'dialog-form' }, [
        createElement('h2', { text: 'Pair a phone' }),
        createElement('p', {
          text: 'On your Android phone, connect to the same Wi-Fi as this computer, then scan this code with the camera ' +
            'and open the link in Chrome.',
        }),
        qrFrame,
        countdownText,
        addressText,
        createElement('details', { className: 'pairing-details' }, [
          createElement('summary', { text: 'Show the link' }),
          linkText,
        ]),
        message,
        createElement('div', { className: 'dialog-buttons' }, [newCodeButton, closeButton]),
      ]),
    );

    let expiresAtMilliseconds = 0;
    let countdownTimer = null;
    let closeTimer = null;

    function showMessage(text, isError) {
      message.textContent = text;
      message.classList.toggle('error', isError);
    }

    function updateCountdown() {
      const millisecondsLeft = expiresAtMilliseconds - Date.now();
      if (millisecondsLeft <= 0) {
        countdownText.textContent = 'This code has expired. Click "New code" to make another.';
        qrFrame.classList.add('expired');
        clearInterval(countdownTimer);
        countdownTimer = null;
        return;
      }
      countdownText.textContent = `This code works once, for ${formatCountdown(millisecondsLeft)} more.`;
    }

    async function loadNewCode() {
      newCodeButton.disabled = true;
      showMessage('', false);
      try {
        const result = await api.phone.createPairingCode();
        if (!result.ok) {
          qrFrame.hidden = true;
          countdownText.textContent = '';
          addressText.textContent = '';
          showMessage(result.error, true);
          return;
        }
        qrFrame.hidden = false;
        qrFrame.classList.remove('expired');
        qrImage.src = result.qrCodeDataUrl;
        linkText.textContent = result.pairingUrl;
        addressText.textContent = `The phone will connect to this computer at ${result.hostAndPort}.`;
        expiresAtMilliseconds = Date.parse(result.expiresAt);
        updateCountdown();
        if (countdownTimer === null) {
          countdownTimer = setInterval(updateCountdown, 1000);
        }
      } finally {
        newCodeButton.disabled = false;
      }
    }

    function handlePhoneActivity(event) {
      const change = event.detail;
      if (change.type !== 'device-paired') {
        return;
      }
      qrFrame.hidden = true;
      countdownText.textContent = '';
      showMessage(`Paired with ${change.deviceName}.`, false);
      closeTimer = setTimeout(() => dialog.close(), CLOSE_AFTER_PAIRING_MS);
    }

    phoneStatus.addEventListener('phone-activity', handlePhoneActivity);

    dialog.addEventListener('close', () => {
      clearInterval(countdownTimer);
      clearTimeout(closeTimer);
      phoneStatus.removeEventListener('phone-activity', handlePhoneActivity);
      dialog.remove();
      resolve();
    });

    document.body.append(dialog);
    dialog.showModal();
    loadNewCode();
  });
}
