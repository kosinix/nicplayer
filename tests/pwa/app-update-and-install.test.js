// The decisions behind "A new version is ready", the cold-start update, the
// "Install app" button and the version line on the Sync screen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideStartupUpdate, isWaitingUpdate } from '../../pwa/js/app-update.js';
import { decideInstallButton } from '../../pwa/js/install-prompt.js';
import { describeAppVersion } from '../../pwa/js/views/sync-view.js';

test('cold start: a waiting version is applied only when an old version controls the page', () => {
  assert.equal(decideStartupUpdate({ hasController: true, hasWaitingWorker: true }), 'apply');
  assert.equal(decideStartupUpdate({ hasController: true, hasWaitingWorker: false }), 'none');
  // First install: nothing old to replace.
  assert.equal(decideStartupUpdate({ hasController: false, hasWaitingWorker: true }), 'none');
  assert.equal(decideStartupUpdate({ hasController: false, hasWaitingWorker: false }), 'none');
});

test('the Restart banner shows for an installed new version, not for the first install', () => {
  assert.equal(isWaitingUpdate({ workerState: 'installed', hasController: true }), true);
  assert.equal(isWaitingUpdate({ workerState: 'installed', hasController: false }), false);
  assert.equal(isWaitingUpdate({ workerState: 'installing', hasController: true }), false);
  assert.equal(isWaitingUpdate({ workerState: 'activated', hasController: true }), false);
  assert.equal(isWaitingUpdate({ workerState: 'redundant', hasController: true }), false);
});

test('Install app: hidden in the installed app, Chrome dialog when offered, menu steps otherwise', () => {
  assert.equal(decideInstallButton({ isStandalone: true, installedThisSession: false, hasPromptEvent: true }), 'hidden');
  assert.equal(decideInstallButton({ isStandalone: false, installedThisSession: true, hasPromptEvent: false }), 'hidden');
  assert.equal(decideInstallButton({ isStandalone: false, installedThisSession: false, hasPromptEvent: true }), 'prompt');
  assert.equal(decideInstallButton({ isStandalone: false, installedThisSession: false, hasPromptEvent: false }), 'instructions');
});

test('the version line on the Sync screen', () => {
  assert.equal(describeAppVersion('4980747'), 'App version: 4980747');
  assert.equal(describeAppVersion('dev'), 'App version: development copy');
  assert.equal(describeAppVersion(null), 'App version: unknown');
});
