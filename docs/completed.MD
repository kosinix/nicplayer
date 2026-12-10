# Completed work

A log of finished phases: what was built, what was installed, and what was verified.
The brief for upcoming work is [handoff.md](handoff.md).

---

## Phase 1: Desktop core (completed 2026-12-10)

**Goal:** binaries script, yt-dlp runner, download queue, SQLite library.

**Acceptance criteria (from the brief), all verified:**

| Criterion | Result |
|---|---|
| A YouTube link produces an MP3 with correct tags | ✅ Title/Artist written as entered, including non-ASCII (`GANGNAM STYLE(강남스타일) M/V`) |
| Embedded square album art | ✅ `attached_pic` stream, 720×720 (360×360 for old 4:3 videos) |
| Separate square JPG | ✅ `<id>.jpg` next to `<id>.mp3`, same dimensions |
| Live progress | ✅ Percent, speed and ETA twice a second; stages waiting → downloading → converting → done |
| 3 links queued at once all finish | ✅ 3 ran in parallel (never more), all reached `done` |

Verified with real downloads of 4 videos through the real queue code (a Node script driving
`DownloadQueue` with a throwaway database and library folder), then by inspecting each file with ffprobe.
The Electron app starts and creates its database. The Phase 1 test page (paste a link, watch progress)
is ready for a hands-on check with `npm start`.

### Installed

Nothing was installed globally. Everything is inside the repository.

| What | Version | Where | How |
|---|---|---|---|
| electron (dev dependency) | 45.7.0 (Node 24.23.0, Chrome 156) | `node_modules/electron` | `npm install` |
| Electron runtime | 45.7.0, 358 MB | `node_modules/electron/dist` | Downloaded on first use (`npx electron --version`), **not** during `npm install` |
| better-sqlite3 | 13.2.0 (SQLite 3.54.1) | `node_modules/better-sqlite3` | `npm install`. It ships a Node-API prebuild, so **no** `@electron/rebuild` and no Visual Studio Build Tools were needed |
| yt-dlp.exe | 2026.12.06 | `desktop/bin` | `npm run fetch-binaries` |
| ffmpeg.exe + ffprobe.exe | N-129784 (2026-12-10), from yt-dlp/FFmpeg-Builds | `desktop/bin` | `npm run fetch-binaries` |
| deno.exe | 2.9.9 | `desktop/bin` | `npm run fetch-binaries` |

Already on the machine and used as is: Node 22.18.0, npm 11.8.0, git 2.53.0, Windows' built-in
`C:\Windows\System32\tar.exe` (used to extract zips).

### What was built

```
package.json                     npm workspaces: desktop, shared
.gitignore                       node_modules, desktop/bin/* (keeps .gitkeep)
desktop/
  package.json                   scripts: start, test, fetch-binaries, fetch-binaries:force
  scripts/fetch-binaries.js      downloads the 4 binaries, verifies SHA-256, writes bin/versions.json
  src/main/
    main.js                      startup: checks binaries, opens DB, starts queue, opens window
    binaries.js                  absolute paths to the bundled exes, missing-binary check
    process-utils.js             runProcess(), killProcessTree() (taskkill /T /F), stderr summary
    hash-file.js                 streaming SHA-256 of a file
    ipc.js                       IPC handlers; every one returns { ok, ... } or { ok: false, error }
    database/open-database.js    better-sqlite3, WAL, full schema from the brief (user_version = 1)
    database/repositories.js     settings, jobs, tracks data access
    ytdlp/youtube-url.js         validates YouTube links, canonical URL, rejects other sites
    ytdlp/title-parser.js        "Artist - Title" split, strips (Official Video) etc.
    ytdlp/output-lines.js        progress templates + parser for yt-dlp output lines
    ytdlp/common-arguments.js    --ffmpeg-location, --js-runtimes deno:<abs path>, --ignore-config
    ytdlp/fetch-info.js          yt-dlp -J --no-playlist
    ytdlp/download-audio.js      one yt-dlp process per job, progress, cancel
    ytdlp/version.js             yt-dlp --version / --update
    ffmpeg/write-tags.js         writes Title/Artist with ffmpeg -c copy (no re-encode)
    jobs/download-queue.js       DownloadQueue: concurrency limit, persistence, cancel, retry
  src/preload/preload.cjs        window.nicplayer API (CommonJS; see notes)
  src/renderer/index.html, index.js   Phase 1 test page (not the final design)
  tests/                         27 tests (node --test), all passing
pwa/.gitkeep, shared/package.json    placeholders for later phases
```

