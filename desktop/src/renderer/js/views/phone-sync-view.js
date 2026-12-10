// Phone sync: the LAN server the phone syncs from, pairing, paired phones, the
// Windows Firewall rule, and the connection settings (port, address, app address).

import { confirmAction } from '../dialogs.js';
import { createButton, createElement } from '../dom.js';
import { formatDate, formatTimeAgo } from '../format.js';
import { showPairingDialog } from '../pairing-dialog.js';

export function createPhoneSyncView(context) {
  const { api, toast, phoneStatus } = context;

  // --- Server -----------------------------------------------------------------

  const serverDot = createElement('span', { className: 'status-dot', attributes: { 'aria-hidden': 'true' } });
  const serverText = createElement('span', { text: '…' });
  const serverDetail = createElement('p', { className: 'settings-help' });
  const retryButton = createButton({ text: 'Try again', onClick: retryServer });
  retryButton.hidden = true;
  const pairButton = createButton({
    className: 'button button-primary',
    text: 'Pair a phone…',
    onClick: () => showPairingDialog({ api, phoneStatus }),
  });

  const serverPanel = createElement('section', { className: 'panel', attributes: { 'aria-label': 'Phone server' } }, [
    createElement('h2', { text: 'Phone server' }),
    createElement('div', { className: 'settings-row' }, [
      createElement('span', { className: 'phone-server-state' }, [serverDot, serverText]),
      retryButton,
      createElement('span', { className: 'status-bar-end' }, [pairButton]),
    ]),
    serverDetail,
    createElement('p', {
      className: 'settings-help',
      text: 'Your phone copies songs from this computer while both are on the same Wi-Fi, then plays them offline. ' +
        'Tip: give this computer a fixed address in your router (a "DHCP reservation"), so the phone always finds it.',
    }),
  ]);

  // --- Paired phones ------------------------------------------------------------

  const deviceList = createElement('div', { className: 'device-list' });
  const devicesPanel = createElement('section', { className: 'panel', attributes: { 'aria-label': 'Paired phones' } }, [
    createElement('h2', { text: 'Paired phones' }),
    deviceList,
  ]);

  // --- Firewall ------------------------------------------------------------------

  const firewallText = createElement('span', { text: 'Not checked yet.' });
  const firewallDetail = createElement('p', { className: 'settings-help' });
  const checkFirewallButton = createButton({ text: 'Check again', onClick: checkFirewall });
  const addRuleButton = createButton({ className: 'button button-primary', text: 'Add firewall rule', onClick: addFirewallRule });
  addRuleButton.hidden = true;
  const firewallCommand = createElement('pre', { className: 'settings-output' });

  const firewallPanel = createElement('section', { className: 'panel', attributes: { 'aria-label': 'Windows Firewall' } }, [
    createElement('h2', { text: 'Windows Firewall' }),
    createElement('div', { className: 'settings-row' }, [firewallText, checkFirewallButton, addRuleButton]),
    firewallDetail,
    createElement('details', {}, [
      createElement('summary', {
        className: 'settings-help',
        text: 'Prefer to do it yourself? Run this in PowerShell as administrator:',
      }),
      firewallCommand,
    ]),
    createElement('p', {
      className: 'settings-help',
      text: 'The rule lets phones on private networks (your home Wi-Fi) reach this app. Public networks stay closed. ' +
        'Adding it shows a Windows permission prompt once.',
    }),
  ]);

  // --- Connection settings ----------------------------------------------------------

  const portInput = createElement('input', {
    className: 'text-input settings-number',
    attributes: { type: 'number', min: 1024, max: 65535, step: 1, id: 'lan-port-input' },
  });
  const addressInput = createElement('input', {
    className: 'text-input',
    attributes: { type: 'text', spellcheck: 'false', id: 'lan-address-input' },
  });
  const addressHelp = createElement('p', { className: 'settings-help' });
  const pwaUrlInput = createElement('input', {
    className: 'text-input settings-wide',
    attributes: { type: 'url', spellcheck: 'false', id: 'pwa-url-input' },
  });
  const saveButton = createButton({ className: 'button', text: 'Save', onClick: saveSettings });
  const settingsMessage = createElement('div', { className: 'message' });

  const settingsPanel = createElement('section', { className: 'panel', attributes: { 'aria-label': 'Connection settings' } }, [
    createElement('h2', { text: 'Connection settings' }),
    createElement('div', { className: 'settings-row' }, [
      createElement('label', { className: 'settings-label', text: 'Port', attributes: { for: 'lan-port-input' } }),
      portInput,
    ]),
    createElement('div', { className: 'settings-row' }, [
      createElement('label', { className: 'settings-label', text: 'This computer’s address', attributes: { for: 'lan-address-input' } }),
      addressInput,
    ]),
    addressHelp,
    createElement('div', { className: 'settings-row' }, [
      createElement('label', { className: 'settings-label', text: 'Phone app address', attributes: { for: 'pwa-url-input' } }),
      pwaUrlInput,
    ]),
    createElement('p', {
      className: 'settings-help',
      text: 'Where the phone app is published (GitHub Pages). Only this site may talk to the phone server.',
    }),
    createElement('div', { className: 'settings-row' }, [saveButton]),
    settingsMessage,
  ]);

  const element = createElement('div', { className: 'view' }, [
    createElement('div', { className: 'view-header' }, [createElement('h1', { text: 'Phone sync' })]),
    serverPanel,
    devicesPanel,
    firewallPanel,
    settingsPanel,
  ]);

  // ------------------------------------------------------------------------------

  function showMessage(messageElement, text, isError) {
    messageElement.textContent = text;
    messageElement.classList.toggle('error', isError);
  }

  function showServer(status) {
    const server = status.server;
    retryButton.hidden = server.status === 'running';
    serverDot.classList.toggle('connected', server.status === 'running');
    serverDot.classList.toggle('failed', server.status === 'error');

    if (server.status === 'running') {
      if (status.lanAddress === null) {
        serverText.textContent = `Running on port ${server.port}`;
        serverDetail.textContent = 'No Wi-Fi or Ethernet connection was found, so a phone cannot reach it yet.';
      } else {
        serverText.textContent = `Running at ${status.lanAddress}:${server.port}`;
        serverDetail.textContent = '';
      }
      pairButton.disabled = false;
      return;
    }

    pairButton.disabled = true;
    if (server.status === 'error') {
      serverText.textContent = 'Could not start';
      serverDetail.textContent = server.error;
    } else {
      serverText.textContent = 'Off';
      serverDetail.textContent = '';
    }
  }

  async function unpair(device) {
    const confirmed = await confirmAction({
      title: 'Unpair this phone?',
      message: `“${device.name}” will no longer be able to sync. Songs already on it stay there. ` +
        'To sync again, pair it with a new QR code.',
      confirmLabel: 'Unpair',
      danger: true,
    });
    if (!confirmed) {
      return;
    }
    const result = await api.phone.unpairDevice(device.id);
    if (!result.ok) {
      toast.error(result.error);
    } else {
      toast.info(`${device.name} was unpaired.`);
    }
    phoneStatus.reload();
  }

  function showDevices(devices) {
    if (devices.length === 0) {
      deviceList.replaceChildren(
        createElement('p', { className: 'settings-help', text: 'No phone is paired yet. Click "Pair a phone…" to start.' }),
      );
      return;
    }
    const rows = devices.map((device) =>
      createElement('div', { className: 'device-row' }, [
        createElement('div', { className: 'device-text' }, [
          createElement('span', { className: 'device-name', text: device.name }),
          createElement('span', {
            className: 'muted',
            text: `Paired ${formatDate(device.pairedAt)} · last seen ${formatTimeAgo(device.lastSeenAt)}`,
          }),
        ]),
        createButton({ text: 'Unpair', onClick: () => unpair(device) }),
      ]),
    );
    deviceList.replaceChildren(...rows);
  }

  function showSettingsFields(status) {
    // Do not overwrite what the user is typing.
    const isEditing = settingsPanel.contains(document.activeElement);
    if (isEditing) {
      return;
    }
    portInput.value = String(status.port);
    addressInput.value = status.addressOverride;

    const realCandidates = status.lanAddressCandidates.filter((candidate) => !candidate.isVirtual);
    let automaticText = 'none found';
    if (realCandidates.length > 0) {
      automaticText = `${realCandidates[0].address} (${realCandidates[0].adapterName})`;
    }
    addressInput.placeholder = `Automatic: ${automaticText}`;
    const allAddresses = status.lanAddressCandidates
      .map((candidate) => `${candidate.address} (${candidate.adapterName})`)
      .join(', ');
    addressHelp.textContent = 'Leave empty to choose automatically. ' +
      `Addresses on this computer: ${allAddresses || 'none'}.`;

    pwaUrlInput.value = status.pwaUrl;
  }

  function render() {
    const status = phoneStatus.status;
    if (status === null) {
      serverText.textContent = phoneStatus.loadError ?? 'Loading…';
      return;
    }
    showServer(status);
    showDevices(status.devices);
    showSettingsFields(status);
    firewallCommand.textContent = status.firewallCommand;
  }

  async function retryServer() {
    retryButton.disabled = true;
    try {
      const result = await api.phone.retryServer();
      if (!result.ok) {
        toast.error(result.error);
      }
      await phoneStatus.reload();
    } finally {
      retryButton.disabled = false;
    }
  }

  function showFirewallResult(result) {
    if (!result.ok) {
      firewallText.textContent = 'Could not check';
      firewallDetail.textContent = result.error;
      addRuleButton.hidden = false;
      return;
    }
    firewallDetail.textContent = '';
    if (result.state === 'ok') {
      firewallText.textContent = `✓ ${result.message}`;
      addRuleButton.hidden = true;
      return;
    }
    firewallText.textContent = result.message;
    // Every other state, "blocked" included, is fixed by "Add firewall rule":
    // it adds our rule and turns off block rules on the app.
    addRuleButton.hidden = false;
  }

  async function checkFirewall() {
    checkFirewallButton.disabled = true;
    firewallText.textContent = 'Checking…';
    try {
      const result = await api.phone.checkFirewall();
      showFirewallResult(result);
    } finally {
      checkFirewallButton.disabled = false;
    }
  }

  async function addFirewallRule() {
    addRuleButton.disabled = true;
    firewallText.textContent = 'Waiting for the Windows permission prompt…';
    try {
      const result = await api.phone.addFirewallRule();
      if (!result.ok && result.cancelled === true) {
        firewallText.textContent = result.error;
        return;
      }
      showFirewallResult(result);
      if (result.ok && result.state === 'ok') {
        toast.info('Firewall rule added.');
      }
    } finally {
      addRuleButton.disabled = false;
    }
  }

  async function saveSettings() {
    saveButton.disabled = true;
    try {
      const result = await api.phone.setLanSettings({
        port: Number(portInput.value),
        addressOverride: addressInput.value,
        pwaUrl: pwaUrlInput.value,
      });
      if (!result.ok) {
        // Keep what the user typed so it can be corrected. A port that failed to
        // start was still saved, and the result says so in result.status.
        showMessage(settingsMessage, result.error, true);
        if (result.status !== undefined) {
          phoneStatus.applyResult(result);
        }
        return;
      }
      // Move focus out of the panel so the fields show the saved (normalised) values.
      saveButton.blur();
      phoneStatus.applyResult(result);
      showMessage(settingsMessage, 'Saved.', false);
      // A new port needs a new firewall rule.
      checkFirewall();
    } finally {
      saveButton.disabled = false;
    }
  }

  phoneStatus.addEventListener('change', render);

  return {
    element,
    title: 'Phone sync',
    onShow() {
      showMessage(settingsMessage, '', false);
      phoneStatus.reload();
      checkFirewall();
    },
  };
}
