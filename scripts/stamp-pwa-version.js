// Writes the app version into the phone app's service worker before a deploy:
//   node scripts/stamp-pwa-version.js <pwa folder> <version>
// Used by .github/workflows/pages.yml with the short commit id. In the repository
// sw.js says  const APP_VERSION = 'dev';  and this replaces 'dev'. Because sw.js
// then differs on every deploy, phones always notice the new version (see pwa/sw.js).

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION_PLACEHOLDER_LINE = "const APP_VERSION = 'dev';";

/**
 * Returns the service worker source with the version written in, or throws with
 * a message saying what is wrong. Pure, for tests.
 */
export function stampVersion(serviceWorkerSource, version) {
  const isCommitId = /^[0-9a-f]{7,40}$/.test(version);
  if (!isCommitId) {
    throw new Error(`The version must be a git commit id (7 to 40 lowercase hex characters), got "${version}".`);
  }

  const occurrences = serviceWorkerSource.split(VERSION_PLACEHOLDER_LINE).length - 1;
  if (occurrences === 0) {
    throw new Error(`sw.js does not contain the line ${VERSION_PLACEHOLDER_LINE} (already stamped, or renamed?).`);
  }
  if (occurrences > 1) {
    throw new Error(`sw.js contains the line ${VERSION_PLACEHOLDER_LINE} ${occurrences} times; expected once.`);
  }

  const stampedLine = `const APP_VERSION = '${version}';`;
  return serviceWorkerSource.replace(VERSION_PLACEHOLDER_LINE, stampedLine);
}

function main() {
  const [pwaDirectory, version] = process.argv.slice(2);
  if (pwaDirectory === undefined) {
    console.error('Usage: node scripts/stamp-pwa-version.js <pwa folder> <version>');
    process.exit(1);
  }
  if (version === undefined) {
    console.error('The version is missing. Usage: node scripts/stamp-pwa-version.js <pwa folder> <version>');
    process.exit(1);
  }

  const serviceWorkerPath = path.join(pwaDirectory, 'sw.js');
  const source = readFileSync(serviceWorkerPath, 'utf8');
  let stampedSource;
  try {
    stampedSource = stampVersion(source, version);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  writeFileSync(serviceWorkerPath, stampedSource);
  console.log(`${serviceWorkerPath}: APP_VERSION = '${version}'`);
}

// Run only when started as a script, not when a test imports stampVersion.
const isStartedAsScript = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isStartedAsScript) {
  main();
}
