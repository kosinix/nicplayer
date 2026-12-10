// Writes the top of a GitHub Release's notes: how to install, which versions of the
// bundled programs went into the installer, and the FFmpeg (GPL) licence notice.
// The release workflow (.github/workflows/release.yml) runs it after the build; GitHub's
// generated list of changes is added below this text.
//
// Usage: node scripts/write-release-notes.js <version> <output file>

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const versionsPath = path.join(repositoryDirectory, 'desktop', 'bin', 'versions.json');

const version = process.argv[2];
const outputPath = process.argv[3];

if (version === undefined) {
  console.error('Missing the version. Usage: node scripts/write-release-notes.js <version> <output file>');
  process.exit(1);
}
if (outputPath === undefined) {
  console.error('Missing the output file. Usage: node scripts/write-release-notes.js <version> <output file>');
  process.exit(1);
}

const versionsText = readFileSync(versionsPath, 'utf8');
const bundledVersions = JSON.parse(versionsText);

// ffmpeg's version line ends with " Copyright (c) ..."; keep only the part before it.
const bundledLines = [];
for (const [programName, programVersion] of Object.entries(bundledVersions)) {
  if (programName === 'fetchedAt') {
    continue;
  }
  const firstLine = String(programVersion).split('\n')[0];
  const versionText = firstLine.split(' Copyright')[0];
  bundledLines.push(`| ${programName} | \`${versionText}\` |`);
}

const notesLines = [
  `## Install`,
  ``,
  `Download **nicplayer-setup-${version}.exe** below and run it. It installs for your user only.`,
  `The installer isn't signed, so Windows SmartScreen may warn you: click **More info → Run anyway**.`,
  `Installing over an older version keeps your library.`,
  ``,
  `\`nicplayer-setup.exe\` is the same installer under a name without the version, for links that always`,
  `download the newest release. \`SHA256SUMS.txt\` holds the SHA-256 checksums of both.`,
  ``,
  `## Bundled programs`,
  ``,
  `| Program | Version |`,
  `|---|---|`,
  ...bundledLines,
  ``,
  `The installer includes an FFmpeg build licensed under the **GPL-3.0**. Its licence, where to get its source,`,
  `and the other programs' licences are in the app's \`resources\\licenses\` folder and in`,
  `[desktop/licenses/](https://github.com/kosinix/nicplayer/tree/v${version}/desktop/licenses).`,
  ``,
];

writeFileSync(outputPath, notesLines.join('\n'));
console.log(`Release notes written to ${outputPath}`);
