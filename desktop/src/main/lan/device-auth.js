// Pairing tokens and device keys.
//
// Pairing: the desktop shows a QR code with a one-time token. The phone sends the
// token to POST /pair and gets back a device ID and a device key. From then on the
// phone sends "Authorization: Bearer <deviceKey>" with every request.
//
// - Tokens live in memory only. Each one works once and expires after 5 minutes.
//   A restart of the app forgets them, which is fine: just show the QR code again.
// - Device keys are 32 random bytes. Only their SHA-256 hash is stored in the
//   database. Requests are matched by looking up the hash of the key they send, so
//   the key is never compared byte by byte (no timing leak of the key), and a
//   stolen database does not reveal working keys.

import { createHash, randomBytes, randomUUID } from 'node:crypto';

export const PAIRING_TOKEN_LIFETIME_MS = 5 * 60 * 1000;

/** 32 random bytes as base64url (43 characters, safe in URLs and headers). */
export function generateDeviceKey() {
  return randomBytes(32).toString('base64url');
}

export function hashDeviceKey(deviceKey) {
  return createHash('sha256').update(deviceKey, 'utf8').digest('hex');
}

export function generateDeviceId() {
  return randomUUID();
}

/**
 * Reads the key from an "Authorization: Bearer <key>" header.
 * Returns { ok: true, deviceKey } or { ok: false, error }.
 */
export function parseBearerHeader(authorizationHeader) {
  if (authorizationHeader === undefined || authorizationHeader === null || authorizationHeader === '') {
    return { ok: false, error: 'Missing Authorization header. Pair this phone first.' };
  }

  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  if (match === null) {
    return { ok: false, error: 'The Authorization header must be "Bearer <device key>".' };
  }
  return { ok: true, deviceKey: match[1] };
}

/**
 * Keeps the pairing tokens that are waiting to be used.
 * @param {object} [options]
 * @param {() => number} [options.now]  clock in milliseconds (replaceable in tests)
 */
export function createPairingTokenStore({ now = () => Date.now() } = {}) {
  // token -> { expiresAt, used }
  // Used tokens are kept until they expire, so a second use gets a clear
  // "already used" message instead of "unknown".
  const tokens = new Map();

  function removeExpiredTokens() {
    const currentTime = now();
    for (const [token, entry] of tokens) {
      if (entry.expiresAt <= currentTime) {
        tokens.delete(token);
      }
    }
  }

  /** Creates a new token. Returns { token, expiresAt } (expiresAt in milliseconds). */
  function issue() {
    removeExpiredTokens();
    // 16 random bytes: impossible to guess within 5 minutes.
    const token = randomBytes(16).toString('base64url');
    const expiresAt = now() + PAIRING_TOKEN_LIFETIME_MS;
    tokens.set(token, { expiresAt, used: false });
    return { token, expiresAt };
  }

  /**
   * Uses up a token.
   * Returns { ok: true } or { ok: false, reason: 'missing' | 'unknown' | 'expired' | 'used', error }.
   */
  function consume(token) {
    if (typeof token !== 'string' || token === '') {
      return { ok: false, reason: 'missing', error: 'The pairing code is missing. Scan the QR code again.' };
    }

    const entry = tokens.get(token);
    if (entry === undefined) {
      return {
        ok: false,
        reason: 'unknown',
        error: 'This pairing code is not valid. On the computer, open "Show pairing QR code" and scan the new code.',
      };
    }
    if (entry.expiresAt <= now()) {
      tokens.delete(token);
      return {
        ok: false,
        reason: 'expired',
        error: 'This pairing code has expired (codes last 5 minutes). Show a new QR code on the computer.',
      };
    }
    if (entry.used) {
      return {
        ok: false,
        reason: 'used',
        error: 'This pairing code was already used. Show a new QR code on the computer.',
      };
    }

    entry.used = true;
    return { ok: true };
  }

  return { issue, consume };
}
