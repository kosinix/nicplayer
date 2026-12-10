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

---

## Phase 2: Desktop UI and player (completed 2026-12-10)

**Goal:** the download screen from the mockup, library, playback, tag editing, manual playlists.

**Result, checked in the running app** (Electron 45.7.0, a throwaway data folder, driven through the
Chrome DevTools Protocol, with screenshots of every screen):

| Check | Result |
|---|---|
| Download screen matches the mockup | ✅ URL box, format select, 4 option checkboxes, video card, queue, "Recently added", status bar |
| Ctrl+V outside a text box | ✅ opens Download, fills the link, fetches info; "Rick Astley - … (Official Video) (4K Remaster)" → Artist "Rick Astley", Title "Never Gonna Give You Up (4K Remaster)" |
| Edited title is used | ✅ the MP3's tags have the edited title (ffprobe) |
| Art checkboxes | ✅ all on: 720×720 embedded + JPG; crop off: 480×360 embedded + JPG; embed off + JPG off: no cover, no JPG |
| Queue: progress, Retry, Clear finished | ✅ (two jobs first failed with YouTube's "confirm you're not a bot" check, then Retry downloaded them) |
| Playback and seeking | ✅ `<audio>` requests `bytes=0-` → **206**; seeking requests `bytes=5603328-` → **206** with the correct `Content-Range` |
| Edit title/artist of the song that is **playing** | ✅ file rewritten, new SHA-256 and `updated_at`, cover kept, playback continued, player bar updated |
| Delete the song that is **playing** | ✅ MP3 + JPG moved to the Recycle Bin, row soft-deleted, removed from its playlist, player moved to the next song |
| Playlists | ✅ create (from "Add to playlist → New playlist…"), add, duplicate skipped, move up/down, rename, remove, Play |
| Settings | ✅ library folder shown, "downloads at once" validated (0 refused, 2 saved; queue summary followed) |
| Space key | ✅ play/pause when no button or text box has focus |

`npm test --workspace desktop`: **81 tests, all passing** (27 from Phase 1, 54 new).

### Installed

| What | Version | Where | How |
|---|---|---|---|
| Inter font (`InterVariable.woff2` + OFL licence) | 4.1 (latest release, 2024-11-16) | `desktop/src/renderer/fonts/` | Downloaded `Inter-4.1.zip` from the official [rsms/inter](https://github.com/rsms/inter/releases/tag/v4.1) GitHub release and extracted the two files. SHA-256 of the zip: `9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e`. GitHub shows no publisher checksum for this release, so it could not be compared. |

No npm packages were added. Nothing was installed globally.

### What was built

```
desktop/src/main/
  main.js                        + media protocol, services; NICPLAYER_USER_DATA_DIR (tests only)
  ipc.js                         + 19 channels (tracks, playlists, settings, jobs)
  media/byte-range.js            HTTP Range parsing (pure; Phase 3's LAN server can reuse it)
  media/media-request.js         nicplayer-media:// URL -> file, with the safety checks (pure)
  media/media-protocol.js        registerSchemesAsPrivileged + protocol.handle, 200/206/416 responses
  library/library-service.js     tag editing (ffmpeg, re-hash) and delete (Recycle Bin + soft delete)
  playlists/playlist-order.js    add/remove/move on a list of track IDs (pure)
  playlists/playlist-service.js  playlist rules (names, duplicates, deleted tracks)
  settings/settings-service.js   library folder and max concurrent jobs, with validation
  database/repositories.js       + playlists repository; tracks.updateTags/softDelete/getTotals; jobs.deleteFinished/deleteById
  jobs/download-queue.js         + art options per job; clearFinished(); dismiss()
  ytdlp/download-audio.js        + buildAlbumArtArguments() for the 3 art checkboxes
desktop/src/preload/preload.cjs  window.nicplayer: new calls, plus a `playlists` group
desktop/src/renderer/
  index.html                     shell + stricter CSP (no 'unsafe-inline')
  css/app.css                    all styles (mockup colours, Inter)
  fonts/                         InterVariable.woff2, Inter-LICENSE.txt
  js/app.js                      entry: builds everything, navigation, Ctrl+V, Space
  js/player.js, play-queue.js    <audio> + queue (shuffle, repeat off/all/one, play next), Media Session
  js/player-bar.js, sidebar.js, status-bar.js
  js/views/                      download, library, playlists, settings, phone-sync (placeholder)
  js/track-actions.js, track-components.js, dialogs.js, popup-menu.js, toast.js,
  js/library-store.js, dom.js, icons.js, format.js
desktop/tests/                   + byte-range, media-request, playlists, library-service,
                                   settings-and-options (includes a preload/ipc channel-name check),
                                   play-queue
```
The Phase 1 test page (`src/renderer/index.js`) was removed.

**New preload calls:** `dismissJob`, `clearFinishedJobs`, `updateTrackTags(id, {title, artist})`,
`deleteTrack(id)`, `getLibraryStats()`, `playlists.{list, get, create, rename, delete, addTracks,
removeTrackAt, moveTrack}`, `getSettings()`, `chooseLibraryDirectory()`, `setMaxConcurrentJobs(n)`.
`enqueueDownload` options gained `embedArt`, `cropArtToSquare`, `saveArtAsJpg` (default true).

### Decisions made during Phase 2 (approved by the owner)

- **UI:** plain ES modules, no framework, no bundler. Each screen is created once and hidden/shown.
- **Local media:** custom scheme `nicplayer-media://track/<id>/audio|art`, privileged as
  `standard, secure, stream, supportFetchAPI`. The renderer only chooses a video ID; the path comes from
  the database and its file name must be exactly `<id>.mp3` / `<id>.jpg`. (The proposal said "inside the
  library folder"; that check was dropped because tracks keep their old paths after the library folder
  changes. The file-name check plus database lookup is the safety rule.)
- **Delete:** soft delete in the database, MP3 + JPG to the Recycle Bin (`shell.trashItem`), song removed
  from playlists (the playlist's `updated_at` moves forward, so the phone will notice).
- **Inter:** shipped inside the app (variable woff2), no CDN.
- **Clear finished** removes `done` and `cancelled` jobs; failed ones stay until retried or removed (✕).
- **Changing the library folder** only affects new downloads, and is refused while downloads run.
- **Max concurrent jobs:** 1–10.
- **Reordering playlists:** up/down arrow buttons (keyboard-friendly), not drag and drop.
- **Footer:** phone, LAN and QR items are placeholders until Phase 3.

### Things found while testing

1. **`fetch()` cannot read `nicplayer-media://` from the page**, by design: the CSP's `connect-src` falls back
   to `'self'`, and the `file://` page is a different origin. `<audio>` and `<img>` are not affected
   (they use `media-src` / `img-src`). Range behaviour was therefore verified on the real `<audio>`
   requests through the DevTools Network domain.

### Verified facts (useful later)

- `protocol.handle` in Electron 45 returns a web `Response`; `Readable.toWeb(createReadStream(path, {start, end}))`
  works as the body. `stream: true` is what lets `<audio>` seek.
- On Windows, ffmpeg's `.partial` + `rename` over an MP3 that `<audio>` is streaming works, and
  `shell.trashItem` can move a file that is being streamed (both tried in the running app).
- `<dialog>` + `showModal()` gives focus trapping and Escape for free in Electron 45.

### Known issues (not fixed)

- **yt-dlp error text is decoded wrongly** when it has non-ASCII characters: YouTube's "you’re" shows as
  `you�re` (yt-dlp writes stderr in the Windows code page, we read UTF-8). Phase 1 code; cosmetic. A fix to
  try: `PYTHONIOENCODING=utf-8` in yt-dlp's environment, then check that `--print` / `-J` output is unchanged.
- **YouTube's bot check** ("Sign in to confirm you're not a bot") appeared when 3 downloads started at once.
  Retrying a minute later worked. If it becomes frequent, consider a lower default concurrency or
  `--cookies-from-browser` (owner's decision).
