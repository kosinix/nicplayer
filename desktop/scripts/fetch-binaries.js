// Downloads the binaries the desktop app bundles into desktop/bin:
//   yt-dlp.exe              (official standalone build, NOT pip/winget)
//   ffmpeg.exe, ffprobe.exe (yt-dlp's own FFmpeg builds, the ones its README recommends)
//   deno.exe                (JavaScript runtime yt-dlp needs for full YouTube support)
//
// Every download is checked against the SHA-256 checksum file the publisher releases
// next to it. Zip archives are extracted with Windows' built-in tar.exe, so the
// script has no npm dependencies.
//
// Usage (from the repo root):
//   npm run fetch-binaries            skip binaries that are already present
//   npm run fetch-binaries -- --force re-download everything
//
// After a successful run, desktop/bin/versions.json records what was installed.

import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const binDirectory = path.resolve(scriptDirectory, '..', 'bin');

// Each entry describes one download. "outputs" lists the .exe files we keep from it.
// checksumFormat:
//   "sha256sums"  -> lines of "<hash>  <file name>" (yt-dlp, FFmpeg-Builds)
//   "powershell"  -> output of PowerShell Get-FileHash, with a "Hash : <hash>" line (Deno)
const BINARY_SOURCES = [
  {
    label: 'yt-dlp',
    downloadUrl: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
    downloadFileName: 'yt-dlp.exe',
    checksumUrl: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS',
    checksumFormat: 'sha256sums',
    isZipArchive: false,
    outputs: ['yt-dlp.exe'],
    versionArguments: ['--version'],
  },
  {
    label: 'ffmpeg + ffprobe',
    // The release with the tag "latest", not GitHub's "latest release": FFmpeg-Builds also
    // publishes dated autobuild releases, and when one of those is marked latest it has only
    // versioned file names (ffmpeg-N-...-win64-gpl.zip), so /releases/latest/download/ gave
    // 404 (seen 2026-12-12, broke the v0.6.0 build).
    downloadUrl: 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip',
    downloadFileName: 'ffmpeg-master-latest-win64-gpl.zip',
    checksumUrl: 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/checksums.sha256',
    checksumFormat: 'sha256sums',
    isZipArchive: true,
    outputs: ['ffmpeg.exe', 'ffprobe.exe'],
    versionArguments: ['-version'],
  },
  {
    label: 'Deno',
    downloadUrl: 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip',
    downloadFileName: 'deno-x86_64-pc-windows-msvc.zip',
    checksumUrl: 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip.sha256sum',
    checksumFormat: 'powershell',
    isZipArchive: true,
    outputs: ['deno.exe'],
    versionArguments: ['--version'],
  },
];

// ---------------------------------------------------------------------------
// Checksums
// ---------------------------------------------------------------------------

