// The pure parts of Phase 3: LAN address choice, pairing tokens, CORS rules,
// firewall check interpretation, LAN settings checks, the pairing link and QR code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPreflightResponse, checkRequestOrigin, originFromPwaUrl } from '../src/main/lan/cors.js';
import {
  createPairingTokenStore,
  generateDeviceKey,
  hashDeviceKey,
  PAIRING_TOKEN_LIFETIME_MS,
  parseBearerHeader,
} from '../src/main/lan/device-auth.js';
import { buildAddRuleCommand, interpretFirewallCheck } from '../src/main/lan/firewall.js';
import { chooseLanAddress, isPrivateIpv4Address } from '../src/main/lan/network-address.js';
import { buildPairingUrl, buildQrCodeDataUrl } from '../src/main/lan/pairing-qr.js';
import { checkAddressOverride, checkPort, checkPwaUrl } from '../src/main/lan/phone-sync-service.js';

// ---------------------------------------------------------------------------
// LAN address
// ---------------------------------------------------------------------------

function ipv4(address, internal = false) {
  return { address, family: 'IPv4', internal, netmask: '255.255.255.0' };
}

test('isPrivateIpv4Address accepts the three private ranges only', () => {
  assert.equal(isPrivateIpv4Address('192.168.68.104'), true);
  assert.equal(isPrivateIpv4Address('10.0.0.5'), true);
  assert.equal(isPrivateIpv4Address('172.16.0.1'), true);
  assert.equal(isPrivateIpv4Address('172.31.255.255'), true);
  assert.equal(isPrivateIpv4Address('172.32.0.1'), false);
  assert.equal(isPrivateIpv4Address('8.8.8.8'), false);
  assert.equal(isPrivateIpv4Address('127.0.0.1'), false);
  assert.equal(isPrivateIpv4Address('192.168.1'), false);
  assert.equal(isPrivateIpv4Address('192.168.1.300'), false);
});

test('chooseLanAddress prefers Wi-Fi over the WSL/Hyper-V adapter (this laptop)', () => {
  const interfaces = {
    'vEthernet (WSL (Hyper-V firewall))': [ipv4('172.26.32.1')],
    'Wi-Fi': [{ address: 'fe80::1', family: 'IPv6', internal: false }, ipv4('192.168.68.104')],
    'Loopback Pseudo-Interface 1': [ipv4('127.0.0.1', true)],
  };
  const result = chooseLanAddress(interfaces, '');
  assert.equal(result.address, '192.168.68.104');
  assert.equal(result.source, 'automatic');
  assert.equal(result.candidates.length, 2);
  assert.equal(result.candidates[1].isVirtual, true);
});

test('chooseLanAddress uses the override, and reports none when only virtual adapters exist', () => {
  const interfaces = { 'vEthernet (Default Switch)': [ipv4('172.20.0.1')] };
  assert.equal(chooseLanAddress(interfaces, '').address, null);
  assert.equal(chooseLanAddress(interfaces, '').source, 'none');

  const overridden = chooseLanAddress(interfaces, ' 192.168.1.20 ');
  assert.equal(overridden.address, '192.168.1.20');
  assert.equal(overridden.source, 'override');
});

test('an unknown adapter name ranks after Wi-Fi/Ethernet but is still used', () => {
  const interfaces = { 'Local Area Connection 3': [ipv4('10.0.0.7')], Ethernet: [ipv4('192.168.0.9')] };
  assert.equal(chooseLanAddress(interfaces, '').address, '192.168.0.9');
  delete interfaces.Ethernet;
  assert.equal(chooseLanAddress(interfaces, '').address, '10.0.0.7');
});

// ---------------------------------------------------------------------------
// Pairing tokens and device keys
// ---------------------------------------------------------------------------

test('a pairing token expires after 5 minutes', () => {
  let currentTime = 1_000_000;
  const store = createPairingTokenStore({ now: () => currentTime });
  const { token, expiresAt } = store.issue();
  assert.equal(expiresAt, currentTime + PAIRING_TOKEN_LIFETIME_MS);

  currentTime += PAIRING_TOKEN_LIFETIME_MS;
  const result = store.consume(token);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'expired');
});

test('a pairing token works just before it expires, then only once', () => {
  let currentTime = 1_000_000;
  const store = createPairingTokenStore({ now: () => currentTime });
  const { token } = store.issue();

  currentTime += PAIRING_TOKEN_LIFETIME_MS - 1;
  assert.equal(store.consume(token).ok, true);
  assert.equal(store.consume(token).reason, 'used');
});

