// One shared copy of the phone sync status (LAN server, address, paired phones)
// for the status bar and the Phone sync screen. Listeners get a 'change' event.
// It reloads when the main process reports phone activity (pairing, sync,
// playlist changes) and once a minute, so "last seen 3 min ago" stays current.

const REFRESH_INTERVAL_MS = 60 * 1000;

export class PhoneStatusStore extends EventTarget {
  constructor(api) {
    super();
    this.api = api;
    this.status = null;
    this.loadError = null;

    api.onPhoneChanged((change) => {
      this.reload();
      // Let screens react to specific changes (e.g. close the QR dialog after pairing).
      this.dispatchEvent(new CustomEvent('phone-activity', { detail: change }));
    });
    setInterval(() => this.reload(), REFRESH_INTERVAL_MS);
  }

  async reload() {
    const result = await this.api.phone.getStatus();
    this.applyResult(result);
  }

  /** For calls that return a fresh status (settings changes, retry). */
  applyResult(result) {
    if (result.ok) {
      this.status = result.status;
      this.loadError = null;
    } else if (result.status !== undefined) {
      // A failed settings change still reports the current state.
      this.status = result.status;
    } else {
      this.loadError = result.error;
    }
    this.dispatchEvent(new CustomEvent('change'));
  }
}
