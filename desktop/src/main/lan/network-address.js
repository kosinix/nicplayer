// Picks the computer's address on the home network (the one the phone should use).
//
// os.networkInterfaces() also lists virtual adapters (WSL/Hyper-V "vEthernet",
// VirtualBox, VMware, VPNs). Their addresses are private too, but the phone cannot
// reach them. So: keep private IPv4 addresses only, skip adapters whose names look
// virtual, and prefer Wi-Fi and Ethernet. Settings can override the choice.
//
// Kept free of Electron and of os itself (the interfaces are passed in) so it can be tested.

// Name fragments of adapters the phone cannot reach. Compared in lower case.
const VIRTUAL_ADAPTER_NAME_FRAGMENTS = [
  'vethernet',
  'wsl',
  'hyper-v',
  'virtualbox',
  'vmware',
  'vbox',
  'docker',
  'loopback',
  'bluetooth',
  'tailscale',
  'zerotier',
  'vpn',
  'tap-',
  'tun',
];

// Adapters whose names look like a real Wi-Fi or wired connection come first.
const PREFERRED_ADAPTER_NAME_FRAGMENTS = ['wi-fi', 'wifi', 'wlan', 'wireless', 'ethernet'];

/** True for 10.x.x.x, 172.16-31.x.x and 192.168.x.x (RFC 1918). */
export function isPrivateIpv4Address(address) {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4) {
    return false;
  }
  const allPartsAreBytes = parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255);
  if (!allPartsAreBytes) {
    return false;
  }

  const [first, second] = parts;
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

function looksVirtual(adapterName) {
  const lowerCaseName = adapterName.toLowerCase();
  return VIRTUAL_ADAPTER_NAME_FRAGMENTS.some((fragment) => lowerCaseName.includes(fragment));
}

function looksPreferred(adapterName) {
  const lowerCaseName = adapterName.toLowerCase();
  return PREFERRED_ADAPTER_NAME_FRAGMENTS.some((fragment) => lowerCaseName.includes(fragment));
}

/**
 * Lists the private IPv4 addresses, best first.
 * @param {object} networkInterfaces  the shape returned by os.networkInterfaces()
 * @returns {Array<{ address: string, adapterName: string, isVirtual: boolean }>}
 */
export function listLanAddressCandidates(networkInterfaces) {
  const candidates = [];
  for (const [adapterName, addresses] of Object.entries(networkInterfaces)) {
    for (const addressInfo of addresses ?? []) {
      // Node 18+ reports family as the string 'IPv4' (older versions used the number 4).
      const isIpv4 = addressInfo.family === 'IPv4' || addressInfo.family === 4;
      if (!isIpv4) {
        continue;
      }
      if (addressInfo.internal) {
        continue;
      }
      if (!isPrivateIpv4Address(addressInfo.address)) {
        continue;
      }
      candidates.push({ address: addressInfo.address, adapterName, isVirtual: looksVirtual(adapterName) });
    }
  }

  function rank(candidate) {
    if (candidate.isVirtual) {
      return 2;
    }
    if (looksPreferred(candidate.adapterName)) {
      return 0;
    }
    return 1;
  }
  // sort() is stable, so adapters of the same rank keep the system's order.
  candidates.sort((first, second) => rank(first) - rank(second));
  return candidates;
}

/**
 * The address to put in the pairing QR code.
 * @param {object} networkInterfaces  os.networkInterfaces()
 * @param {string} overrideAddress    from Settings; '' means "choose automatically"
 * @returns {{ address: string | null, source: 'override' | 'automatic' | 'none', candidates }}
 */
export function chooseLanAddress(networkInterfaces, overrideAddress) {
  const candidates = listLanAddressCandidates(networkInterfaces);

  const hasOverride = typeof overrideAddress === 'string' && overrideAddress.trim() !== '';
  if (hasOverride) {
    return { address: overrideAddress.trim(), source: 'override', candidates };
  }

  const realCandidates = candidates.filter((candidate) => !candidate.isVirtual);
  if (realCandidates.length === 0) {
    return { address: null, source: 'none', candidates };
  }
  return { address: realCandidates[0].address, source: 'automatic', candidates };
}