test('missing and unknown tokens get their own reasons', () => {
  const store = createPairingTokenStore();
  assert.equal(store.consume(undefined).reason, 'missing');
  assert.equal(store.consume('').reason, 'missing');
  assert.equal(store.consume('nope').reason, 'unknown');
});

test('device keys are random, URL-safe, and hashed with SHA-256', () => {
  const firstKey = generateDeviceKey();
  const secondKey = generateDeviceKey();
  assert.notEqual(firstKey, secondKey);
  assert.match(firstKey, /^[A-Za-z0-9_-]{43}$/);
  assert.match(hashDeviceKey(firstKey), /^[0-9a-f]{64}$/);
  assert.equal(hashDeviceKey(firstKey), hashDeviceKey(firstKey));
});

test('parseBearerHeader reads "Bearer <key>" and explains other shapes', () => {
  assert.deepEqual(parseBearerHeader('Bearer abc'), { ok: true, deviceKey: 'abc' });
  assert.deepEqual(parseBearerHeader('bearer   abc'), { ok: true, deviceKey: 'abc' });
  assert.match(parseBearerHeader(undefined).error, /Missing/);
  assert.match(parseBearerHeader('Basic abc').error, /Bearer/);
  assert.match(parseBearerHeader('Bearer a b').error, /Bearer/);
});

// ---------------------------------------------------------------------------
// CORS
// ---------------------------------------------------------------------------

test('originFromPwaUrl keeps scheme and host only, and needs https', () => {
  assert.deepEqual(originFromPwaUrl('https://kosinix.github.io/nicplayer/'), {
    ok: true,
    origin: 'https://kosinix.github.io',
  });
  assert.equal(originFromPwaUrl('http://kosinix.github.io/nicplayer/').ok, false);
  assert.equal(originFromPwaUrl('not a url').ok, false);
});

test('checkRequestOrigin allows no Origin and the PWA origin, and refuses others', () => {
  const allowed = 'https://kosinix.github.io';
  assert.deepEqual(checkRequestOrigin(undefined, allowed), { allowed: true, corsHeaders: {} });
  assert.equal(checkRequestOrigin(allowed, allowed).corsHeaders['Access-Control-Allow-Origin'], allowed);
  assert.equal(checkRequestOrigin('https://kosinix.github.io.evil.example', allowed).allowed, false);
  // When the setting is broken (null origin), browsers are refused rather than everyone allowed.
  assert.equal(checkRequestOrigin(allowed, null).allowed, false);
});

test('a preflight without Access-Control-Request-Method is not a preflight', () => {
  const result = buildPreflightResponse({ origin: 'https://kosinix.github.io' }, 'https://kosinix.github.io');
  assert.equal(result.status, 400);
});

test('the Private Network Access header is only added when asked for', () => {
  const result = buildPreflightResponse(
    { origin: 'https://kosinix.github.io', 'access-control-request-method': 'POST', 'access-control-request-headers': 'Content-Type,Authorization' },
    'https://kosinix.github.io',
  );
  assert.equal(result.status, 204);
  assert.equal(result.headers['Access-Control-Allow-Private-Network'], undefined);
});

// ---------------------------------------------------------------------------
// Firewall check interpretation
// ---------------------------------------------------------------------------

function ourRule(overrides = {}) {
  return {
    enabled: 'True', direction: 'Inbound', action: 'Allow', profile: 'Private', protocol: 'TCP', localPort: '8787',
    ...overrides,
  };
}

test('firewall: missing, ok, disabled, wrong port and not private', () => {
  assert.equal(interpretFirewallCheck({ rules: [], programRules: [] }, 8787).state, 'missing');
  assert.equal(interpretFirewallCheck({ rules: null, programRules: null }, 8787).state, 'missing');
  // ConvertTo-Json gives a single object, not a list, for one rule.
  assert.equal(interpretFirewallCheck({ rules: ourRule(), programRules: [] }, 8787).state, 'ok');
  assert.equal(interpretFirewallCheck({ rules: [ourRule({ enabled: 'False' })], programRules: [] }, 8787).state, 'disabled');
  assert.equal(interpretFirewallCheck({ rules: [ourRule()], programRules: [] }, 9000).state, 'wrong-port');
  assert.equal(interpretFirewallCheck({ rules: [ourRule({ profile: 'Public' })], programRules: [] }, 8787).state, 'not-private');
  assert.equal(interpretFirewallCheck({ rules: [ourRule({ profile: 'Any' })], programRules: [] }, 8787).state, 'ok');
});