async function downloadText(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not download ${url}: HTTP ${response.status} ${response.statusText}`);
  }
  const text = await response.text();
  return text;
}

// Parses "<hash>  <file name>" lines and returns the hash for one file name.
function findHashInSha256SumsFile(checksumText, fileName) {
  const lines = checksumText.split(/\r?\n/);
  for (const line of lines) {
    const trimmedLine = line.trim();
    if (trimmedLine === '') {
      continue;
    }
    const parts = trimmedLine.split(/\s+/);
    const hash = parts[0];
    // Some tools prefix the file name with "*" to mean "binary mode".
    const listedFileName = parts[parts.length - 1].replace(/^\*/, '');
    if (listedFileName === fileName) {
      return hash.toLowerCase();
    }
  }
  throw new Error(`Checksum file does not list ${fileName}`);
}

// Parses PowerShell Get-FileHash output, which contains a line like "Hash : ABC123...".
function findHashInPowerShellOutput(checksumText) {
  const match = checksumText.match(/Hash\s*:\s*([0-9a-fA-F]{64})/);
  if (match === null) {
    throw new Error('Checksum file has no "Hash : <sha256>" line');
  }
  return match[1].toLowerCase();
}

async function fetchExpectedHash(source) {
  const checksumText = await downloadText(source.checksumUrl);
  if (source.checksumFormat === 'sha256sums') {
    return findHashInSha256SumsFile(checksumText, source.downloadFileName);
  }
  if (source.checksumFormat === 'powershell') {
    return findHashInPowerShellOutput(checksumText);
  }
  throw new Error(`Unknown checksum format "${source.checksumFormat}" for ${source.label}`);
}

// ---------------------------------------------------------------------------
// Downloading
// ---------------------------------------------------------------------------

// A pass-through stream that computes the SHA-256 and prints progress every 10%.
function createHashingProgressStream(totalBytes, label) {
  const hash = createHash('sha256');
  let receivedBytes = 0;
  let lastReportedTenth = 0;

  const stream = new Transform({
    transform(chunk, encoding, callback) {
      hash.update(chunk);
      receivedBytes += chunk.length;

      if (totalBytes > 0) {
        const currentTenth = Math.floor((receivedBytes / totalBytes) * 10);
        if (currentTenth > lastReportedTenth) {
          lastReportedTenth = currentTenth;
          const receivedMegabytes = (receivedBytes / 1024 / 1024).toFixed(1);
          console.log(`    ${label}: ${currentTenth * 10}% (${receivedMegabytes} MB)`);
        }
      }
      callback(null, chunk);
    },
  });

  stream.getHexDigest = () => hash.digest('hex');
  return stream;
}

// Downloads a URL to a file and returns the file's SHA-256 (lowercase hex).
async function downloadFile(url, destinationPath, label) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not download ${url}: HTTP ${response.status} ${response.statusText}`);
  }
  if (response.body === null) {
    throw new Error(`Download of ${url} returned an empty body`);
  }

  const contentLengthHeader = response.headers.get('content-length');
  const totalBytes = Number(contentLengthHeader) || 0;

  const hashingStream = createHashingProgressStream(totalBytes, label);
  const fileStream = createWriteStream(destinationPath);
  const bodyStream = Readable.fromWeb(response.body);

  await pipeline(bodyStream, hashingStream, fileStream);
  return hashingStream.getHexDigest();
}

// ---------------------------------------------------------------------------
// Extracting and installing
// ---------------------------------------------------------------------------

// Runs a program and resolves with its stdout. Rejects on a non-zero exit code.
function runProgram(programPath, programArguments) {
  return new Promise((resolve, reject) => {
    const child = spawn(programPath, programArguments, { windowsHide: true });
    let standardOutput = '';
    let standardError = '';

    child.stdout.on('data', (data) => {
      standardOutput += data.toString();
    });
    child.stderr.on('data', (data) => {
      standardError += data.toString();
    });
    child.on('error', (error) => {
      reject(new Error(`Could not start ${programPath}: ${error.message}`));
    });
    child.on('close', (exitCode) => {
      if (exitCode === 0) {
        resolve(standardOutput);
      } else {
        reject(new Error(`${programPath} exited with code ${exitCode}: ${standardError.trim()}`));
      }
    });
  });
}

// Windows 10 and 11 ship bsdtar as C:\Windows\System32\tar.exe, which can read zip files.
// We call it by full path so Git Bash's GNU tar (which cannot read zips) is never picked up.
async function extractZip(zipPath, destinationDirectory) {
  const windowsDirectory = process.env.SystemRoot || 'C:\\Windows';
  const windowsTarPath = path.join(windowsDirectory, 'System32', 'tar.exe');
  if (!existsSync(windowsTarPath)) {
    throw new Error(`Windows tar.exe not found at ${windowsTarPath}; cannot extract ${zipPath}`);
  }
  await mkdir(destinationDirectory, { recursive: true });
  await runProgram(windowsTarPath, ['-xf', zipPath, '-C', destinationDirectory]);
}

