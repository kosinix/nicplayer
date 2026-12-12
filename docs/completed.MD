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

---

## Phase 3: LAN server and pairing (completed 2026-12-11)

**Goal:** the LAN API for the phone: endpoints, device auth, CORS, firewall rule, pairing QR code.

**Acceptance criterion, verified in the running app** (Electron 45.7.0, throwaway data folder, real download
of `9bZkp7q19f0`, then `curl` to the LAN address `192.168.68.104:8787`):

| Check | Result |
|---|---|
| `curl` with a device key fetches the manifest | ✅ 200, the track with its Korean title intact, `playlists`, `neighbors: {}` |
| `curl` fetches an MP3 with a Range request | ✅ `Range: bytes=1000-1999` → **206**, `Content-Range: bytes 1000-1999/7630347`, the 1000 bytes match the file on disk |
| Whole MP3 | ✅ 200, SHA-256 of the download equals the manifest's `sha256` |
| Pairing | ✅ token from the app → `POST /pair` 200; same token again → 403 "already used" |
| No key / unpaired key | ✅ 401 with a clear message; unpairing in the app stops the key at once |
| CORS | ✅ preflight from `https://kosinix.github.io` → 204 with the allow headers; from another site → 403 |
| `POST /playlists`, `POST /events` | ✅ phone playlist created (`origin = 'phone'`, unknown song dropped), event stored |
| UI | ✅ status bar shows the phone and "last seen", LAN address; QR dialog closes itself with "Paired with …" when the phone pairs; Phone sync screen (screenshots checked) |

`npm test --workspace desktop`: **130 tests, all passing** (81 before, 49 new: the server is started on a
free port and called over HTTP for every route, plus the pure helpers).

**Not verified yet (needs the owner):** adding the firewall rule (UAC prompt; click "Add firewall rule" on
the Phone sync screen) and a request from a real phone over Wi-Fi. Both come naturally with Phase 4. The
firewall *check* was run for real (no rule yet → "missing"); the requests above came from the same computer,
which Windows Firewall does not filter.

### Installed

| What | Version | Where | How |
|---|---|---|---|
| qrcode-generator | 2.0.4, pinned exactly (MIT, no dependencies) | `node_modules/qrcode-generator`, `desktop/package.json` | `cd desktop && npm install qrcode-generator@2.0.4 --save-exact` |

`npm install … --workspace desktop` from the root failed with npm's "Cannot read properties of null
(reading 'location')"; installing from inside `desktop/` works and updates the root lockfile.
Nothing was installed globally.

### What was built

```
desktop/src/main/lan/
  lan-server.js            node:http server: routes, auth, JSON bodies (1 MB max), Range/HEAD file serving
  cors.js                  allowed origin from the PWA URL, preflight answers (pure)
  device-auth.js           device keys (32 bytes, SHA-256 hash stored), Bearer parsing, pairing token store
  manifest.js              GET /manifest (deleted tracks/playlists included, no file paths)
  phone-changes.js         POST /events and POST /playlists: validation and the conflict rule
  network-address.js       LAN address choice (private IPv4, skips vEthernet/WSL/VPN, prefers Wi-Fi/Ethernet)
  firewall.js              check (no admin) and add (elevated PowerShell, one UAC prompt) the rule
  pairing-qr.js            pairing link + QR code as an SVG data: URL
  phone-sync-service.js    settings (port, address override, PWA URL), status, pairing codes, unpair
desktop/src/main/database/repositories.js   + devices, play events; tracks.listAll, playlists.listAll/applyPhoneVersion
desktop/src/main/main.js, ipc.js            server starts with the app, stops on quit; 7 phone:* channels + phone:changed event
desktop/src/preload/preload.cjs             window.nicplayer.phone.{getStatus, createPairingCode, unpairDevice,
                                            setLanSettings, retryServer, checkFirewall, addFirewallRule}, onPhoneChanged
desktop/src/renderer/js/
  phone-status-store.js    shared status for the status bar and the Phone sync screen (reloads on phone activity, every minute)
  pairing-dialog.js        QR code, 5-minute countdown, "New code", closes after pairing
  status-bar.js            real phone / LAN items, QR button
  views/phone-sync-view.js server state + Retry, paired phones + Unpair, firewall, connection settings
desktop/tests/  lan-server.test.js, lan-helpers.test.js, phone-sync-service.test.js
```

### The API as built (for the PWA in Phase 4)

All responses except files are JSON; errors are `{ "error": "<readable message>" }`.

| Route | Auth | Request | Response |
|---|---|---|---|
| `POST /pair` | none | `{ token, deviceName }` (name 1–100 chars) | `{ deviceId, deviceKey }`; 403 for unknown/expired/used token |
| `GET /manifest` | Bearer | | `{ serverTime, tracks:[{id,title,artist,durationSec,sha256,size,hasArt,updatedAt,deletedAt}], playlists:[{id,name,origin,trackIds,updatedAt,deletedAt}], neighbors:{} }` |
| `GET\|HEAD /tracks/:id/audio` | Bearer | optional `Range: bytes=…` | 200 / 206 / 416, `audio/mpeg` |
| `GET\|HEAD /tracks/:id/art` | Bearer | | `image/jpeg`; 404 when `hasArt` is false |
| `POST /events` | Bearer | `{ events:[{trackId, event: play\|skip\|complete\|like, at}] }`, max 1000 | `{ acceptedCount }` |
| `POST /playlists` | Bearer | `{ playlists:[{id (UUID), name, trackIds, updatedAt, deletedAt, origin?: phone\|radio}] }`, max 500 | `{ results:[{id, outcome, droppedTrackCount}] }` |

- `hasArt` was added to the manifest (not in the brief) so the phone knows whether to ask for the art.
- POST bodies need `Content-Type: application/json` (415 otherwise; 413 over 1 MB; 400 for invalid JSON).
- One invalid item refuses the whole batch with a message naming it (`events[1].event must be …`); nothing is stored.
- `outcome`: `created`, `updated`, `deleted`, `kept-computer-version`, `ignored-unknown-deleted`.
- 401 responses carry `WWW-Authenticate: Bearer`. CORS headers are on every response to the PWA origin,
  errors included; `Content-Range`, `Content-Length`, `Accept-Ranges` are exposed to the page.
- Pairing link: `https://kosinix.github.io/nicplayer/?host=192.168.68.104%3A8787&t=<token>` (`URL`
  encodes the colon; `URLSearchParams.get('host')` gives `192.168.68.104:8787` back).

### Decisions made during Phase 3 (approved by the owner)

- **HTTP server:** plain `node:http`, no framework.
- **QR code:** `qrcode-generator` 2.0.4 (the `qrcode` package pulls in `yargs` and `pngjs`). Rendered as
  SVG in the main process and shown as a `data:` image (already allowed by the CSP).
- **Firewall:** rule `nicplayer LAN server`, inbound TCP on the server port, **Private profile only**, tied to
  the port (not to `electron.exe`, whose path changes when packaged). Added from the app with one UAC prompt;
  the PowerShell command is also shown to run by hand. Changing the port asks to add the rule again.
- **PWA URL:** `https://kosinix.github.io/nicplayer/` (setting `pwa_url`, editable on the Phone sync screen).
  CORS allows exactly its origin `https://kosinix.github.io`. Requests without `Origin` (curl) are allowed
  but still need a key; requests from any other origin get 403.
- **Settings:** `lan_port` (default 8787, 1024–65535), `lan_address_override` ('' = automatic), `pwa_url`.
- **Device keys:** 32 random bytes (base64url). Only the SHA-256 hash is stored; a request is matched by
  looking up the hash of the key it sends (so the key is never compared byte by byte). Unpair = delete the row.
- **Pairing tokens:** in memory, 16 random bytes, single-use, 5 minutes; used tokens are remembered until
  they expire so a second use says "already used".
- **"Last seen"** is written at most once a minute per phone (not on every range request).
- **Playlist conflicts:** the newer `updatedAt` wins. When the phone wins, the desktop stores its own current
  time as `updated_at`, so desktop timestamps only move forward. Songs the desktop does not have (or deleted)
  are dropped, as are repeats. A newer phone version also brings back a playlist deleted on the desktop.
- **Events** for tracks the desktop no longer has are kept (history; `play_events` has no foreign key).
- **yt-dlp encoding fix:** `--encoding utf-8` added to every yt-dlp call (see below).

### Problems found and fixed

1. **yt-dlp text with non-ASCII characters was garbled** (`you�re`, a known Phase 2 issue). Tested with a real
   video: `PYTHONIOENCODING=utf-8` and `PYTHONUTF8=1` have **no effect** on the standalone yt-dlp.exe; only
   yt-dlp's own `--encoding utf-8` (marked "experimental" in `--help`) makes stdout/stderr UTF-8. Added to
   `ytdlp/common-arguments.js`. Re-checked: a real download still reports 13 progress updates, the converting
   stage and the metadata line, with no warnings; Korean titles arrive intact.

### Verified facts (useful later)

- **Local Network Access** (WICG spec, checked 2026-12): access is gated by a **permission**, not by
  preflight headers. Permission names: `"local-network"` (and `"loopback-network"`; the older
  `"local-network-access"` is accepted by Chromium as an alias). Requests to private IP literals are exempt
  from mixed-content blocking; `targetAddressSpace: "local"` is the explicit form. **Service workers are not
  covered**: their local network requests fail, so sync must run from the page. The server still answers
  `Access-Control-Request-Private-Network` with `Access-Control-Allow-Private-Network: true` (harmless).
