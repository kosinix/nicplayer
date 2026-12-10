// Reads the pairing link the desktop puts in its QR code:
//   https://kosinix.github.io/nicplayer/?host=192.168.68.104%3A8787&t=<token>
//
// Pure functions (no DOM), tested with node --test (tests/pwa/pairing-link.test.js).
//
// Why the host is checked so strictly: the phone sends its new device key to
// this host on every request. Only addresses on the home network are accepted
// (private IPv4 literals and ".local" names), which is also what Chrome's Local
// Network Access permission covers.

const MIN_PORT = 1;
const MAX_PORT = 65535;

/** True for 10.x.x.x, 172.16-31.x.x and 192.168.x.x. */
export function isPrivateIpv4Address(address) {
  const parts = address.split('.');
  if (parts.length !== 4) {
    return false;
  }

  const numbers = [];
  for (const part of parts) {
    const isDigitsOnly = /^\d{1,3}$/.test(part);
    if (!isDigitsOnly) {
      return false;
    }
    const number = Number(part);
    if (number > 255) {
      return false;
    }
    numbers.push(number);
  }

  const [first, second] = numbers;
  if (first === 10) {
    return true;
  }
  if (first === 172 && second >= 16 && second <= 31) {
    return true;
  }
  if (first === 192 && second === 168) {
    return true;
  }
  return false;
}

/** True for names like "my-laptop.local". */
function isLocalHostname(hostname) {
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?\.local$/i.test(hostname);
}

/**
 * Checks a "host:port" value from the pairing link.
 * @returns {{ ok: true, host: string } | { ok: false, error: string }}
 */
export function parseDesktopHost(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    return { ok: false, error: 'The pairing link has no computer address.' };
  }

  const trimmedValue = value.trim();
  const colonIndex = trimmedValue.lastIndexOf(':');
  if (colonIndex === -1) {
    return { ok: false, error: `The computer address "${trimmedValue}" has no port (expected e.g. 192.168.1.20:8787).` };
  }

  const hostname = trimmedValue.slice(0, colonIndex);
  const portText = trimmedValue.slice(colonIndex + 1);

  const isPortDigitsOnly = /^\d{1,5}$/.test(portText);
  if (!isPortDigitsOnly) {
    return { ok: false, error: `The port "${portText}" in the pairing link is not a number.` };
  }
  const port = Number(portText);
  if (port < MIN_PORT || port > MAX_PORT) {
    return { ok: false, error: `The port ${port} in the pairing link is out of range.` };
  }

  const isPrivateAddress = isPrivateIpv4Address(hostname);
  const isLocalName = isLocalHostname(hostname);
  if (!isPrivateAddress && !isLocalName) {
    return {
      ok: false,
      error: `"${hostname}" is not an address on a home network. Only addresses like 192.168.x.x are accepted.`,
    };
  }

  return { ok: true, host: `${hostname.toLowerCase()}:${port}` };
}

/**
 * Looks for a pairing link in the page address's query string.
 * @param {string} search  location.search, e.g. "?host=...&t=..."
 * @returns {{ found: false } | { found: true, ok: true, host, token } | { found: true, ok: false, error }}
 */
export function readPairingLink(search) {
  const parameters = new URLSearchParams(search);
  const hasHost = parameters.has('host');
  const hasToken = parameters.has('t');

  if (!hasHost && !hasToken) {
    return { found: false };
  }
  if (!hasToken) {
    return { found: true, ok: false, error: 'The pairing link has no pairing code. Scan the QR code again.' };
  }

  const token = parameters.get('t').trim();
  if (token === '') {
    return { found: true, ok: false, error: 'The pairing link has an empty pairing code. Scan the QR code again.' };
  }

  const hostResult = parseDesktopHost(parameters.get('host'));
  if (!hostResult.ok) {
    return { found: true, ok: false, error: hostResult.error };
  }

  return { found: true, ok: true, host: hostResult.host, token };
}

/** The page address without the pairing query (the token must not stay in history). */
export function addressWithoutPairingQuery(href) {
  const url = new URL(href);
  url.searchParams.delete('host');
  url.searchParams.delete('t');
  return url.toString();
}
