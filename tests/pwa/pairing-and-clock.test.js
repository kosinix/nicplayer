import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  addressWithoutPairingQuery,
  isPrivateIpv4Address,
  parseDesktopHost,
  readPairingLink,
} from '../../pwa/js/pairing-link.js';
import { correctedNowIso, measureClockOffset } from '../../pwa/js/clock-offset.js';
import { sha256Hex } from '../../pwa/js/sha256.js';
import { formatDuration, formatBytes } from '../../pwa/js/format.js';

test('isPrivateIpv4Address accepts home-network ranges only', () => {
  assert.equal(isPrivateIpv4Address('192.168.68.104'), true);
  assert.equal(isPrivateIpv4Address('10.0.0.5'), true);
  assert.equal(isPrivateIpv4Address('172.16.0.1'), true);
  assert.equal(isPrivateIpv4Address('172.31.255.255'), true);
  assert.equal(isPrivateIpv4Address('172.32.0.1'), false);
  assert.equal(isPrivateIpv4Address('8.8.8.8'), false);
  assert.equal(isPrivateIpv4Address('192.168.1.256'), false);
  assert.equal(isPrivateIpv4Address('192.168.1'), false);
  assert.equal(isPrivateIpv4Address('192.168.1.x'), false);
});

test('parseDesktopHost accepts a private address with a port, and .local names', () => {
  assert.deepEqual(parseDesktopHost('192.168.68.104:8787'), { ok: true, host: '192.168.68.104:8787' });
  assert.deepEqual(parseDesktopHost('My-Laptop.local:8787'), { ok: true, host: 'my-laptop.local:8787' });
});

test('parseDesktopHost gives a specific error for each problem', () => {
  assert.match(parseDesktopHost('').error, /no computer address/);
  assert.match(parseDesktopHost('192.168.1.2').error, /no port/);
  assert.match(parseDesktopHost('192.168.1.2:abc').error, /not a number/);
  assert.match(parseDesktopHost('192.168.1.2:0').error, /out of range/);
  assert.match(parseDesktopHost('example.com:8787').error, /not an address on a home network/);
  assert.match(parseDesktopHost('8.8.8.8:8787').error, /not an address on a home network/);
});

test('readPairingLink reads the link the desktop QR code contains', () => {
  const result = readPairingLink('?host=192.168.68.104%3A8787&t=abc_DEF-123');
  assert.deepEqual(result, { found: true, ok: true, host: '192.168.68.104:8787', token: 'abc_DEF-123' });
});

test('readPairingLink: no link, missing token, bad host', () => {
  assert.deepEqual(readPairingLink(''), { found: false });
  assert.deepEqual(readPairingLink('?utm=1'), { found: false });
  assert.match(readPairingLink('?host=192.168.1.2%3A8787').error, /no pairing code/);
  assert.match(readPairingLink('?host=192.168.1.2%3A8787&t=').error, /empty pairing code/);
  assert.match(readPairingLink('?host=evil.example%3A80&t=x').error, /home network/);
});

test('addressWithoutPairingQuery removes only the pairing parameters', () => {
  const cleaned = addressWithoutPairingQuery('https://kosinix.github.io/nicplayer/?host=1.2.3.4%3A1&t=secret&keep=1');
  assert.equal(cleaned, 'https://kosinix.github.io/nicplayer/?keep=1');
  const cleanedFully = addressWithoutPairingQuery('https://kosinix.github.io/nicplayer/?host=x&t=y');
  assert.equal(cleanedFully, 'https://kosinix.github.io/nicplayer/');
});

test('measureClockOffset uses the middle of the request window', () => {
  // Phone sent at 1000, got the answer at 1200; server read its clock at 5100 (phone time 1100).
  const serverTime = new Date(5100).toISOString();
  assert.equal(measureClockOffset(serverTime, 1000, 1200), 4000);
  assert.equal(measureClockOffset('not a date', 1000, 1200), null);
});

test('correctedNowIso adds the offset (and treats a missing offset as zero)', () => {
  assert.equal(correctedNowIso(4000, 1000), new Date(5000).toISOString());
  assert.equal(correctedNowIso(null, 1000), new Date(1000).toISOString());
});

test('sha256Hex matches the known digest of "abc"', async () => {
  const bytes = new TextEncoder().encode('abc');
  assert.equal(await sha256Hex(bytes), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('format helpers', () => {
  assert.equal(formatDuration(222), '3:42');
  assert.equal(formatDuration(null), '');
  assert.equal(formatBytes(1536), '1.5 KB');
});