- `Get-NetFirewallRule` / `Get-NetFirewallApplicationFilter` work without admin rights (about 2 s per call).
  `-Program` matching ignores case. `ConvertTo-Json` turns a one-item list into a plain object.
- `Start-Process -Verb RunAs` throws when the UAC prompt is declined; the launcher turns that into exit code 1223.
- `npm start` + `taskkill` of the npm/npx process can leave `electron.exe` running; stop it by its PID (`/T`).
- This laptop: Wi-Fi `192.168.68.104` on a network Windows marks **Private**; a WSL/Hyper-V adapter
  `172.26.32.1` is skipped by the address chooser. Existing `electron.exe` firewall rules belong to another
  project (`hris-connect-gui`) and do not affect this one.

### Known issues (not fixed)

- **YouTube's bot check** with parallel downloads (carried over from Phase 2), unchanged.
- **Phone and desktop clocks** are compared for playlist conflicts. The manifest has `serverTime` so the PWA
  can correct its clock offset (Phase 5).

---

## Phase 4: PWA shell (completed 2026-12-11)

**Goal:** the installable phone app on GitHub Pages: pairing from the QR link, OPFS storage, and a player
with lock-screen controls.

**Status:** verified end to end on this computer (below), then on the owner's Android phone: install, pairing by
QR code, Local Network Access prompt, playback and lock-screen controls all passed (2026-12-11).
On the phone, the Sync screen showed the permission name **`"local-network"`** (the first name the app tries),
and the **album art appears on the lock screen** (the `data:` URL approach works on Android).