test('firewall: a block rule on the app for private networks wins over our rule', () => {
  const blockRule = { name: 'electron.exe', enabled: 'True', direction: 'Inbound', action: 'Block', profile: 'Private' };
  const result = interpretFirewallCheck({ rules: [ourRule()], programRules: [blockRule] }, 8787);
  assert.equal(result.state, 'blocked');
  assert.match(result.message, /electron\.exe/);

  // Allow rules and public-only block rules on the program do not matter.
  const harmless = [
    { ...blockRule, profile: 'Public' },
    { ...blockRule, action: 'Allow' },
    { ...blockRule, enabled: 'False' },
  ];
  assert.equal(interpretFirewallCheck({ rules: [ourRule()], programRules: harmless }, 8787).state, 'ok');
});

test('the firewall command opens the port on private networks only', () => {
  const command = buildAddRuleCommand(8787, 'C:\\Apps\\nicplayer.exe');
  assert.match(command, /-LocalPort 8787/);
  assert.match(command, /-Profile Private/);
  assert.match(command, /-Direction Inbound -Action Allow -Protocol TCP/);
  assert.match(command, /'nicplayer LAN server'/);
});

test('the firewall command turns off inbound block rules on the app, and only those', () => {
  const command = buildAddRuleCommand(8787, "C:\\Users\\O'Brien\\nicplayer.exe");
  // The path is a PowerShell string literal with the ' doubled.
  assert.match(command, /-Program 'C:\\Users\\O''Brien\\nicplayer\.exe'/);
  assert.match(command, /\$_\.Direction -eq 'Inbound'/);
  assert.match(command, /\$_\.Action -eq 'Block'/);
  assert.match(command, /Disable-NetFirewallRule$/);
  // Disabled, never deleted: a deleted rule makes Windows ask "Allow access?" again.
  assert.doesNotMatch(command, /Remove-NetFirewallRule[^;]*Block/);
});

// ---------------------------------------------------------------------------
// LAN settings checks
// ---------------------------------------------------------------------------

test('checkPort accepts 1024-65535 whole numbers', () => {
  assert.deepEqual(checkPort('8787'), { ok: true, port: 8787 });
  assert.match(checkPort(80).error, /1024 or higher/);
  assert.match(checkPort(70000).error, /65535 or lower/);
  assert.match(checkPort('abc').error, /whole number/);
  assert.match(checkPort(8787.5).error, /whole number/);
});

test('checkAddressOverride accepts empty or a private IPv4 address', () => {
  assert.deepEqual(checkAddressOverride('  '), { ok: true, address: '' });
  assert.deepEqual(checkAddressOverride('192.168.68.104'), { ok: true, address: '192.168.68.104' });
  assert.equal(checkAddressOverride('8.8.8.8').ok, false);
  assert.equal(checkAddressOverride('my-pc.local').ok, false);
});

test('checkPwaUrl needs https and always ends with a slash', () => {
  assert.deepEqual(checkPwaUrl('https://kosinix.github.io/nicplayer'), {
    ok: true,
    pwaUrl: 'https://kosinix.github.io/nicplayer/',
  });
  assert.equal(checkPwaUrl('https://kosinix.github.io/nicplayer/?host=x#y').pwaUrl, 'https://kosinix.github.io/nicplayer/');
  assert.equal(checkPwaUrl('http://kosinix.github.io/nicplayer/').ok, false);
  assert.equal(checkPwaUrl('').ok, false);
});

// ---------------------------------------------------------------------------
// Pairing link and QR code
// ---------------------------------------------------------------------------

test('the pairing link carries host and token, and the PWA can read them back', () => {
  const pairingUrl = buildPairingUrl('https://kosinix.github.io/nicplayer/', '192.168.68.104:8787', 'abc_DEF-123');
  const parsed = new URL(pairingUrl);
  assert.equal(parsed.origin, 'https://kosinix.github.io');
  assert.equal(parsed.pathname, '/nicplayer/');
  assert.equal(parsed.searchParams.get('host'), '192.168.68.104:8787');
  assert.equal(parsed.searchParams.get('t'), 'abc_DEF-123');
});

test('the QR code is an SVG data URL', () => {
  const dataUrl = buildQrCodeDataUrl('https://kosinix.github.io/nicplayer/?host=192.168.68.104%3A8787&t=abc');
  assert.match(dataUrl, /^data:image\/svg\+xml;base64,/);
  const svgText = Buffer.from(dataUrl.split(',')[1], 'base64').toString('utf8');
  assert.match(svgText, /^<svg /);
  assert.match(svgText, /<path /);
});
