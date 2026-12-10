// Everything the Phone sync screen and the status bar need: the LAN server's
// state, the LAN address, the pairing QR code, paired devices, the LAN settings
// and the firewall rule. Every function returns { ok: true, ... } or { ok: false, error }.
//
// Settings (key/value table):
//   lan_port              default 8787
//   lan_address_override  '' = choose automatically
//   pwa_url               the phone app's address on GitHub Pages

import { originFromPwaUrl } from './cors.js';
import { PAIRING_TOKEN_LIFETIME_MS } from './device-auth.js';
import { DEFAULT_LAN_PORT } from './lan-server.js';
import { chooseLanAddress, isPrivateIpv4Address } from './network-address.js';
import { buildPairingUrl, buildQrCodeDataUrl } from './pairing-qr.js';

export const DEFAULT_PWA_URL = 'https://kosinix.github.io/nicplayer/';
// Below 1024 are "well-known" ports reserved for system services.
const LOWEST_ALLOWED_PORT = 1024;
const HIGHEST_ALLOWED_PORT = 65535;

/** Checks a port number. Returns { ok: true, port } or { ok: false, error }. */
export function checkPort(value) {
  const port = Number(value);
  if (!Number.isInteger(port)) {
    return { ok: false, error: 'The port must be a whole number, for example 8787.' };
  }
  if (port < LOWEST_ALLOWED_PORT) {
    return { ok: false, error: `The port must be ${LOWEST_ALLOWED_PORT} or higher.` };
  }
  if (port > HIGHEST_ALLOWED_PORT) {
    return { ok: false, error: `The port must be ${HIGHEST_ALLOWED_PORT} or lower.` };
  }
  return { ok: true, port };
}

/** '' (automatic) or a private IPv4 address. Returns { ok: true, address } or { ok: false, error }. */
export function checkAddressOverride(value) {
  if (typeof value !== 'string') {
    return { ok: false, error: 'The address must be text.' };
  }
  const address = value.trim();
  if (address === '') {
    return { ok: true, address: '' };
  }
  if (!isPrivateIpv4Address(address)) {
    return {
      ok: false,
      error: 'Enter a home-network IPv4 address (192.168.x.x, 10.x.x.x or 172.16-31.x.x), or leave it empty.',
    };
  }
  return { ok: true, address };
}

/** A https:// address, always ending in "/". Returns { ok: true, pwaUrl } or { ok: false, error }. */
export function checkPwaUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    return { ok: false, error: 'Enter the phone app address, for example https://kosinix.github.io/nicplayer/.' };
  }
  const originCheck = originFromPwaUrl(value.trim());
  if (!originCheck.ok) {
    return originCheck;
  }
  const url = new URL(value.trim());
  // The query string and #fragment are ours to add (pairing), not part of the setting.
  url.search = '';
  url.hash = '';
  if (!url.pathname.endsWith('/')) {
    url.pathname = `${url.pathname}/`;
  }
  return { ok: true, pwaUrl: url.toString() };
}

/**
 * @param {object} dependencies
 * @param {object} dependencies.settingsRepository
 * @param {object} dependencies.devicesRepository
 * @param {object} dependencies.lanServer          from createLanServer()
 * @param {object} dependencies.pairingTokens      from createPairingTokenStore()
 * @param {() => object} dependencies.getNetworkInterfaces  os.networkInterfaces
 * @param {object} dependencies.firewall           { check(port), addRule(port), buildCommand(port) }
 */