**Proposed acceptance criterion (owner OK'd the plan):** the PWA is deployed to `https://kosinix.github.io/nicplayer/`,
installs from Android Chrome, pairs by scanning the desktop's QR code, downloads at least one track into OPFS
and plays it offline with lock-screen controls.

| Check (desktop Chrome 158, page at the real origin `https://kosinix.github.io`, real desktop app) | Result |
|---|---|
| Service worker installs, app shell cached | ✅ `nicplayer-shell-v1`, 34 entries; the page is controlled |
| Pairing link | ✅ `?host=192.168.68.104%3A8787&t=…` shows "Pair this phone"; the token is removed from the address at once |
| `POST /pair` from the page (CORS preflight from `https://kosinix.github.io`) | ✅ paired; the app went on to fetch the manifest without another tap |
| Download into OPFS | ✅ `tracks/odH09ua1CeE.mp3` (8,857,916 bytes, SHA-256 equal to the manifest's) + `art/odH09ua1CeE.jpg`; no `.partial` left |
| Playback | ✅ `<audio>` plays a `blob:` URL from OPFS; Media Session: title, artist, artwork `720x720` (data: URL), `playbackState` "playing" |
| **Offline** | ✅ desktop app **and** the web server stopped, page reloaded: opens from the service worker, the song plays from OPFS |
| Computer unreachable | ✅ Sync shows "Could not reach the computer at … same Wi-Fi" plus the re-pair hint |
| Screens | ✅ screenshots of Pair, Sync, Library + mini player, Now playing checked |

`npm run test:pwa`: **18 tests, all passing** (pairing link, clock offset, SHA-256, track records, and a check
that the service worker's file list matches `pwa/`). `npm test --workspace desktop`: 130, unchanged, all passing.

**Not verifiable on this computer** (the local page was served from 127.0.0.1, so Chrome treated it as
"loopback" and never needed the Local Network Access prompt): the LNA prompt itself, the denied state,
the Android lock screen, installing. These are the real-phone check.

### How it was tested (repeatable)
1. Desktop app on a throwaway data folder with a debugging port:
   `NICPLAYER_USER_DATA_DIR=<empty folder>` + `electron . --remote-debugging-port=9223`; one row added to its
   `tracks` table pointing at an MP3 already in `Music\nicplayer` (file untouched).
2. `pwa/` served over HTTPS on `127.0.0.1:5443` with a throwaway self-signed certificate (Git's `openssl`).
3. Chrome with a separate profile: `--host-resolver-rules="MAP kosinix.github.io:443 127.0.0.1:5443"
   --ignore-certificate-errors`, so the page has the real `https://kosinix.github.io` origin and the
   desktop's CORS check passes unchanged. Service workers work with these flags.
4. Pairing code from the desktop's DevTools (`window.nicplayer.phone.createPairingCode()`), everything else by
   clicking through the page over the DevTools protocol.

### Installed

Nothing. No npm packages, nothing global. The icons were rendered with the Electron already installed;
the Inter font files were copied from `desktop/src/renderer/fonts/`.

### What was built

```
.github/workflows/pages.yml     deploys pwa/ only, on pushes to master touching pwa/ (or by hand)
scripts/serve-pwa.js            npm run serve-pwa: pwa/ at http://localhost:5173/nicplayer/ (screens only)
desktop/scripts/render-pwa-icons.js   npm run render-pwa-icons (in desktop/): SVG -> PNG with Electron (Phase 8: renamed render-icons.js)
tests/pwa/                      npm run test:pwa (node --test)
pwa/
  index.html                    shell + CSP (connect-src 'self' http: for the LAN)
  manifest.webmanifest          standalone, dark, icons 192/512 + maskable 192/512, id/scope/start_url "./"
  sw.js                         app-shell cache only (stale-while-revalidate), never LAN or music
  css/app.css, fonts/, icons/   icon.svg, icon-maskable.svg and their PNGs
  js/app.js                     entry: screens, tabs, pairing link, service worker
  js/pairing-link.js            reads ?host=&t= (private IPv4 or .local only)
  js/desktop-client.js          fetch() to the desktop: targetAddressSpace "local", Bearer key, error kinds
  js/local-network-permission.js  permissions.query "local-network", falls back to "local-network-access"
  js/database.js                IndexedDB (no library): settings, tracks, pendingEvents
  js/track-files.js, sha256.js  OPFS tracks/<id>.mp3, art/<id>.jpg; temp name -> hash check -> move()
  js/library-records.js         manifest merge, what to download, search (pure)
  js/library-store.js           state + IndexedDB; pairing a different computer clears the old songs
  js/sync-service.js            pair, check computer (manifest + clock offset), download songs one by one
  js/clock-offset.js            serverTime vs phone clock (middle of the request window)
  js/player.js                  <audio> + PlayQueue + Media Session (play/pause/next/previous/seek)
  js/art-urls.js                object URLs for <img>, data: URL + size for the lock screen
  js/ui-parts.js                artwork, toast, song options sheet
  js/views/                     library, playlists (placeholder), sync, pairing/welcome/permission help,
                                mini player, now playing
  js/dom.js, icons.js, play-queue.js   copies of the desktop's (see "Decisions")
```

### Decisions made during Phase 4 (approved by the owner)

- **No bundler, no build step**: plain ES modules, like the desktop UI. Text only through `textContent`.
- **Deploy:** GitHub Actions publishes only `pwa/`. All paths relative (served under `/nicplayer/`).
- **Icons:** drawn as SVG (amber note on dark), PNGs rendered once with Electron and committed.
- **Service worker:** app shell only, versioned cache (`CACHE_VERSION`), stale-while-revalidate: a new
  deploy appears on the second launch. (Replaced after Phase 8 by per-version caches and a Restart banner.) Same-origin GETs inside the scope only; never LAN, never music.
  A test fails if a file in `pwa/` is missing from the list.
- **Pairing:** the link opens a "Pair this phone" screen with a name box (default "Android phone"); the
  **Pair** tap is the user gesture Chrome wants for the LNA prompt. Hosts must be private IPv4 or `.local`.
  Pairing a **different** computer (other host) deletes the old songs and records.
- **Storage:** OPFS for files, IndexedDB with a tiny own wrapper (no dependency). `navigator.storage.persist()`
  is requested on the first manifest fetch; the Sync screen shows usage and whether it was granted.
- **Downloads (Phase 4 scope):** whole file per request into memory, then written; one song at a time;
  "Download all" or per song; screen wake lock while downloading; a failing song is listed and skipped, a lost
  connection stops the run. Resumable Range downloads are Phase 5.
- **Lock-screen artwork:** a `data:` URL (with its real pixel size), not a `blob:` URL, because Android draws
  it outside the page. `<img>` elements use object URLs.
- **Events:** play / skip / complete / like are queued in IndexedDB `pendingEvents` with the corrected time;
  Phase 5 sends them.
- **Clock offset:** measured on every manifest fetch and stored (`clockOffsetMs`).
- **Copies instead of shared imports:** `dom.js`, `icons.js` and `play-queue.js` are copied from the desktop
  renderer (each file says so), because only `pwa/` is deployed. Phase 6's `/shared/radio-queue.js` will need
  a decision (copy at deploy time in the workflow, or keep a copy in `pwa/`).

### Verified facts (useful later)

- **Chrome 158 (desktop) answers `permissions.query` for `"local-network"`, `"local-network-access"` and
  `"loopback-network"`** (all "prompt" on a fresh profile). The app uses `"local-network"` first and shows the
  name it used on the Sync screen; check what Android Chrome shows.
- A page served from 127.0.0.1 is in the "loopback" address space, so calls to `192.168.x.x` need **no**
  LNA permission there. Only a page really on the internet (GitHub Pages) exercises the prompt.
- `FileSystemFileHandle.move(newName)` works in OPFS (Chrome 158) for the temp-then-rename step.
- The desktop's `pwa_url` setting only accepts `https://`, so `http://localhost` cannot talk to the desktop;
  use the host-resolver trick above.
- `actions/checkout@v7`, `configure-pages@v6`, `upload-pages-artifact@v5`, `deploy-pages@v5` are the latest
  majors (checked 2026-12-11).
- The GitHub repository `kosinix/nicplayer` is public and its default branch is `master`; before this phase
  nothing had been pushed yet.

---

## Phase 5: Sync engine (completed 2026-12-11)

**Goal (brief §7.3):** manifest diff, resumable downloads, deletions, playlists both ways, events.
*Done when:* adding a song on the desktop and tapping Sync now on the phone makes it playable offline.

**Status:** verified end to end on this computer with the Phase 4 test setup (real desktop app on a throwaway
data folder, PWA served over HTTPS with the real `https://kosinix.github.io` origin, Chrome driven over the
DevTools protocol), then on the owner's Android phone: the acceptance criterion and the phone-only checks below
passed (2026-12-11).

| Check | Result |
|---|---|
| **Acceptance:** song added on the desktop → Sync now → plays offline | ✅ "Sync finished: downloaded 1 song"; then desktop app **and** web server stopped, page reloaded from the service worker, the new song plays (Media Session title set) |
| Pair → first sync | ✅ the Pair tap goes straight into a full sync (1 song downloaded) |
| Plays and likes sent | ✅ `play_events` rows on the desktop; the phone's queue empties only after the computer accepted them; with the computer off they stay queued |
| Playlists, computer → phone | ✅ desktop playlist appears in the Playlists tab (count, "Made on your computer"), songs in order, art, Play/Shuffle |
| Playlists, phone → computer | ✅ move up (order changed on the desktop), "Add to playlist → New playlist…" (created with `origin = 'phone'`), rename (empty name refused with the desktop's message), delete (soft-deleted on the desktop) |
| Playlist conflict | ✅ desktop version newer → `kept-computer-version`; the phone shows a note and takes the computer's name |
| Deletions | ✅ two songs deleted on the desktop while one was **playing**: the other's files removed at once, the playing one kept playing and was hidden from the Library; removed at the next sync once it was no longer playing |
| **Resume** | ✅ a throttling proxy cut the connection after 3 MB: `tracks/<id>.mp3.partial` kept **3,145,728** bytes; the next sync sent `Range: bytes=3145728-`, got **206** `bytes 3145728-7198330/7198331`, the SHA-256 matched |
| "Remove from this phone" sticks | ✅ next sync leaves the song alone ("Everything was already up to date"), it is listed under "On your computer only" and its **Download** brings it back |
| "Don't download" | ✅ a song waiting after an interrupted sync moves to "On your computer only"; its leftover `.partial` is deleted at the next sync |
| Database upgrade 1 → 2 | ✅ data written by the **Phase 4 code** (served from `git archive cfa8abf`), then the new code loaded: version 2 with the new `playlists` store; the old song, its like and its unsent play are kept |

`npm run test:pwa`: **50 tests, all passing** (18 before, 32 new). `npm test --workspace desktop`: 130, unchanged, all passing.
The very last change (`LibraryStore.isPlayable()` reads one record instead of building the whole list) was
covered by the unit tests only, not by another browser run.

**Not verifiable on this computer** (the test page is "loopback" for Chrome, so Local Network Access is never
granted, only skipped): the **quiet check when the app opens**. Checked on the phone instead, with the rest of
the real-phone check (all passed).

### Installed

Nothing. No npm packages, nothing global.

### What was built

```
pwa/js/
  sync-service.js        rewritten: syncNow() = send events + playlist edits -> manifest -> remove -> download
                         -> missing art; downloadSongs(ids); checkQuietly() on app open; per-step progress
  resume-download.js     NEW (pure): where to start (continue the .partial or not), reading 200/206/416 + Content-Range
  sync-plan.js           NEW (pure): which songs' files to delete (postpones the song playing), batching
  playlist-records.js    NEW (pure): playlist records, edits, push items, markPushed, merge with the manifest
  playlist-order.js      NEW: copy of the desktop's playlist-order.js (a test keeps them identical)
  track-actions.js       NEW: the song options sheet shared by Library and playlist screens, "Add to playlist"
  library-records.js     + keepOffPhone, partialSha256; songs missing from the manifest count as deleted;
                         shouldSyncDownload, listTracksKeptOffPhone, listTracksMissingArt, listSavedTracks({hideDeleted})
  library-store.js       + playlists (create/rename/delete/add/remove/move), removeDeletedSongs setting,
                         lastSyncAt, keepOffPhone/allowOnPhone; memory updated before IndexedDB (no lost edits mid-sync)
  database.js            version 2: + "playlists" store; readPendingEvents/deletePendingEvents; versionchange handler
  desktop-client.js      + openTrackAudio(startAt) (streamed body, Range), sendEvents, sendPlaylists
  track-files.js         + streamIntoPartialAudio (commits every 2 MB), finishPartialAudio (size + SHA-256 + move),
                         PhoneStorageFullError; deleteTemporaryFiles keeps resumable partials
  ui-parts.js            + openActionSheet, createSheetHeader, openTextDialog, openConfirmDialog
  views/sync-view.js     rewritten: Sync now, step progress with bytes, summary, "Waiting for the next sync"
                         (Don't download), "On your computer only" (Download), the remove-deleted setting
  views/playlists-view.js  real list + New playlist
  views/playlist-view.js NEW: one playlist: Play, Shuffle, move up/down, remove, Rename/Delete
  views/library-view.js  shared song options; the banner starts a sync
  app.js                 playlist screen (keeps the Playlists tab selected), quiet check on open, Pair -> sync
  icons.js               + "back"
pwa/sw.js, css/app.css   6 new files in the shell list, CACHE_VERSION 2; styles for dialogs, playlist screen, checkbox
tests/pwa/               + sync-plan, resume-download, playlist-records, copied-files; library-records extended
```

### Decisions made during Phase 5 (approved by the owner)

- **One "Sync now"**, in this order: send plays/likes (`POST /events`, ≤ 1000 per request, deleted from the phone
  only after the answer) → send playlist edits (`POST /playlists`, ≤ 500) → manifest → remove deleted songs →
  download → fetch missing album art. A lost connection, a lost pairing or a full phone stops the sync; everything
  done so far is kept. A problem with one song or one batch is listed and the sync goes on.
- **Resumable downloads:** the MP3 is streamed (never whole in memory) into `tracks/<id>.mp3.partial`, committed
  every 2 MB and on a lost connection. The record's `partialSha256` says which version the partial belongs to;
  the next sync asks for `Range: bytes=<size>-` and appends only if the answer is a 206 starting there with the
  manifest's size; otherwise it starts again from zero. The finished file is checked (size, then SHA-256 of the
  file read back) and renamed.
- **Deletions:** setting **"Remove songs deleted on the computer", on by default**. A deleted song that is
  **playing** keeps its file until the next sync (a paused one is removed at once); it is hidden from the lists
  straight away. A song missing from the manifest altogether is treated as deleted.
- **"Remove from this phone" sticks** (`keepOffPhone`): Sync never downloads it again; the Sync screen lists it
  under "On your computer only" with a Download button. Songs waiting for a sync can be skipped the same way
  ("Don't download").
- **Playlists on the phone:** IndexedDB store `playlists` (database version 2). Edits mark the playlist
  `changedOnPhone` with the corrected clock time. After the computer answers, the manifest's versions replace the
  phone's, except playlists edited again while the request was on its way (they are sent next time). Computer-made
  playlists are sent without `origin` (the desktop keeps its own). Phone playlist names follow the desktop's rules.
- **Banner on opening:** a quiet manifest check runs when the app opens, only if the LNA permission is already
  granted; failures are silent. Tapping the banner starts a sync.
- **The song is recorded as saved as soon as its MP3 is checked**, before the art is fetched (found while testing,
  see below). Art that did not arrive is fetched by the next sync.

### Problems found and fixed

1. **A lost connection between the MP3 and its album art threw the finished song away.** The MP3 was checked and
   renamed, then the art request failed and stopped the sync before the record said "saved", so the next sync
   downloaded the whole song again. Fixed: the record is saved right after the MP3; missing art is fetched later
   (`listTracksMissingArt`, test added).
2. **A paused deleted song would have been postponed forever.** The "song playing now" rule first looked at the
   song loaded in the player; it now looks only at a song that is actually playing.

### Verified facts (useful later)

- **Chrome's network throttling (DevTools `Network.emulateNetworkConditions`) cannot simulate a cut mid-download**
  on a LAN: the bytes have already arrived and are only handed to the page slowly, so "offline" still delivers
  the whole file. A TCP proxy that throttles and then closes the sockets is what produces a real partial download.
- An OPFS `createWritable()` keeps the written data when it is **closed** after a failed read (`abort()` would
  throw it away); `createWritable({ keepExistingData: true })` + `seek(size)` appends.
- Chrome does not load media in a page it considers **hidden** (an occluded test window): `readyState` stays 0
  and `play()` never resolves. For automated tests start Chrome with `--disable-backgrounding-occluded-windows
  --disable-renderer-backgrounding --disable-background-media-suspend`.
- The `Content-Range` header is readable by the page (the desktop exposes it through CORS since Phase 3).

### How it was tested (repeatable)

As in Phase 4 (§ "How it was tested"), plus:
- Songs were added, changed and soft-deleted by writing to the **throwaway** desktop database with better-sqlite3
  (the MP3s were copies in a throwaway library folder).
- A small Node TCP proxy on port 8788 (about 300 KB/s, cuts every connection once after 3 MB) with the phone's
  stored pairing host pointed at it, for the resume and "Don't download" checks.
- A second Chrome profile served the Phase 4 code (`git archive cfa8abf pwa`) first, then the new code, for the
  database upgrade. (In that new profile the service worker would not stay registered with the self-signed
  certificate; the main test profile was controlled by it normally. The worker is unchanged apart from its list.)

### Known issues (not fixed)

- **A song changed on the computer while it is playing on the phone** is replaced during the sync; Chrome may
  then fail to keep reading the old file (an OPFS `File` is a snapshot). Rare; the next tap plays the new version.
- Liked songs are sent to the computer as "like" events only; unliking is not sent, and likes made on the desktop
  do not come to the phone (the manifest has no likes).
- **YouTube's bot check** with parallel downloads (carried over), unchanged.

---

## Phase 8: Polish (completed 2026-12-11)

**Goal:** package the desktop app as a Windows installer. Phases 6 and 7 (Radio) were deferred by the owner. The
owner had no notes on the phone screens from the real-phone check, so the phone side was left as it is.

**Done when (agreed with the owner):** `npm run dist` builds an installer; it installs without administrator rights
and starts from the Start menu; the installed app opens the existing library and can download a song; "Update
yt-dlp" and the firewall check work; the phone syncs with the installed app without pairing again.

**Status:** built and verified on this computer with a **throwaway** data folder (below), then checked by the owner
on 2026-12-11 with the real library and the phone (all passed):

| Owner check | Result |
|---|---|
| Installed app from the Start menu opens the existing library | ✅ |
| Firewall: "blocked" → **Add firewall rule** → Yes | ✅ "Port 8787 is open on private networks." Afterwards: the "nicplayer LAN server" port rule (Allow, Private, enabled) and two **Allow** rules for the installed `nicplayer.exe`, no Block rules left |
| Phone Sync now with the installed app, no new pairing | ✅ |
| Update yt-dlp | ✅ |

| Check | Result |
|---|---|
| `npm run dist` builds an installer | ✅ `desktop/dist/nicplayer-setup-0.1.0.exe`, **279 MB** (the app unpacked is 835 MB, mostly ffmpeg + ffprobe at 165 MB each) |
| Installs without administrator rights | ✅ silent install (`/S`), exit 0, no UAC prompt: `%LOCALAPPDATA%\Programs\nicplayer-desktop`, Start menu and desktop shortcuts "nicplayer", "nicplayer 0.1.0" under Installed apps (HKCU, `/currentuser` uninstaller) |
| Installing over an older install | ✅ the second build installed over the first; the app kept working on the same data |
| Bundled programs found | ✅ `resources\bin\` (yt-dlp, ffmpeg, ffprobe, deno, versions.json); yt-dlp 2026.12.06 reported by the app |
| A real download in the installed app | ✅ (on the unpacked build, same files) `9bZkp7q19f0` → MP3 7,630,347 bytes (same as Phase 3), title/artist tags with Korean intact, 720×720 embedded art, separate JPG |
| Database and LAN server | ✅ throwaway `library.db` opened, the song listed; LAN server running on 8787 |
| "Update yt-dlp" | ✅ ran (`yt-dlp is up to date`); the `resources\bin` folder is writable by the user (Full control), so a real update can replace the exe |
| Firewall check from the installed exe | ✅ reported **blocked**: Windows had added two Block rules for the installed `nicplayer.exe` on its first start (its "Allow access?" prompt was not answered with Allow). Led to the change below |

### Installed

| What | Version | Where | How |
|---|---|---|---|
| electron-builder (dev dependency) | 26.18.0, pinned exactly | `node_modules`, `desktop/package.json` | `cd desktop && npm install electron-builder@26.18.0 --save-dev --save-exact` (271 packages) |
| electron-builder's tools | NSIS 3.0.4.1, nsis-resources 3.4.1, 7zip, icons bundle; Electron 45.7.0 zip | `%LOCALAPPDATA%\electron-builder\Cache` | Downloaded on the first `npm run dist` |
| nicplayer 0.1.0 (the app itself, for testing) | 0.1.0 | `%LOCALAPPDATA%\Programs\nicplayer-desktop` | `dist\nicplayer-setup-0.1.0.exe /S`; remove with "Uninstall nicplayer.exe" or Installed apps |

`npm audit` lists 12 warnings (11 moderate, 1 high), all in electron-builder's build-time dependencies;
`npm audit --omit=dev` (what ships in the app): **0**. Nothing was installed globally.

### What was built

```
desktop/
  electron-builder.json             NEW: appId, productName "nicplayer", files (src + package.json, minus
                                    better-sqlite3's C sources and non-Windows prebuilds), bin -> resources/bin,
                                    npmRebuild false, NSIS one-click per-user installer
  package.json                      + author; scripts "dist", "render-icons" (was render-pwa-icons)
  build/icon.png                    NEW: 256x256 app icon (electron-builder makes the .exe icon from it)
  scripts/render-icons.js           renamed from render-pwa-icons.js; also writes build/icon.png
  scripts/check-binaries-before-build.js  NEW: "npm run dist" stops if desktop/bin is incomplete
  src/main/binaries.js              resources/bin when running from app.asar, desktop/bin otherwise
  src/main/main.js                  data folder pinned to %APPDATA%\nicplayer-desktop; packaged-aware
                                    "missing programs" advice; firewall gets process.execPath
  src/main/lan/firewall.js          "Add firewall rule" also disables inbound Block rules on the app's exe
  src/renderer/js/views/phone-sync-view.js  "Add firewall rule" shown for the "blocked" state too
  tests/lan-helpers.test.js         + test for the block-rule part of the command
```

### Decisions made during Phase 8 (approved by the owner)

- **electron-builder + NSIS, one-click, per user** (not Electron Forge/Squirrel, not Program Files): no admin
  rights, and the install folder is writable, so `yt-dlp -U` keeps working. Reinstalling puts back the bundled
  yt-dlp, which is fine (it is as new as the build).
- **Not signed.** Windows SmartScreen warns once ("More info → Run anyway").
- **Data folder stays `%APPDATA%\nicplayer-desktop`** for both `npm start` and the installed app, set explicitly in
  `main.js`. Without it, the installed app (productName "nicplayer") would have used `%APPDATA%\nicplayer`: an
  empty library and unpaired phones. `NICPLAYER_USER_DATA_DIR` still wins (tests).
- **Phone screens unchanged:** the owner had no notes from the real-phone check.

### Problems found and fixed

- **`$comment` in electron-builder.json** is refused by its schema check; removed (the explanation is here instead).
- **electron-builder tried to rebuild better-sqlite3 with node-gyp** and failed ("Could not find any Visual Studio
  installation"). Not needed: better-sqlite3 13 loads its Node-API prebuild in Electron (Phase 1). Fixed with
  `"npmRebuild": false`. The failed attempt had left an empty `node_modules/better-sqlite3/build` folder, which was
  removed (the loader looks there first).
- **Block rules on the installed exe:** the old message sent the user to "Windows Defender Firewall with Advanced
  Security". "Add firewall rule" now also runs
  `Get-NetFirewallApplicationFilter -Program <exe> | Get-NetFirewallRule | Where Inbound | Where Block |
  Disable-NetFirewallRule` in the same elevated PowerShell (one UAC prompt). Disabled, not deleted, so Windows
  has a rule for the program and should not ask "Allow access?" again. Verified without admin rights: the command
  parses with no errors and its selection finds exactly the two Block rules. Run elevated in the owner's check:
  passed. Observed afterwards: the exe's two rules were **Allow** (enabled), not disabled Block rules; most likely
  Windows asked "Allow access?" again and the owner allowed it. Either way the app is reachable; not investigated
  further.

### Verified facts (useful later)

- electron-builder names the install folder after package.json `name` (`nicplayer-desktop`), and the exe and
  shortcuts after `productName` (`nicplayer.exe`, "nicplayer").
- electron-builder with this npm workspace: it finds the workspace root and packs the hoisted `node_modules`
  correctly (better-sqlite3 unpacked from the asar automatically, qrcode-generator inside it). **But** the
  symlinked `nicplayer-shared` workspace arrives with only its `package.json`: today `shared/` has no `.js` files
  and nothing imports it. When Radio adds `shared/radio-queue.js`, check that it is packed (or add it to `files`).
- Windows adds the Block/Allow rules (TCP and UDP, Private + Public) per **exe path**: the unpacked build in
  `desktop\dist\win-unpacked` and the installed exe each got their own pair. The port rule does not depend on them.
- `binaries.js` cannot use `app.isPackaged` (plain-Node tests load it), so it checks whether its own path is inside
  `app.asar`.

### How it was tested (repeatable)

1. `npm run dist` in `desktop/`.
2. Throwaway data folder prepared with the app's own `openDatabase()` plus a `library_directory` setting pointing at
   a throwaway library folder (so test downloads never land in `Music\nicplayer`).
3. `NICPLAYER_USER_DATA_DIR=<folder> <exe> --remote-debugging-port=9223`, first `desktop\dist\win-unpacked\nicplayer.exe`,
   then the installed one; `window.nicplayer.*` called over the DevTools protocol.
4. `dist\nicplayer-setup-0.1.0.exe /S` to install (and again to install over it).

`npm test --workspace desktop`: **131 tests, all passing** (130 before, 1 new). PWA unchanged.

### Known issues (not fixed)

- Firewall clutter from testing: Allow rules for `desktop\dist\win-unpacked\nicplayer.exe` (harmless; delete them
  in "Windows Defender Firewall with Advanced Security" if wanted).
- The installer is large (279 MB) because of the full ffmpeg/ffprobe builds; a smaller build could come later.
- **YouTube's bot check** with parallel downloads (carried over).

---

## After Phase 8: "Install app" button and versioned PWA updates (built 2026-12-11; real-phone check pending)

**Asked by the owner:** a prominent "Install app" button with an icon in the phone app, and a clear answer to
"what happens when a newer version is on GitHub Pages".

**What happened before (the problem):** the worker served each file from the cache and refreshed it in the
background, file by file. A new deploy showed only on the second launch, silently, and if the first launch ended
before every file was refreshed, the cache held a mix of old and new files (a new `app.js` importing something an
old module lacks → blank app). Bumping `CACHE_VERSION` by hand was easy to forget.

**Now:**
- **Every deploy is a new version.** The Pages workflow runs `node scripts/stamp-pwa-version.js pwa <short sha>`,
  which writes the commit id into `sw.js` (`const APP_VERSION = 'dev'` in the repository). The script refuses a
  non-hex version, a missing placeholder and a doubled one, each with its own message.
- **One whole version at a time.** Each version has its own cache `nicplayer-shell-<version>`, filled completely
  at install (`cache: 'reload'`), and pages are served from it only ("cache first"). The old cache is deleted when
  the new version takes over.
- **"A new version is ready. Restart"** bar above the mini player when a new version has downloaded and waits.
  Restart → `skip-waiting` → the new worker takes over → the page reloads. Never reloads by itself, so a song is
  not cut off. A **cold start** with a waiting version applies it before the app is built (5 s limit, then the
  current version starts anyway).
- **Update checks** when the app opens (Chrome) and when it comes back to the foreground (`registration.update()`).
- **Old phones (Phase 4–5 worker):** that page cannot show the bar, so the new worker takes over at once when it
  finds the old `nicplayer-shell-v1/v2` cache; the next launch runs the new version.
- **`APP_VERSION === 'dev'`** (local `npm run serve-pwa`): network first, so edits show on reload.
- **"App version: <commit>"** at the bottom of the Sync screen ("development copy" locally, "unknown" for an old
  worker).
- **Install app:** full-width accent button with a download icon at the top of the Welcome, Pair and Sync screens.
  With Chrome's `beforeinstallprompt` event it opens Chrome's install dialog; without it (dismissed, already
  installed, other browser, or Chrome refused the dialog) it opens a sheet with the ⋮ menu steps. Hidden inside the
  installed app (`display-mode: standalone`) and after `appinstalled` (with a toast).

### Installed

Nothing.

### What was built

```
pwa/sw.js                       APP_VERSION + per-version cache, cache first ('dev': network first),
                                waits for skip-waiting, takes over at once from the Phase 4-5 worker,
                                answers get-version
pwa/js/app-update.js            NEW: AppUpdater (register, cold-start apply, "ready" event, update on
                                foreground, applyUpdate, getVersion); pure decideStartupUpdate, isWaitingUpdate
pwa/js/install-prompt.js        NEW: beforeinstallprompt/appinstalled, createInstallButton, instructions sheet;
                                pure decideInstallButton
pwa/js/app.js                   AppUpdater instead of the plain register; update bar
pwa/js/views/pairing-views.js   Install app on Welcome and Pair
pwa/js/views/sync-view.js       Install app; "App version" line (describeAppVersion)
pwa/index.html, css/app.css     update bar slot and styles, install button, version line
scripts/stamp-pwa-version.js    NEW: writes the version into sw.js (used by the workflow)
.github/workflows/pages.yml     + "Write the version into the service worker" step
tests/pwa/app-update-and-install.test.js  NEW (4 tests); service-worker.test.js + 3 stamping tests
```

### How it was tested (desktop Chrome, separate profile, `http://localhost:5180/nicplayer/`)

Copies of `pwa/` served from a scratch folder with `Cache-Control: max-age=600` (like Pages); each "deploy"
replaced the folder and stamped a new fake commit id; a visible text change marked each version.

| Check | Result |
|---|---|
| Old worker (`git archive HEAD pwa`, cache `nicplayer-shell-v2`) → new code `1111111` | ✅ taken over without waiting, v2 cache deleted; after a reload the app runs `1111111` |
| Deploy `3333333` while the page is open, back to foreground | ✅ new cache filled completely, worker waiting, bar shown; page still shows the old text |
| Restart | ✅ reload into `3333333`, old cache deleted, bar gone |
| Deploy `4444444`, then a reload (cold start) with it waiting | ✅ applied before the app was built: `4444444`, one cache |
| Server stopped, reload | ✅ opens from the cache; the failed update check stays silent |
| Install app, a real (DevTools Input) click | ✅ Chrome's install dialog path (no fallback sheet, no warning) |
| Install app, a script click (no user gesture) | Found: Chrome refuses `prompt()` and the event is used up. Fixed: the refusal now opens the menu steps sheet ✅ |

Found while testing: Chrome counts a window covered by other windows as **hidden**, so the foreground check did
not run; the test Chrome needed `--disable-features=CalculateNativeWinOcclusion`. Correct behavior, not a bug.

`npm run test:pwa`: **57 tests, all passing** (50 before, 7 new). Desktop unchanged.

**Not verifiable on this computer:** the Android install dialog and the installed app's `standalone` mode, and the
first real Pages deploy with the workflow step. That is the real-phone check in handoff.md §11.2.

## After Phase 8: README and the about page (built 2026-12-11; first deploy pending)

**Goal (agreed with the owner):** a README with a link to the installer, and a public web page for the app on the
same GitHub Pages site, without moving the phone app.

### Installed

Nothing.

### What was built

```
README.md                         NEW: what it does, download link, 3-step setup, troubleshooting, build from source
site/index.html, site/site.css    NEW: the about page, deployed at https://kosinix.github.io/nicplayer/about/
                                  (hero with a drawn illustration of both apps, how it works, features, privacy,
                                  setup, questions). Borrows the app's font and icons with ../ (no copies).
pwa/sw.js                         leaves "about" and "about/..." to the network (isAboutPagePath); otherwise a phone
                                  with the app installed would get the app's index.html for the about page
pwa/js/views/pairing-views.js     Welcome screen: "Don't have nicplayer on your computer yet? Get it for Windows"
pwa/css/app.css                   .about-link
.github/workflows/pages.yml       puts pwa/ and site/ (as about/) into _site, then stamps and uploads _site;
                                  also runs on site/** changes; refuses to deploy if pwa/about exists
scripts/serve-pwa.js              serves site/ at /nicplayer/about/ (and redirects /nicplayer/about like Pages)
tests/pwa/about-page.test.js      NEW (4 tests): runs the real sw.js in node:vm and checks which requests it answers;
                                  no pwa/about folder; every ../ file the page uses exists in pwa/
```

### Decisions made

- **The phone app stays at `/nicplayer/`.** Installed phones, the QR code (`pwa_url`), CORS and the service worker
  scope all depend on it. The about page goes at `/nicplayer/about/` instead.
- **App version = the last commit that changed `pwa/`** (`git log -1 --format=%h -- pwa`, checkout with
  `fetch-depth: 0`), not the pushed commit. A push that changes only `site/` then keeps the same version, so phones
  do not show "A new version is ready" for nothing.
- **The installer goes in a GitHub Release**, not the repository (279 MB, over GitHub's 100 MB file limit). README
  and page link to `releases/latest`, so the links stay valid for every version.
- **No screenshots yet:** the hero is drawn in HTML/CSS (made-up song "Late Night Drive" by "Example Artist").

### How it was tested

- `npm run test:pwa`: **61 tests, all passing** (57 before, 4 new). The service worker test fails against the old
  `sw.js` (checked with `git show HEAD:pwa/sw.js`) and passes with the new one.
- The workflow's assemble + stamp steps run locally into a scratch folder: `about/index.html`, `about/site.css`
  next to the app, `APP_VERSION` stamped.
- `npm run serve-pwa`: `/nicplayer/about/` 200, `/nicplayer/about` → 302 to `about/`, font 200. Screenshots in
  headless Chrome at 1440 px; at 375 px nothing is wider than the viewport (measured in an iframe).

### Still to do (owner)

1. Release `v0.1.0`: now `npm run release` and push the tag (see "Automated releases" below). Until then the
   download links lead to an empty Releases page.
2. Push, then check `https://kosinix.github.io/nicplayer/about/` and, on the phone with the app installed, that
   the about page opens (not the app).
3. Before sharing widely: set the repository's description and website (the about page) on GitHub, and in the
   release notes mention that the installer bundles the **GPL** FFmpeg build (notices are in the installer now,
   see "Licensing" below).
4. Later: real screenshots for the README and the page.

## Licensing

- nicplayer is **MIT** (`LICENSE` at the root, `"license": "MIT"` in the three package.json files). The bundled
  programs run as separate processes, so the GPL FFmpeg build does not force GPL on nicplayer's own code.
- `desktop/licenses/` holds `THIRD-PARTY-NOTICES.txt` and the full license texts for FFmpeg (GPL-3.0), yt-dlp
  (Unlicense), Deno, better-sqlite3, qrcode-generator (MIT) and Inter (OFL 1.1). Texts were taken from gnu.org, each
  project's repository, or `node_modules`. The FFmpeg notice says where its source is (exact commit from
  `bin/versions.json`).
- electron-builder copies them to `resources/licenses/` and the root `LICENSE` to `resources/LICENSE.txt`.
- Inter's license already sat next to the font files (`fonts/Inter-LICENSE.txt` in the desktop renderer and the
  PWA); the installer notices now carry a copy too.
- `desktop/tests/licenses.test.js` (4 tests) fails if a bundled program has no notice, a referenced license file is
  missing, or the builder config stops shipping them.

## Automated releases (built 2026-12-11; first run on GitHub pending)

- `npm run release` (`scripts/release.js`): refuses on uncommitted changes, on a branch other than `master`, on an
  existing tag, or on a version not higher than the latest `vX.Y.Z` tag (each with its own message). With no
  argument it releases `desktop/package.json`'s version if that was never tagged, otherwise the next patch; also
  `patch` / `minor` / `major` / an exact `X.Y.Z`. Asks y/n, writes the version into `desktop/package.json` and the
  `desktop` entry of `package-lock.json` (only when it changes), commits "Release X.Y.Z", creates the annotated tag
  `vX.Y.Z`, and prints the push and undo commands. It never pushes.
- Version rules are plain functions in `scripts/release-version.js`; `tests/scripts/release-version.test.js`
  (11 tests, `npm run test:scripts`). The full flow was also tried in a throwaway clone (n, detect, detect again,
  minor, a lower version).
- `.github/workflows/release.yml` runs on a `v*.*.*` tag push (or by hand on a tag) on `windows-latest`: checks the
  tag equals `v` + `desktop/package.json`'s version, `npm ci`, `npm run fetch-binaries` (latest yt-dlp, ffmpeg,
  Deno), desktop, PWA and script tests, `npm run dist`, `SHA256SUMS.txt`, then `gh release create --draft` with the
  notes from `scripts/write-release-notes.js` (install steps, bundled versions from `bin/versions.json`, the FFmpeg
  GPL notice) plus GitHub's generated change list. Permission `contents: write` only, built-in token.
- Action versions checked 2026-12-11: `actions/checkout@v7`, `actions/setup-node@v7`. No installs on this machine.
- README: "Releasing the Windows installer".
- Direct download links: the workflow also uploads the installer as `nicplayer-setup.exe` (in `SHA256SUMS.txt` too),
  so the README and about-page buttons point to `releases/latest/download/nicplayer-setup.exe` and start the
  download at once. `tests/scripts/download-links.test.js` (3 tests) keeps the links and the workflow in step. The
  footer's "Releases" link still opens the releases list.

## Desktop auto-updater (built 2026-12-11; first real update pending)

### Installed
- `electron-updater` **6.8.11** (exact pin) in `desktop` `dependencies` (so it is packaged). Its
  `builder-util-runtime` 9.7.0 is the same one `electron-builder` 26.18.0 uses. `npm install <pkg> --workspace desktop`
  crashed again (known npm bug, §10 of the handoff); added to `desktop/package.json` by hand, then `npm install`.

### Owner's decisions
- Default: check and download in the background, then a "Restart to update" badge; quitting also installs.
  A Settings switch turns this off: then nothing is checked or downloaded until a button is clicked.
- Package: electron-updater with the GitHub Releases provider (drafts are ignored, so Publish is the go-ahead).
- yt-dlp downgrade after an app update: fixed automatically.

### What was built
- `desktop/src/main/updates/update-status.js`: the status as plain data (`unavailable | idle | checking |
  up-to-date | available | downloading | ready | error`), `nextUpdateStatus()` and `describeUpdateError()` (one
  sentence per case: no published release, missing `latest.yml`, damaged download, GitHub rate limit, GitHub
  5xx, offline, anything else).
- `desktop/src/main/updates/app-updater.js`: wraps `autoUpdater` (passed in, so tests use a fake). Setting
  `auto_update_app` (default on) sets `autoDownload` and `autoInstallOnAppQuit`. Automatic mode: first check 10 s
  after start, then every 6 h; skipped while checking, downloading or ready. `installNow()` refuses while downloads
  run, then `quitAndInstall(true, true)` (silent, starts the app again). Inactive when not packaged (`npm start`).
- `desktop/src/main/ytdlp/ytdlp-version-service.js`: remembers the newest yt-dlp version seen (setting
  `ytdlp_last_known_version`). At startup `restoreIfDowngraded()` runs `yt-dlp --update` when the yt-dlp.exe on disk
  is older; the window gets `ytdlp:version-changed` and shows a toast. The "Check for update" button goes through
  the same service.
- `DownloadQueue.holdNewJobs()` / `releaseHeldJobs()`: downloads wait while the startup yt-dlp check runs.
- IPC `app-update:*` (status, check, download, install, set-auto, open-release-page) and events
  `app-update:status-changed`, `app:show-view`; preload `window.nicplayer.appUpdate.*`.
- UI: Settings → "App updates" (version, status line, one button that follows the state: Check for updates /
  Download X / Restart to update, "What's new" link to the release page, "Update automatically" checkbox).
  Sidebar badge above the yt-dlp box: "Restart to update" (ready) or "Version X available" (manual mode).
  Top menu: "Check for updates" before About (opens Settings and checks).
- `desktop/electron-builder.json`: `publish` → GitHub kosinix/nicplayer (writes `resources/app-update.yml` and
  `dist/latest.yml`). `npm run dist` adds `--publish never`; the workflow still uploads with `gh`.
- `.github/workflows/release.yml`: checks that `latest.yml` exists, has the release's version and names
  `nicplayer-setup-<version>.exe`, and that the `.blockmap` exists; uploads both to the draft release.

### How it was tested
- `desktop/tests/app-update.test.js` (17 tests), `desktop/tests/ytdlp-version-service.test.js` (8),
  a queue hold test, menu tests; `tests/scripts/auto-update-files.test.js` (4). All suites pass
  (desktop 168, PWA 61, scripts 18).
- Local `npm run dist`: `latest.yml` and the blockmap are produced, `app-update.yml` is in `resources`,
  electron-updater is inside `app.asar`, the workflow's `latest.yml` checks pass on it.
- The packaged app (throwaway data folder) checked GitHub for real: it found v0.2.0 and reported
  `ERR_UPDATER_CHANNEL_FILE_NOT_FOUND` (0.2.0 was released without `latest.yml`), shown as "The newest release has
  no update file". Expected until the first release with this change.

### Still to do (owner)
- The UI was not looked at on screen yet: open Settings → App updates in `npm start` (status "Updates work only in
  the installed app", button disabled).
- Real update test: release 0.2.1 (install it by hand once, since 0.2.0 has no updater), then release and publish
  0.2.2 and check: badge appears, Restart installs and reopens 0.2.2 with the library and pairing intact; quitting
  instead also installs; with "Update automatically" off nothing happens until the buttons are used.

## Library design review, phase 1: accessibility (built 2026-12-12, branch `library-accessibility`)

**Goal:** the first of four phases from a design review of the desktop Library page against Apple's Human Interface
Guidelines (the plan, with phases 2–4, is in handoff.md §11.3). Phase 1 fixes the accessibility findings.

### Installed
Nothing.

### What was built
- **The playing song is no longer shown by color alone** (`accessibility.md › Convey information with more than
  color alone`). `track-components.js` adds `createNowPlayingBadge()` (an amber disc with a new `nowPlaying`
  equalizer icon in `icons.js`) and `createTrackTitle()` (the title with a "Now playing: " label only screen
  readers hear). Both are hidden by CSS until the element has `.is-playing`. `markPlayingTrack()` now also sets
  `aria-current="true"`. Cards: badge bottom-left of the art (the hover play button stays bottom-right). List
  rows: badge centered on the 40 px art (the hover play overlay covers it). Playlist rows: the badge replaces the
  row number. The Download screen's "Recently added" grid gets it too (same card component).
- **Pressed toggles have a background**, not just an amber icon: `--control-selected` #3A3E46 (amber on it
  5.26:1). This covers Grid/List and the player bar's Shuffle/Repeat.
- **Control borders reach 3:1**: new `--control-border` #6B717C (3.78:1 on `--background`, 3.44:1 on `--panel`,
  3.09:1 on `--panel-raised`) for buttons, inputs, selects, the search and URL boxes, the segmented control and
  dialog choices. `--border` #3A3E46 (1.73:1) stays for decorative lines only.
- **Row hover** uses `--panel-raised` instead of `--panel` (Library list and playlist rows).
- **Focus is light, not amber**: `:focus-visible` outline and the focus border of inputs, the search box and the
  URL box use `--text`. Amber is kept for "playing now" and primary actions.
- **Windows High Contrast**: an `@media (forced-colors: active)` block gives pressed toggles and hovered rows a
  `Highlight` outline, and the badge and play overlay system colors.

### How it was tested
- Desktop tests: 168 pass.
- Contrast figures computed with the apple-design skill's `contrast.mjs` from the hex values.
- The card, row, toolbar and pressed toggle were rendered offscreen in Electron with the real CSS and components
  and checked on a screenshot; the playing title's text reads "Now playing: <title>" and both the card and the row
  carry `aria-current`.

### Still to do (owner)
- Look at it in `npm start`: play a song and check Library grid, Library list, a playlist and Download → Recently
  added; tab through the Library to see the new focus ring; optionally turn on a Windows contrast theme.

## Library list: "#" column and click to play (built 2026-12-12, branch `library-accessibility`)

The owner's design for the Library list view.

### Installed
Nothing.

### What was built
- A first column "#" with the row's position in the list as shown (search and sort applied), heading "#".
- The cell is a button (`createTrackNumberButton()` in `track-components.js`); CSS picks what it shows:

  | Row | Not hovered | Hovered (or button focused) |
  |---|---|---|
  | Not the current song | number | play icon |
  | Current song, playing | equalizer (amber) | pause icon |
  | Current song, paused | equalizer (amber) | play icon |

- A single click anywhere on the row plays it from that position (the visible list becomes the queue); on the
  current song it pauses or resumes. The ⋮ button is excluded, and the second click of a double-click is ignored
  (it would pause the song the first click started). The old double-click handler is gone; rows use
  `user-select: none`.
- The list art is plain artwork now (no play overlay, no badge): the "#" cell does that job. Cards keep their badge.
- `updateTrackRowPlayback(container, trackId, isPlaying)` marks the current row, sets `.is-paused`, and keeps the
  button label "Play <title>" / "Pause <title>" right. The Library calls it on `trackchange` and `statechange`.

### How it was tested
- Desktop tests: 168 pass.
- Offscreen Electron harness with the real components and CSS and a fake player: clicks on a row play it, the
  second click of a double-click and clicks on ⋮ are ignored, a click on the current row toggles; real mouse hover
  (sendInputEvent) screenshots of the three states above match the table.

### Still to do (owner)
- Try it in `npm start`: Library → List, hover, click, pause from the row and from the player bar.

## Animated equalizer (built 2026-12-12, branch `library-accessibility`)

The equalizer icon of the current song (list "#" cell, card badge, playlist row) bounces while audio plays: each
bar scales from its bottom edge (`@keyframes equalizer-bar`, 0.6–1 s per bar, different phases). `app.js` toggles
`.audio-is-playing` on `<html>` from the player's `statechange`, so the icon stands still when paused, on every
screen. Inside `@media (prefers-reduced-motion: no-preference)`, so it stays still when Windows animation effects are
off. Checked in an offscreen Electron harness: the bars' transforms change over time while playing, and are `none`
when paused and with reduced motion emulated. Desktop tests: 168 pass.

## Library design review, phase 2: right-click and keyboard (built 2026-12-12, branch `library-accessibility`)

Phase 2 of the plan in handoff.md §11.3, **without sortable column headers** (the owner left those out).

### Installed
Nothing.

### What was built
- **Right-click menu** (`context-menus.md › Support context menus consistently throughout your app`):
  `attachTrackContextMenu()` in `track-components.js` gives Library rows, Library and "Recently added" cards, and
  playlist rows (with "Remove from <playlist>") the same menu as their ⋮ button. A mouse right-click opens it at the
  pointer (`openPopupMenu(..., { point })`, flipped left/up near the window edge). Shift+F10 and the Menu key fire
  the same `contextmenu` event with `button === -1` (checked in Electron), and then it opens under the ⋮ button.
  Escape gives focus back to what had it (`returnFocusTo`).
- **Menu keys** (`popup-menu.js`): ↑/↓ move between items and wrap around; Home/End go to the first/last item.
- **Library list keyboard** (`library-view.js`): the list is one Tab stop (a roving `tabindex` on the "#" buttons;
  ⋮ buttons are `tabindex=-1`). ↑/↓, Page Up/Down (10 rows), Home and End move between rows, and Tab returns to the
  last row used. Inside a row (`createTrackRow`): → moves to ⋮ and ← moves back, Delete runs "Delete from library…"
  (the confirmation opens with Cancel focused), Enter/Space on "#" plays or pauses. The focused row is highlighted
  like a hovered one (`.track-row:focus-within`).
- Selection: the owner's click-to-play rule stays. There is no separate selected state: the focused row plays the
  part. Multi-select is not built.

### How it was tested
- Desktop tests: 168 pass. `node --check` on every changed module.
- Offscreen Electron harness running the real Library view (fake library and player), driven by real keyboard and
  mouse input (`sendInputEvent`): the Tab order, the arrow, page and Home/End keys, ←/→, Shift+F10 with ↓ in the
  menu, Escape giving focus back, Delete opening the dialog, and right-click on a row and a card at the pointer.
  The harness found one fault: the tab stop only moved in `focusin`, which Chromium delays while the window is in
  the background. The arrow handler now moves it as well. After the fix, 4 of 4 runs passed.
- Playlist rows were not driven in the harness (they need the playlist API). They use the same function as rows
  and cards.

### Still to do (owner)
- In `npm start`: right-click a song in the Library (grid and list), in a playlist and in Recently added; use the
  Library list with the keyboard only.

## Library design review, phase 3: search and robustness (built 2026-12-12, branch `library-accessibility`)

The last phase the owner asked for. The design review ends here: phase 4 (View menu, "Date added" naming, the
dashed empty-state border) and sortable column headers were not built.

### Installed
Nothing.

### What was built (`library-view.js`, `track-components.js`, `app.css`)
- **Count while searching:** "12 of 340 songs" (`describeCount()`), in an `aria-live="polite"` element so screen
  readers hear it.
- **Search keys:** Esc empties the search (and does nothing when it is already empty); Ctrl+F focuses and selects
  the search box while the Library is on screen and no dialog is open. Search redraws 80 ms after the last key.
- **Header stays at the top:** title, count, search, sort and layout controls are in `.library-sticky-top`
  (`position: sticky`, with the page background). `scroll-padding-top: 170px` on the scroll container while the
  Library is shown, so rows reached with ↑/↓ never end up under it.
- **Cards and rows are reused:** kept by track id and rebuilt only when the song changed (title, artist, file
  hash, art, duration, date: `describeTrackForCache()`); removed songs are dropped from the cache. Row numbers are
  updated with `setTrackRowNumber()`. Play looks up the song's position at click time (`playFromTrack()`), so a
  reused row always plays from the right place.
- **Focus survives redraws:** when focus belonged to the list or grid (including its menus and the Edit/Delete
  dialogs), a redraw puts it back on the same song, or on the song now at its old position (the next one after a
  delete). It never takes focus from the search box or another control. The focused element is also read at the
  start of each redraw, not only from focus events (Chromium delays those in background windows).
- **Empty states have a button:** "Try again" (load error, `library.reload()`), "Download a song" (empty library,
  `context.navigate('download')`), "Clear search" (no match).

### How it was tested
- Desktop tests: 168 pass. `node --check` on the changed modules.
- Electron harness (offscreen rendering) running the real Library view and `LibraryStore` with a fake API, the
  real Delete and Edit dialogs, and real key events. Checked:
  - Search: the debounce, "20 of 40 songs", Esc, "Clear search" and Ctrl+F.
  - The band stays at the top after scrolling 900 px, and the focused row stays below it while ↓/↑ go 12 rows.
  - Delete from the keyboard moves focus to the next song. Edit from the Shift+F10 menu keeps focus on the edited
    song.
  - "#" plays the right song after a delete. The load error leads to "Try again", and the list comes back.
  - A row is the same DOM node after a search is typed and cleared, and row numbers follow the search.
- The harness needed offscreen rendering (`offscreen: true`, `backgroundThrottling: false`): in a hidden window
  Chromium delayed the 80 ms timer and the dialog's `close` event.

### Still to do (owner)
- In `npm start`: search (count, Esc, Ctrl+F), scroll a long list (the header stays), delete and edit a song from
  the list with the keyboard and with the mouse, and check where focus lands.

## Playsesh: automatic playlists of picked songs (built 2026-12-12; real-phone check pending)

### Installed
Nothing.

### Owner's decisions (2026-12-12)
- Name **Playsesh**, shown as a section above Playlists in the phone's Playlists tab.
- A new Playsesh starts on the **next calendar day** (the phone's clock), not after a gap of N hours.
- A Playsesh plays in the **order the songs were first picked**.
- A song **skipped 3 times** while its Playsesh plays is taken out. The number is a **desktop setting**
  (Settings → "Playsesh (phone)", 0-20, 0 = never), sent to the phone in the manifest: it applies after the next sync.
- **Phone only** for now: Playseshes are never sent to the computer.

### Rules as built (pwa/js/playsesh-records.js has them in one place)
- A **pick** is a song the user chose: tapped in the Library, tapped in a playlist (not Play / Shuffle on the whole
  playlist), or "Play next". It is added once it has played 30 s (short songs: when they end). Songs that simply
  follow are not picks. Each song is in a Playsesh once, in first-pick order; picking it again resets its skips.
- Picks go into the **current** Playsesh: the one last added to or started, as long as that happened today.
  Otherwise the pick starts a new one. Playing a Playsesh (any day) makes it current, so picks made while replaying
  it are added to it. "Start new" makes the next pick start a new Playsesh on the same day.
- Playing a Playsesh turns shuffle off and repeat to "all". Skips (Next before the end, also from the lock screen)
  count only while that Playsesh plays; listening to the end resets the song's count. A song taken out also
  leaves the queue. A Playsesh whose last song is taken out is deleted.
- Edge: a replay that runs past midnight with no new picks: the first pick after midnight starts a new Playsesh.

### Changed the same day (owner's decisions, 2026-12-12)
- **Every song that plays joins**, not only picks: songs that simply follow are added too, after 30 s (short songs:
  when they end). Pick tracking (`startIsPick`, "Play next" picks) is gone from the player.
- **The only removal rule:** Next pressed after 3 s and before 30 s of playback takes the song out of the **current**
  Playsesh (and out of the queue when that Playsesh is playing). Next in the first 3 s (flipping through) or after
  30 s changes nothing. `isRemovingSkip()` in playsesh-records.js.
- **Skip counts and the desktop setting are removed:** Settings → "Playsesh (phone)", `playsesh_skip_limit`,
  IPC `settings:set-playsesh-skip-limit`, manifest `phoneSettings`, `desktop/tests/playsesh-settings.test.js`.
  Old records keep an unused `skipCounts` field; the phone's stored `playseshSkipLimit` setting is unused.
- **Then a desktop on/off switch for the 3–30 s rule** (default on): Settings → "Playsesh (phone)" → "Take out songs
  skipped 3–30 seconds in". Setting `playsesh_skip_removes` (`getPlayseshSkipRemoves` / `setPlayseshSkipRemoves`),
  IPC `settings:set-playsesh-skip-removes`, manifest `phoneSettings: { playseshSkipRemoves }` (read on the phone by
  `readSkipRemoves`, kept in its setting `playseshSkipRemoves`). Applies on the phone after its next sync; an older
  desktop app sends nothing and the phone keeps its value. Tests: `desktop/tests/playsesh-settings.test.js`.
- The rules and "What was built" below describe the first version.

### What was built
- Desktop: `settings-service.js` `getPlayseshSkipLimit` / `setPlayseshSkipLimit` / `getPhoneSettings` (setting
  `playsesh_skip_limit`, default 3); IPC `settings:set-playsesh-skip-limit`, preload `setPlayseshSkipLimit`;
  manifest field `phoneSettings: { playseshSkipLimit }` (`buildManifest({ getPhoneSettings })`, lan-server option
  `getPhoneSettings`); Settings screen panel "Playsesh (phone)".
- Phone: IndexedDB **version 3** adds store `playseshes` (record `{ id, createdAt, lastActiveAt, trackIds,
  skipCounts }`) and settings `currentPlayseshId`, `playseshSkipLimit`. `LibraryStore`: `playseshList`,
  `currentPlaysesh`, `addPickToPlaysesh`, `startPlaysesh`, `startNewPlaysesh`, `recordPlayseshSkip`,
  `recordPlayseshCompleted`, `removeTrackFromPlaysesh`, `deletePlaysesh`, `keepPlayseshAsPlaylist`; pairing with a
  different computer clears Playseshes. `Player`: `playList(tracks, index, { startIsPick })`, `playPlaysesh`,
  pick tracking (`countPickIfPlayedLongEnough`, counted only after the new file is in the `<audio>` element), skip
  reporting. Screens: Playsesh section in `playlists-view.js` (3 shown, "Show all (N)", "Start new", "· playing" /
  "· adding picks"), new `views/playsesh-view.js` (Play, songs with "skipped N×", "Remove from this Playsesh",
  ⋮ Keep as playlist / Delete Playsesh). Icon `history`. `sw.js` SHELL_FILES updated.

### How it was tested
- `tests/pwa/playsesh-records.test.js` (13 tests): day change, replay makes current, pick order without duplicates,
  skip limit / reset / 0 = never, naming, top artists. PWA suite 78/78, scripts suite passes.
- `desktop/tests/playsesh-settings.test.js` (4 tests, in-memory repository): default, range checks, damaged value,
  manifest field. The other desktop suites could not run in this worktree (no `node_modules`; `better-sqlite3`
  and `qrcode-generator` missing); run `npm test` in `desktop/` where dependencies are installed.
- Not yet run in a browser or on the phone.

### Still to do (owner)
- Run the full desktop suite (`cd desktop && npm test`) where dependencies are installed.
- Real-phone check: pick songs → after 30 s a "Today" Playsesh appears; songs that just follow are not added;
  replay it (order kept, repeats); skip one song 3 times → it leaves; change the number on the computer, sync,
  check again; next day a new Playsesh starts; "Start new" works; Keep as playlist syncs to the computer.
- Upgrade check: an installed phone with database version 2 opens fine after the update (store added on upgrade).

## Download screen: "YouTube link | YouTube search" tabs (built 2026-12-12, branch `youtube-search`; released in 0.6.0)

### Installed
- Nothing. Search uses the bundled yt-dlp.

### What was built
- `desktop/src/main/ytdlp/search-videos.js`: `searchVideos(query)` runs
  `yt-dlp --flat-playlist --dump-single-json "ytsearch10:<query>"` (one search request, no per-video page loads;
  about 2–3 s). `parseSearchResults(json)` returns `{ videoId, url, title, channel, durationSec, isLive }`
  and skips entries that are not 11-character video IDs (channels, playlists). Verified with yt-dlp 2026.12.06:
  flat entries carry `id`, `title`, `channel`, `uploader`, `duration` (null for live streams) and `live_status`
  (`is_live` / `is_upcoming` / null). Queries are limited to 200 characters.
- IPC `search:youtube`, preload `searchVideos(query)`.
- `download-view.js`: the New download panel is now a tab panel (ARIA tabs; Left/Right/Home/End move between
  tabs; the last tab is remembered in `localStorage` `nicplayer.downloadTab`). "YouTube link" is the old form,
  unchanged. "YouTube search": keywords + Search (or Enter) → up to 10 rows with thumbnail
  (`i.ytimg.com/vi/<id>/mqdefault.jpg`), title, channel · duration, and a Download button that enqueues with
  the current option checkboxes (title/artist come from the video title, as when Download is pressed without
  fetched info), then shows "Added". Live/upcoming streams show "Live stream" and cannot be downloaded. The
  option checkboxes sit under both tabs; the detected-video card shows only on the link tab. Ctrl+V anywhere
  switches to the link tab. New icon `check`; CSS `.panel-tabs`, `.panel-tab`, `.search-results`, `.search-result`.

### How it was tested
- `desktop/tests/search-videos.test.js` (7 tests): entry mapping, live/upcoming, uploader fallback, non-video
  entries skipped, empty/missing entries, empty and too-long queries. Desktop suite 183/183.
- A real search through `searchVideos` returned 10 results; a nonsense query returned an empty list.
- Looked at in the running app after the changes below.

### Changed the same day (owner's requests, 2026-12-12)
- **YouTube search is the default tab** (when no tab was remembered yet; the last tab used is still remembered).
- **Clearing the search box clears the results** (typing it empty or its × button); a running search is ignored
  and any preview stops.
- **Search results can be played before downloading.** Each row has a play/pause button; the playing row shows a
  progress bar (click to jump) and the time. It is its own `<audio>` element in `download-view.js`, separate from
  the music player (which only plays library songs): starting a preview pauses the music player, starting the
  music player pauses the preview; leaving the Download screen pauses it (new optional `onHide()` on views,
  called by `navigate` in `app.js`). A new search stops it. Live/upcoming streams cannot be played.
  - `desktop/src/main/ytdlp/stream-url.js`: `getAudioStreamUrl(videoId)` runs
    `yt-dlp -f "bestaudio[ext=m4a]/bestaudio" --no-playlist --get-url <url>` and accepts only an
    `https://*.googlevideo.com` URL; CSP `media-src` now also allows `https://*.googlevideo.com`.
    IPC `search:stream-url`, preload `getPreviewStreamUrl(videoId)`.
  - **Verified the hard way (yt-dlp 2026.12.06):** with Deno, yt-dlp uses the TV client, and its stream URL
    answers **403 for the first 2–5 seconds** (the log shows "Detected a 26s ad skippable after 5s"), then 206.
    Handing it to `<audio>` at once gives "Format error". `waitUntilStreamIsReady` probes `Range: bytes=0-0`
    once a second (403 = not yet, up to 30 tries) before the UI gets the URL. A play takes about 5–8 s to start.
- Tests: `desktop/tests/stream-url.test.js` (10 tests: URL checks, bad IDs, readiness probe with a fake fetch).
  Desktop suite 193/193. Checked in the running app (Chrome DevTools Protocol): the search tab opens by default,
  10 results, a preview plays with progress and time, clearing the box removes the results.

- About page (`site/`) and README updated for search: hero text and drawn mockup ("late night drive" + Search),
  step 1 "Find a song", a feature line, and new screenshots from the owner (cropped to the window content, WebP):
  `desktop-search.webp` (full width, new `.screenshot-wide`) and `desktop-library.webp`, beside the pairing one.
  The old `desktop-download.webp` (link form before the tabs) was removed. Merged to master and released as
  **0.6.0** (minor version for the new feature) on 2026-12-12; the about page deployed with that push.
- **Release build fix (2026-12-12):** the first v0.6.0 build failed in "Download the bundled programs": GitHub's
  "latest release" of yt-dlp/FFmpeg-Builds had become a dated autobuild with only versioned file names, so
  `/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip` answered 404. `fetch-binaries.js` now uses
  `/releases/download/latest/` (the release *tagged* `latest`, checksum verified). Nothing had been published, so
  the v0.6.0 tag was moved to the fixed commit (owner's choice) and the rebuild succeeded.

### Still to do (owner)
- Listen to a preview; check that the music player and a preview never play together.
- `npm start`: switch tabs (mouse and arrow keys), search, download a result → it appears in the queue and in
  Recently added with the artist/title split; restart → the last tab is still open; Ctrl+V a link on the search
  tab → switches to the link tab.

## Phone: mini player and Now playing did not appear (fixed 2026-12-12)

- **Bug (in 0.5.2's phone app):** tapping a song played it, but the mini player never appeared, so Now playing
  could not be opened. "Keep playing between songs with the screen locked" (`66e8057`) removed
  `this.notify('track')` from `Player.loadCurrentTrack`; the mini player shows itself (and the lists mark the
  playing song) only on that event.
- **Fix:** the notice is sent again at the start of `loadCurrentTrack`. It is a synchronous `dispatchEvent`, so
  `play()` still starts without an await in between (the screen-locked rule holds).
- Test: `tests/pwa/player-preload.test.js` "loading a song tells the screens that the song changed" (failed
  before the fix). PWA suite 84/84. Not yet checked on the phone.

## Phone: song times hidden under the seek bar (fixed 2026-12-12)

- **Bug:** on Now playing, the elapsed time sat under the seek bar's thumb. `.now-playing` is a scrolling flex
  column; with a long Up next list its content is taller than the screen, so the browser shrank the children to
  fit. The 44px seek input collapsed to its 4px track, and its `-8px` bottom margin pulled the times up over it.
- **Fix:** `.now-playing > * { flex-shrink: 0; }` in `pwa/css/app.css`. The screen now scrolls instead of
  squeezing, so the times sit below the bar. Not yet checked on the phone.
