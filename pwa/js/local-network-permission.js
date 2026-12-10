// Chrome's Local Network Access permission (Chrome 142+): the user must allow
// this site to talk to devices on the home network before any request to the
// computer can succeed.
//
// The spec (WICG) names the permission "local-network". Chromium also accepted an
// older name, "local-network-access". We try both and remember which one this
// phone's Chrome answered, so it can be shown on the Sync screen and written down
// (docs/completed.MD, Phase 4).

const PERMISSION_NAMES = ['local-network', 'local-network-access'];

/**
 * @returns {Promise<{ state: 'granted'|'prompt'|'denied'|'unknown', permissionName: string|null }>}
 *   'unknown' when this browser does not know the permission under either name.
 */
export async function queryLocalNetworkPermission() {
  const hasPermissionsApi = typeof navigator.permissions?.query === 'function';
  if (!hasPermissionsApi) {
    return { state: 'unknown', permissionName: null };
  }

  for (const permissionName of PERMISSION_NAMES) {
    try {
      const status = await navigator.permissions.query({ name: permissionName });
      return { state: status.state, permissionName };
    } catch {
      // TypeError: this browser does not know this name. Try the next one.
    }
  }
  return { state: 'unknown', permissionName: null };
}

/** Text for the Sync screen. */
export function describeLocalNetworkPermission(result) {
  if (result.state === 'granted') {
    return 'Allowed';
  }
  if (result.state === 'prompt') {
    return 'Not asked yet (Chrome asks on the first sync)';
  }
  if (result.state === 'denied') {
    return 'Blocked';
  }
  return 'Unknown (this browser does not report it)';
}
