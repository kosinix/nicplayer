// Run by "npm run dist" before electron-builder: stops the build when a bundled
// program is missing from desktop/bin, so an installer is never built without them
// (the installed app would only say "the installation is incomplete").

import { findMissingBinaries } from '../src/main/binaries.js';

const missingBinaries = findMissingBinaries();
if (missingBinaries.length > 0) {
  console.error('Cannot build the installer. These programs are missing from desktop/bin:');
  for (const missingBinary of missingBinaries) {
    console.error(`  ${missingBinary}`);
  }
  console.error('Run "npm run fetch-binaries" first.');
  process.exit(1);
}
console.log('All bundled programs are present in desktop/bin.');
