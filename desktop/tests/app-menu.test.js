// The top menu keeps Electron's standard menus and adds "Check for updates" and
// "About" after Window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAboutBoxOptions, buildAppMenuTemplate } from '../src/main/app-menu.js';

test('the menu is File, Edit, View, Window, Check for updates, then About', () => {
  const template = buildAppMenuTemplate({ onCheckForUpdates: () => {}, onAbout: () => {} });
  const names = template.map((item) => item.role ?? item.label);
  assert.deepEqual(names, ['fileMenu', 'editMenu', 'viewMenu', 'windowMenu', 'Check for updates', 'About']);
});

test('clicking Check for updates calls onCheckForUpdates', () => {
  let checkWasStarted = false;
  const template = buildAppMenuTemplate({ onCheckForUpdates: () => { checkWasStarted = true; }, onAbout: () => {} });
  const checkItem = template.find((item) => item.label === 'Check for updates');
  checkItem.click();
  assert.equal(checkWasStarted, true);
});

test('clicking About calls onAbout', () => {
  let aboutWasOpened = false;
  const template = buildAppMenuTemplate({ onCheckForUpdates: () => {}, onAbout: () => { aboutWasOpened = true; } });
  const aboutItem = template.find((item) => item.label === 'About');
  aboutItem.click();
  assert.equal(aboutWasOpened, true);
});

test('the About box shows the version and the message', () => {
  const options = buildAboutBoxOptions('0.1.0');
  assert.equal(options.title, 'About nicplayer');
  assert.equal(options.message, 'nicplayer 0.1.0');
  assert.equal(options.detail, 'Nico Amarilla - December 2026\nGood luck, have fun!');
});
