// The top menu keeps Electron's standard menus and adds "About" after Window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAboutBoxOptions, buildAppMenuTemplate } from '../src/main/app-menu.js';

test('the menu is File, Edit, View, Window, then About', () => {
  const template = buildAppMenuTemplate({ onAbout: () => {} });
  const names = template.map((item) => item.role ?? item.label);
  assert.deepEqual(names, ['fileMenu', 'editMenu', 'viewMenu', 'windowMenu', 'About']);
});

test('clicking About calls onAbout', () => {
  let aboutWasOpened = false;
  const template = buildAppMenuTemplate({ onAbout: () => { aboutWasOpened = true; } });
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
