// One shared copy of the app update status for the sidebar badge and the
// Settings screen. Listeners get a 'change' event. The main process pushes every
// status change (checking, download progress, ready, error), so nothing polls.

import { formatTimeAgo } from './format.js';

export class AppUpdateStore extends EventTarget {
  constructor(api) {
    super();
    this.api = api;
    this.status = null;

    api.onAppUpdateStatus((status) => {
      this.setStatus(status);
    });
  }

  async reload() {
    const result = await this.api.appUpdate.getStatus();
    if (result.ok) {
      this.setStatus(result.status);
    }
  }

  setStatus(status) {
    this.status = status;
    this.dispatchEvent(new CustomEvent('change'));
  }

  /** For calls that return a fresh status. */
  applyResult(result) {
    if (result.ok && result.status !== undefined) {
      this.setStatus(result.status);
    }
  }
}

/** One plain sentence for the Settings screen. */
export function describeAppUpdateStatus(status) {
  if (status.state === 'unavailable') {
    return 'Updates work only in the installed app.';
  }
  if (status.state === 'idle') {
    if (status.autoUpdate) {
      return 'nicplayer checks for new versions by itself.';
    }
    return 'Not checked yet.';
  }
  if (status.state === 'checking') {
    return 'Checking GitHub for a new version…';
  }
  if (status.state === 'up-to-date') {
    return `Up to date. Last checked ${formatTimeAgo(status.lastCheckedAt)}.`;
  }
  if (status.state === 'available') {
    return `Version ${status.newVersion} is available.`;
  }
  if (status.state === 'downloading') {
    return `Downloading version ${status.newVersion}: ${status.percent ?? 0}%`;
  }
  if (status.state === 'ready') {
    return `Version ${status.newVersion} is ready. Restart nicplayer to install it.`;
  }
  if (status.state === 'error') {
    return status.error;
  }
  return '';
}