// Searches a folder tree for a file with the given name (archives nest exes in subfolders).
async function findFileRecursively(directory, fileName) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === fileName.toLowerCase()) {
      return entryPath;
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const foundPath = await findFileRecursively(path.join(directory, entry.name), fileName);
      if (foundPath !== null) {
        return foundPath;
      }
    }
  }
  return null;
}

function allOutputsExist(source) {
  for (const outputName of source.outputs) {
    const outputPath = path.join(binDirectory, outputName);
    if (!existsSync(outputPath)) {
      return false;
    }
  }
  return true;
}

async function installSource(source, workDirectory) {
  console.log(`\n[${source.label}]`);
  console.log(`  Checksum: ${source.checksumUrl}`);
  const expectedHash = await fetchExpectedHash(source);

  console.log(`  Download: ${source.downloadUrl}`);
  const downloadPath = path.join(workDirectory, source.downloadFileName);
  const actualHash = await downloadFile(source.downloadUrl, downloadPath, source.label);

  if (actualHash !== expectedHash) {
    throw new Error(
      `Checksum mismatch for ${source.downloadFileName}\n` +
        `  expected ${expectedHash}\n` +
        `  actual   ${actualHash}\n` +
        '  The release may have changed during the download; run the script again.',
    );
  }
  console.log('  Checksum OK');

  let searchDirectory = workDirectory;
  if (source.isZipArchive) {
    searchDirectory = path.join(workDirectory, `${source.downloadFileName}-extracted`);
    console.log('  Extracting…');
    await extractZip(downloadPath, searchDirectory);
  }

  for (const outputName of source.outputs) {
    const foundPath = await findFileRecursively(searchDirectory, outputName);
    if (foundPath === null) {
      throw new Error(`${outputName} was not found inside ${source.downloadFileName}`);
    }
    const destinationPath = path.join(binDirectory, outputName);
    await copyFile(foundPath, destinationPath);
    console.log(`  Installed ${destinationPath}`);
  }
}

// ---------------------------------------------------------------------------
// Version report
// ---------------------------------------------------------------------------

async function readInstalledVersion(source) {
  const programPath = path.join(binDirectory, source.outputs[0]);
  const output = await runProgram(programPath, source.versionArguments);
  const firstLine = output.split(/\r?\n/)[0].trim();
  return firstLine;
}

async function writeVersionsFile() {
  const versions = { fetchedAt: new Date().toISOString() };
  for (const source of BINARY_SOURCES) {
    versions[source.label] = await readInstalledVersion(source);
  }
  const versionsPath = path.join(binDirectory, 'versions.json');
  await writeFile(versionsPath, JSON.stringify(versions, null, 2) + '\n');

  console.log('\nInstalled versions:');
  for (const source of BINARY_SOURCES) {
    console.log(`  ${source.label}: ${versions[source.label]}`);
  }
  console.log(`(saved to ${versionsPath})`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  if (process.platform !== 'win32') {
    throw new Error('fetch-binaries only supports Windows: it downloads .exe builds.');
  }

  const forceRedownload = process.argv.includes('--force');
  await mkdir(binDirectory, { recursive: true });

  // Downloads go to a temporary folder that is deleted afterwards, even on failure.
  const workDirectory = await mkdtemp(path.join(os.tmpdir(), 'nicplayer-binaries-'));
  try {
    for (const source of BINARY_SOURCES) {
      const alreadyInstalled = allOutputsExist(source);
      if (alreadyInstalled && !forceRedownload) {
        console.log(`\n[${source.label}] already present, skipping (use --force to re-download)`);
        continue;
      }
      await installSource(source, workDirectory);
    }
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }

  await writeVersionsFile();
}

try {
  await main();
} catch (error) {
  console.error(`\nfetch-binaries failed: ${error.message}`);
  process.exitCode = 1;
}
