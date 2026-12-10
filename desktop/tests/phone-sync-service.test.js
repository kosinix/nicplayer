// The phone sync service with a fake LAN server and fake network adapters:
// pairing codes, LAN settings, unpairing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/main/database/open-database.js';
import { createDevicesRepository, createSettingsRepository } from '../src/main/database/repositories.js';
import { createPairingTokenStore } from '../src/main/lan/device-auth.js';
import { createPhoneSyncService } from '../src/main/lan/phone-sync-service.js';

function createFakeLanServer({ failOnPort = null } = {}) {
  let state = { status: 'stopped', port: null, error: null };
  const startedPorts = [];
  return {
    startedPorts,
    async start(port) {
      startedPorts.push(port);
      if (port === failOnPort) {
        state = { status: 'error', port, error: `Port ${port} is already used by another program.` };
        return { ok: false, error: state.error };
      }
      state = { status: 'running', port, error: null };
      return { ok: true };
    },
    async stop() {
      state = { status: 'stopped', port: null, error: null };
    },
    getState() {
      return { ...state };
    },
  };
}

function createTestService({ interfaces, lanServer = createFakeLanServer() } = {}) {
  const database = openDatabase(':memory:');
  const settingsRepository = createSettingsRepository(database);
  const devicesRepository = createDevicesRepository(database);
  const pairingTokens = createPairingTokenStore();
  const networkInterfaces = interfaces ?? {
    'Wi-Fi': [{ address: '192.168.68.104', family: 'IPv4', internal: false }],
  };
  const service = createPhoneSyncService({
    settingsRepository,
    devicesRepository,
    lanServer,
    pairingTokens,
    getNetworkInterfaces: () => networkInterfaces,
    firewall: {
      check: async () => ({ ok: true, state: 'ok', message: '' }),
      addRule: async () => ({ ok: true }),
      buildCommand: (port) => `command for ${port}`,
    },
  });
  return { service, lanServer, settingsRepository, devicesRepository, pairingTokens };
}

test('defaults: port 8787, the GitHub Pages address, origin for CORS', async () => {
  const { service, lanServer } = createTestService();
  await service.startServer();
  assert.deepEqual(lanServer.startedPorts, [8787]);

  const { status } = service.getStatus();
  assert.equal(status.port, 8787);
  assert.equal(status.pwaUrl, 'https://kosinix.github.io/nicplayer/');
  assert.equal(status.lanAddress, '192.168.68.104');
  assert.equal(status.firewallCommand, 'command for 8787');
  assert.equal(service.getAllowedOrigin(), 'https://kosinix.github.io');
});

test('a pairing code holds the LAN address, port and a token that the server accepts', async () => {
  const { service, pairingTokens } = createTestService();
  await service.startServer();

  const result = service.createPairingCode();
  assert.equal(result.ok, true);
  assert.equal(result.hostAndPort, '192.168.68.104:8787');
  assert.match(result.qrCodeDataUrl, /^data:image\/svg\+xml;base64,/);

  const token = new URL(result.pairingUrl).searchParams.get('t');
  assert.equal(pairingTokens.consume(token).ok, true);
});

test('no pairing code while the server is off or there is no home-network address', async () => {
  const offService = createTestService().service;
  assert.match(offService.createPairingCode().error, /phone server is off/);

  const noNetwork = createTestService({ interfaces: {} }).service;
  await noNetwork.startServer();
  assert.match(noNetwork.createPairingCode().error, /No home-network connection/);
});

test('changing the port restarts the server; a bad value saves nothing', async () => {
  const { service, lanServer, settingsRepository } = createTestService();
  await service.startServer();

  const badPort = await service.setLanSettings({ port: 80, pwaUrl: 'https://example.github.io/app/' });
  assert.equal(badPort.ok, false);
  assert.equal(settingsRepository.get('pwa_url', null), null);

  const result = await service.setLanSettings({ port: 9000, addressOverride: '10.0.0.2' });
  assert.equal(result.ok, true);
  assert.deepEqual(lanServer.startedPorts, [8787, 9000]);
  assert.equal(result.status.port, 9000);
  assert.equal(result.status.lanAddress, '10.0.0.2');
});

test('a port that cannot be used is reported, with the status', async () => {
  const { service } = createTestService({ lanServer: createFakeLanServer({ failOnPort: 9001 }) });
  await service.startServer();
  const result = await service.setLanSettings({ port: 9001 });
  assert.equal(result.ok, false);
  assert.match(result.error, /already used/);
  assert.equal(result.status.server.status, 'error');
});

test('unpairing removes the device; unknown devices get a clear message', () => {
  const { service, devicesRepository } = createTestService();
  devicesRepository.insert({ id: 'device-1', name: 'Pixel', keyHash: 'hash' });
  assert.equal(service.getStatus().status.devices.length, 1);
  assert.equal(service.getStatus().status.devices[0].keyHash, undefined);

  assert.deepEqual(service.unpairDevice('device-1'), { ok: true });
  assert.equal(service.getStatus().status.devices.length, 0);
  assert.match(service.unpairDevice('device-1').error, /not paired/);
  assert.match(service.unpairDevice('').error, /No phone/);
});
