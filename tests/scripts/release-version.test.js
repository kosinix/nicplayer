// How "npm run release" picks the version (scripts/release-version.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bumpVersion,
  chooseReleaseVersion,
  compareVersions,
  latestTaggedVersion,
  parseVersion,
} from '../../scripts/release-version.js';

test('parseVersion accepts X.Y.Z only', () => {
  assert.deepEqual(parseVersion('1.20.3'), { major: 1, minor: 20, patch: 3 });
  assert.equal(parseVersion('v1.2.3'), null);
  assert.equal(parseVersion('1.2'), null);
  assert.equal(parseVersion('1.2.3-beta'), null);
});

test('compareVersions compares numbers, not text', () => {
  assert.ok(compareVersions('0.10.0', '0.9.0') > 0);
  assert.ok(compareVersions('1.0.0', '0.99.99') > 0);
  assert.equal(compareVersions('0.2.0', '0.2.0'), 0);
});

test('bumpVersion', () => {
  assert.equal(bumpVersion('0.1.3', 'patch'), '0.1.4');
  assert.equal(bumpVersion('0.1.3', 'minor'), '0.2.0');
  assert.equal(bumpVersion('0.1.3', 'major'), '1.0.0');
});

test('latestTaggedVersion ignores tags that are not versions', () => {
  assert.equal(latestTaggedVersion(['v0.9.0', 'v0.10.0', 'test', 'v1.0', 'v0.2.0']), '0.10.0');
  assert.equal(latestTaggedVersion([]), null);
});

test('detect: a version that was never released is released as it is', () => {
  const choice = chooseReleaseVersion(undefined, '0.1.0', []);
  assert.deepEqual(choice, { ok: true, version: '0.1.0' });
});

test('detect: a released version moves to the next patch', () => {
  const choice = chooseReleaseVersion(undefined, '0.1.0', ['v0.1.0']);
  assert.deepEqual(choice, { ok: true, version: '0.1.1' });
});

test('minor, major and an exact version', () => {
  assert.deepEqual(chooseReleaseVersion('minor', '0.1.4', ['v0.1.4']), { ok: true, version: '0.2.0' });
  assert.deepEqual(chooseReleaseVersion('major', '0.1.4', ['v0.1.4']), { ok: true, version: '1.0.0' });
  assert.deepEqual(chooseReleaseVersion('0.4.2', '0.1.4', ['v0.1.4']), { ok: true, version: '0.4.2' });
});

test('refuses a version that is not X.Y.Z', () => {
  const choice = chooseReleaseVersion('v0.2.0', '0.1.0', []);
  assert.equal(choice.ok, false);
  assert.match(choice.error, /is not a version/);
});

test('refuses a version that was already released', () => {
  const choice = chooseReleaseVersion('0.1.0', '0.1.0', ['v0.1.0', 'v0.2.0']);
  assert.equal(choice.ok, false);
  assert.match(choice.error, /already released/);
});

test('refuses a version lower than the latest release', () => {
  const choice = chooseReleaseVersion('0.1.5', '0.1.0', ['v0.2.0']);
  assert.equal(choice.ok, false);
  assert.match(choice.error, /not higher than the latest release, 0\.2\.0/);
});

test('refuses when desktop/package.json has a broken version', () => {
  const choice = chooseReleaseVersion(undefined, '0.1', []);
  assert.equal(choice.ok, false);
  assert.match(choice.error, /not in X\.Y\.Z form/);
});
