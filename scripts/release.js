// Prepares a desktop release: picks the version, writes it into desktop/package.json
// and package-lock.json, commits, and creates the tag. It does NOT push: it prints the
// push command, and the push starts .github/workflows/release.yml, which builds the
// installer into a draft GitHub Release.
//
// Usage (from the repo root):
//   npm run release              detect: the current version if never released, else the next patch
//   npm run release -- minor     next minor (0.1.3 -> 0.2.0); also patch or major
//   npm run release -- 0.4.2     exactly that version
//
// The version rules live in scripts/release-version.js.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { chooseReleaseVersion } from './release-version.js';

const RELEASE_BRANCH = 'master';

const repositoryDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const desktopPackagePath = path.join(repositoryDirectory, 'desktop', 'package.json');
const lockFilePath = path.join(repositoryDirectory, 'package-lock.json');

function runGit(gitArguments) {
  const output = execFileSync('git', gitArguments, { cwd: repositoryDirectory, encoding: 'utf8' });
  return output.trim();
}

function stopWithError(message) {
  console.error(message);
  process.exit(1);
}

function readJsonFile(filePath) {
  const fileText = readFileSync(filePath, 'utf8');
  return JSON.parse(fileText);
}

// Same layout as npm writes: two-space indent and a final newline.
function writeJsonFile(filePath, value) {
  const fileText = JSON.stringify(value, null, 2) + '\n';
  writeFileSync(filePath, fileText);
}

function writeVersion(newVersion) {
  const desktopPackage = readJsonFile(desktopPackagePath);
  desktopPackage.version = newVersion;
  writeJsonFile(desktopPackagePath, desktopPackage);

  const lockFile = readJsonFile(lockFilePath);
  const desktopLockEntry = lockFile.packages['desktop'];
  if (desktopLockEntry === undefined) {
    stopWithError('package-lock.json has no "desktop" entry. Run "npm install" and try again.');
  }
  desktopLockEntry.version = newVersion;
  writeJsonFile(lockFilePath, lockFile);
}

async function askYesOrNo(question) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(question);
  prompt.close();
  const normalizedAnswer = answer.trim().toLowerCase();
  const isYes = normalizedAnswer === 'y' || normalizedAnswer === 'yes';
  return isYes;
}

async function main() {
  const requested = process.argv[2];

  const uncommittedChanges = runGit(['status', '--porcelain']);
  if (uncommittedChanges !== '') {
    stopWithError(`There are uncommitted changes. Commit or stash them first:\n${uncommittedChanges}`);
  }

  const currentBranch = runGit(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (currentBranch !== RELEASE_BRANCH) {
    stopWithError(`You are on the branch "${currentBranch}". Releases are made from "${RELEASE_BRANCH}".`);
  }

  const desktopPackage = readJsonFile(desktopPackagePath);
  const currentVersion = desktopPackage.version;

  const tagListText = runGit(['tag', '--list']);
  let tagNames = [];
  if (tagListText !== '') {
    tagNames = tagListText.split('\n');
  }

  const choice = chooseReleaseVersion(requested, currentVersion, tagNames);
  if (!choice.ok) {
    stopWithError(choice.error);
  }
  const releaseVersion = choice.version;
  const tagName = `v${releaseVersion}`;
  const versionChanges = releaseVersion !== currentVersion;

  console.log(`desktop/package.json version: ${currentVersion}`);
  if (versionChanges) {
    console.log(`It will become ${releaseVersion}, committed as "Release ${releaseVersion}", then tagged ${tagName}.`);
  } else {
    console.log(`${currentVersion} was never released, so the current commit will be tagged ${tagName}.`);
  }

  const confirmed = await askYesOrNo(`Release ${releaseVersion}? (y/n) `);
  if (!confirmed) {
    console.log('Nothing changed.');
    return;
  }

  if (versionChanges) {
    writeVersion(releaseVersion);
    runGit(['add', 'desktop/package.json', 'package-lock.json']);
    runGit(['commit', '-m', `Release ${releaseVersion}`]);
    console.log(`Committed "Release ${releaseVersion}".`);
  }

  runGit(['tag', '-a', tagName, '-m', `nicplayer ${releaseVersion}`]);
  console.log(`Created the tag ${tagName}.`);
  console.log('');
  console.log('Nothing was pushed. To build the installer on GitHub, push the branch and the tag:');
  console.log(`  git push origin ${RELEASE_BRANCH} ${tagName}`);
  console.log('Then open the draft release on GitHub, check the installer and click Publish.');
  if (versionChanges) {
    console.log(`To undo before pushing: git tag -d ${tagName} && git reset --hard HEAD~1`);
  } else {
    console.log(`To undo before pushing: git tag -d ${tagName}`);
  }
}

await main();