export function createPhoneSyncService({
  settingsRepository,
  devicesRepository,
  lanServer,
  pairingTokens,
  getNetworkInterfaces,
  firewall,
}) {
  // --- Settings ------------------------------------------------------------

  function getPort() {
    const portCheck = checkPort(settingsRepository.get('lan_port', DEFAULT_LAN_PORT));
    if (portCheck.ok) {
      return portCheck.port;
    }
    return DEFAULT_LAN_PORT;
  }

  function getAddressOverride() {
    return settingsRepository.get('lan_address_override', '');
  }

  function getPwaUrl() {
    return settingsRepository.get('pwa_url', DEFAULT_PWA_URL);
  }

  /** The origin CORS allows, or null if the setting is not a valid https address. */
  function getAllowedOrigin() {
    const originCheck = originFromPwaUrl(getPwaUrl());
    if (!originCheck.ok) {
      return null;
    }
    return originCheck.origin;
  }

  // --- Server ----------------------------------------------------------------

  async function startServer() {
    return lanServer.start(getPort());
  }

  async function restartServer() {
    await lanServer.stop();
    return lanServer.start(getPort());
  }

  // --- Status ----------------------------------------------------------------

  function listDevices() {
    // keyHash stays in the main process.
    return devicesRepository.listAll().map((device) => ({
      id: device.id,
      name: device.name,
      pairedAt: device.pairedAt,
      lastSeenAt: device.lastSeenAt,
    }));
  }

  function getStatus() {
    const lan = chooseLanAddress(getNetworkInterfaces(), getAddressOverride());
    return {
      ok: true,
      status: {
        server: lanServer.getState(),
        port: getPort(),
        lanAddress: lan.address,
        lanAddressSource: lan.source,
        lanAddressCandidates: lan.candidates,
        addressOverride: getAddressOverride(),
        pwaUrl: getPwaUrl(),
        devices: listDevices(),
        firewallCommand: firewall.buildCommand(getPort()),
      },
    };
  }

  // --- Pairing ---------------------------------------------------------------

  function createPairingCode() {
    const serverState = lanServer.getState();
    if (serverState.status !== 'running') {
      let reason = 'it is not running';
      if (serverState.error !== null) {
        reason = serverState.error;
      }
      return { ok: false, error: `The phone server is off, so a phone cannot pair: ${reason}` };
    }

    const lan = chooseLanAddress(getNetworkInterfaces(), getAddressOverride());
    if (lan.address === null) {
      return {
        ok: false,
        error: 'No home-network connection was found. Connect this computer to Wi-Fi or Ethernet, ' +
          'or enter its address in Phone sync settings.',
      };
    }

    const pwaUrlCheck = checkPwaUrl(getPwaUrl());
    if (!pwaUrlCheck.ok) {
      return { ok: false, error: `The phone app address in settings is not valid: ${pwaUrlCheck.error}` };
    }

    const { token, expiresAt } = pairingTokens.issue();
    const hostAndPort = `${lan.address}:${serverState.port}`;
    const pairingUrl = buildPairingUrl(pwaUrlCheck.pwaUrl, hostAndPort, token);
    return {
      ok: true,
      pairingUrl,
      qrCodeDataUrl: buildQrCodeDataUrl(pairingUrl),
      hostAndPort,
      expiresAt: new Date(expiresAt).toISOString(),
      lifetimeMinutes: PAIRING_TOKEN_LIFETIME_MS / 60_000,
    };
  }

  function unpairDevice(deviceId) {
    if (typeof deviceId !== 'string' || deviceId === '') {
      return { ok: false, error: 'No phone was specified.' };
    }
    const wasDeleted = devicesRepository.deleteById(deviceId);
    if (!wasDeleted) {
      return { ok: false, error: 'That phone is not paired (it may already have been removed).' };
    }
    return { ok: true };
  }

  // --- Changing settings -------------------------------------------------------

  /**
   * changes: { port?, addressOverride?, pwaUrl? }. Everything is checked before
   * anything is saved. A new port restarts the server.
   */
  async function setLanSettings(changes) {
    if (typeof changes !== 'object' || changes === null) {
      return { ok: false, error: 'No settings were given.' };
    }

    let newPort = null;
    if (changes.port !== undefined) {
      const portCheck = checkPort(changes.port);
      if (!portCheck.ok) {
        return portCheck;
      }
      newPort = portCheck.port;
    }

    let newAddressOverride = null;
    if (changes.addressOverride !== undefined) {
      const addressCheck = checkAddressOverride(changes.addressOverride);
      if (!addressCheck.ok) {
        return addressCheck;
      }
      newAddressOverride = addressCheck.address;
    }

    let newPwaUrl = null;
    if (changes.pwaUrl !== undefined) {
      const pwaUrlCheck = checkPwaUrl(changes.pwaUrl);
      if (!pwaUrlCheck.ok) {
        return pwaUrlCheck;
      }
      newPwaUrl = pwaUrlCheck.pwaUrl;
    }

    if (newAddressOverride !== null) {
      settingsRepository.set('lan_address_override', newAddressOverride);
    }
    if (newPwaUrl !== null) {
      settingsRepository.set('pwa_url', newPwaUrl);
    }

    const portChanged = newPort !== null && newPort !== getPort();
    if (portChanged) {
      settingsRepository.set('lan_port', newPort);
      const restartResult = await restartServer();
      if (!restartResult.ok) {
        return { ok: false, error: restartResult.error, status: getStatus().status };
      }
    }

    return getStatus();
  }

  /** Retries starting the server (e.g. after the other program freed the port). */
  async function retryServer() {
    const result = await restartServer();
    if (!result.ok) {
      return result;
    }
    return getStatus();
  }

  // --- Firewall ----------------------------------------------------------------

  function checkFirewall() {
    return firewall.check(getPort());
  }

  async function addFirewallRule() {
    const addResult = await firewall.addRule(getPort());
    if (!addResult.ok) {
      return addResult;
    }
    // Read it back, so the screen shows what Windows actually has.
    return firewall.check(getPort());
  }

  return {
    getAllowedOrigin,
    startServer,
    getStatus,
    createPairingCode,
    unpairDevice,
    setLanSettings,
    retryServer,
    checkFirewall,
    addFirewallRule,
  };
}
