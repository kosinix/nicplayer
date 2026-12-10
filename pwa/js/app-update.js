// Registers the service worker and handles new versions of the app (see sw.js).
//
// - A new version downloads in the background and then waits. This module fires
//   "ready" so the page can show "A new version is ready. Restart".
// - Restart (applyUpdate): the waiting worker takes over, the page reloads.
// - Cold start with a version already waiting: applied at once, before the app is
//   built (nothing is playing yet), so a phone never stays on an old version.
// - Chrome checks for a new sw.js when the app opens; this also asks when the app
//   comes back to the foreground (an installed app can stay open for days).

// How long a cold-start update may take before the app starts anyway.
const STARTUP_UPDATE_TIMEOUT_MS = 5000;
// How long to wait for the worker to say its version.
const VERSION_REPLY_TIMEOUT_MS = 2000;

/**
 * What to do at a cold start. Pure, for tests.
 * @returns {'apply'|'none'}
 */
export function decideStartupUpdate({ hasController, hasWaitingWorker }) {
  if (!hasWaitingWorker) {
    return 'none';
  }
  // Without a controller this is the first install: nothing old to replace.
  if (!hasController) {
    return 'none';
  }
  return 'apply';
}

/**
 * Whether a worker that changed state is a new version waiting for Restart. Pure, for tests.
 * A worker that is "installed" while the page has no controller is the very first
 * install (no old version), not an update.
 */
export function isWaitingUpdate({ workerState, hasController }) {
  if (workerState !== 'installed') {
    return false;
  }
  if (!hasController) {
    return false;
  }
  return true;
}

export class AppUpdater extends EventTarget {
  constructor() {
    super();
    this.registration = null;
    this.isUpdateReady = false;
    this.isApplying = false;
  }

  /**
   * Registers the worker. Resolves to true when the page is about to reload into a
   * new version (the caller should not build the app), false otherwise.
   */
  async start() {
    if (!('serviceWorker' in navigator)) {
      return false;
    }
    try {
      this.registration = await navigator.serviceWorker.register('sw.js');
    } catch (error) {
      // The app still works online; it just cannot open offline or update itself.
      console.warn('Service worker registration failed:', error);
      return false;
    }

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // Also fires when the very first worker takes control; reload only for Restart.
      if (this.isApplying) {
        location.reload();
      }
    });

    const startupDecision = decideStartupUpdate({
      hasController: navigator.serviceWorker.controller !== null,
      hasWaitingWorker: this.registration.waiting !== null,
    });
    if (startupDecision === 'apply') {
      const isReloading = await this.applyAtStartup();
      if (isReloading) {
        return true;
      }
    }

    this.watchForUpdates();
    return false;
  }

  /** Resolves true once the page is reloading, false if the update did not happen in time. */
  applyAtStartup() {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        console.warn('The waiting version did not take over in time; starting the current one.');
        this.isApplying = false;
        resolve(false);
      }, STARTUP_UPDATE_TIMEOUT_MS);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        clearTimeout(timer);
        resolve(true);
      }, { once: true });
      this.sendSkipWaiting();
    });
  }

  watchForUpdates() {
    const registration = this.registration;
    if (registration.waiting !== null) {
      this.markReady();
    }

    registration.addEventListener('updatefound', () => {
      const newWorker = registration.installing;
      if (newWorker === null) {
        return;
      }
      newWorker.addEventListener('statechange', () => {
        const waiting = isWaitingUpdate({
          workerState: newWorker.state,
          hasController: navigator.serviceWorker.controller !== null,
        });
        if (waiting) {
          this.markReady();
        }
      });
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.checkForUpdate();
      }
    });
  }

  markReady() {
    if (this.isUpdateReady) {
      return;
    }
    this.isUpdateReady = true;
    this.dispatchEvent(new Event('ready'));
  }

  /** Asks the browser to look for a new sw.js now. Offline, it quietly does nothing. */
  checkForUpdate() {
    if (this.registration === null) {
      return;
    }
    this.registration.update().catch(() => {
      // Offline or the site is unreachable: try again next time.
    });
  }

  sendSkipWaiting() {
    const waitingWorker = this.registration.waiting;
    if (waitingWorker === null) {
      return false;
    }
    this.isApplying = true;
    waitingWorker.postMessage({ type: 'skip-waiting' });
    return true;
  }

  /** The Restart tap. Returns false when there is no waiting version (nothing to do). */
  applyUpdate() {
    return this.sendSkipWaiting();
  }

  /** The running version: a short commit id, 'dev', or null when unknown (older worker, no worker). */
  getVersion() {
    const controller = navigator.serviceWorker?.controller ?? null;
    if (controller === null) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => resolve(null), VERSION_REPLY_TIMEOUT_MS);
      channel.port1.onmessage = (event) => {
        clearTimeout(timer);
        const version = event.data?.version;
        if (typeof version === 'string') {
          resolve(version);
          return;
        }
        resolve(null);
      };
      controller.postMessage({ type: 'get-version' }, [channel.port2]);
    });
  }
}