**Preload API (`window.nicplayer`):** `fetchInfo(url, {splitArtistTitle})`,
`enqueueDownload(url, {title, artist, splitArtistTitle})`, `cancelJob(id)`, `retryJob(id)`,
`listJobs()`, `listTracks()`, `getYtDlpVersion()`, `updateYtDlp()`, `onJobProgress(cb)`,
`onTrackAdded(cb)`. The `on*` functions return an unsubscribe function.

### Decisions made during Phase 1 (approved by the owner)

- **Writing Title/Artist:** one ffmpeg pass, `-map 0 -c copy -metadata title=… -metadata artist=… -id3v2_version 3`.
  It doesn't re-encode, keeps the cover, and adds no npm dependency. `node-id3` was not used.
- **Library folder:** `Music\nicplayer` (`app.getPath('music')`), stored in setting `library_directory`.
- **Database:** `%APPDATA%\nicplayer-desktop\library.db`.
- **Concurrency:** setting `max_concurrent_jobs`, default 3.
- **SQLite:** better-sqlite3, because `node:sqlite` is still "1.2 Release candidate" in Node 24.
- **ffmpeg source:** yt-dlp/FFmpeg-Builds `ffmpeg-master-latest-win64-gpl.zip`, the build the yt-dlp README recommends.

### Problems found and fixed

1. **App hung with no window (ESM main).** A top-level `await app.whenReady()` in an ES module main
   file never resolves: Electron waits for the entry module, including its top-level awaits, to finish
   before it emits `ready`. Fixed with `app.whenReady().then(...)`. Reproduced with minimal CJS and ESM test apps.
2. **The same job could start twice.** `startWaitingJobs()` could pick up a job that had just started but
   was still `waiting` in the database. The two yt-dlp processes then shared one work folder and deleted
   each other's files (ffmpeg "Invalid argument", missing art). Fixed by skipping jobs already in
   `runningJobs`. A regression test fails without the fix.
3. **`--no-colors` is deprecated** in current yt-dlp. Replaced with `--color never`.

### Verified facts about the tools (useful later)

- `--print` implies `--quiet`, so `--progress` is required to keep progress lines.
- **Post-processor progress (`postprocess:` template) is written to stderr**, download progress to stdout.
  Both streams are parsed for `NIC-` marker lines; only unmarked stderr lines are treated as warnings/errors.
- `--print "after_move:NIC-META|%(.{id,title,uploader,duration,webpage_url})j"` gives authoritative metadata as JSON.
- `-J` output escapes non-ASCII (`\uXXXX`), so the Windows code page (cp1252) does not corrupt titles.
- `--js-runtimes deno:<path>` must be an **absolute** path. With a relative path, yt-dlp warns
  "No supported JavaScript runtime could be found".
- The standalone yt-dlp.exe bundles `yt_dlp_ejs` (0.9.0), so `--remote-components` is not needed.
- Square crop: `--ppa "ThumbnailsConvertor+FFmpeg_o:-c:v mjpeg -vf crop=\"'min(iw,ih)':'min(iw,ih)'\""`.
  ThumbnailsConvertor runs before EmbedThumbnail, so both the embedded cover and the JPG are square.
- npm workspaces put `electron.exe` in the **root** `node_modules`. Start the app with `npm start`.
- Sandboxed preloads cannot be ES modules, so the preload is `preload.cjs` and repeats the channel names
  from `src/main/ipc.js`.

### How to run

```
npm install                # once
npm run fetch-binaries     # once; add -- --force to refresh
npm start                  # the app
npm test --workspace desktop
```

### Not done in Phase 1 (by design)

- Real UI from the mockup (Phase 2). The current page is a test harness.
- No git commit yet: the repository has no commits so far.
