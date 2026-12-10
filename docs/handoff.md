# HANDOFF: yt-dlp Music Player (Desktop + Android PWA)

This document is the full brief for building the app. Read it completely before writing code.
Design mockups (for the human owner; may not be reachable from your environment):
https://claude.ai/artifact/G5K6B6ExjNy9Tzn3NLYbMf

> **Status (2026-12-10): Phases 1 and 2 are complete. Next up is Phase 3 (LAN server and pairing); see §11.**
> What was built, installed and verified so far is in [completed.MD](completed.MD). Read it too:
> it lists the existing modules and APIs you will build on, and facts about yt-dlp/Electron that
> were verified the hard way.

---

## 1. What we are building

A personal music player made of two parts:

1. **Desktop app (Electron, Windows 11 laptop)**: paste a YouTube link, then the app downloads it,
   converts it to MP3, embeds tags and album art, and adds it to a local library. It plays music, manages
   playlists, builds "radio" similarity data, and runs a small LAN server for the phone.
2. **Mobile PWA (hosted on GitHub Pages, installed from Android Chrome)**: pairs with the desktop over
   the LAN, syncs MP3s, album art, playlists and radio data into the phone's local storage, and plays
   everything offline.

The desktop does all heavy work (downloading, converting, similarity scoring). The phone is a
fully offline player that syncs while it is on the same Wi-Fi as the desktop.

---

## 2. Decisions already made (do not revisit without asking)

| Topic | Decision |
|---|---|
| Desktop framework | Electron. Express (or plain `node:http`) runs inside the main process for the LAN API. |
| Phone platform | **Android Chrome only** (version 142 or newer). iPhone is out of scope. |
| PWA hosting | GitHub Pages (HTTPS). The desktop does NOT serve the PWA. |
| Phone → desktop transport | Plain HTTP on the LAN, allowed by Chrome's **Local Network Access** permission (see §6.2). |
| Audio format | MP3, best VBR quality (`--audio-quality 0`). Add M4A as an option later. |
| Album art | Embedded in the MP3 **and** saved as a separate square JPG. |
| Playlists | Manual playlists + automatic "Radio" (similar songs from the user's own library). |
| Language | JavaScript (ES modules). No TypeScript unless the owner asks. Exception: the preload is CommonJS (`preload.cjs`) because sandboxed preloads cannot be ES modules. |
| Electron version | 45.7.0, pinned exactly (verified latest stable on 2026-12-10). |
| SQLite | `better-sqlite3` 13.x (`node:sqlite` is still a release candidate in Node 24). No `@electron/rebuild` needed. |
| Tag writing | ffmpeg `-map 0 -c copy -metadata … -id3v2_version 3` (no re-encode, no npm dependency). |
| Library folder | Default `Music\nicplayer` (setting `library_directory`). Files: `<videoId>.mp3` + `<videoId>.jpg`. |
| Database file | `%APPDATA%\nicplayer-desktop\library.db`. |
| Download concurrency | Setting `max_concurrent_jobs`, default 3. |
| Desktop UI | Plain ES modules, no framework, no bundler (Phase 2). Text is set with `textContent` only. |
| Local media in the UI | Custom protocol `nicplayer-media://track/<id>/audio\|art` with HTTP Range (Phase 2). |
| Deleting a track | Soft delete in the database + MP3/JPG to the Recycle Bin (Phase 2). |

---

## 3. Owner's working preferences (important)

- **Clarity over cleverness.** Write readable, explicit code even if it is more verbose. Descriptive names,
  small functions, comments that explain *why*. No dense one-liners or clever tricks.
- **Go one step at a time** for anything involving installs, environment setup or troubleshooting: run or
  propose a small step, show the result, then continue. Ask before installing global tools.
- Development machine is **Windows 11**. Use Windows-friendly paths and scripts (no bash-only npm scripts).
- **Verify versions** (Electron, Node, yt-dlp flags, libraries) against current docs before relying on them;
  do not trust memory for version-specific details.

---

## 4. Repository layout (monorepo)

```
/desktop            Electron app (npm workspace "nicplayer-desktop")
  /src/main         main process: window, IPC, job queue, yt-dlp runner, LAN server, database
    /database       open-database.js (schema), repositories.js
    /ytdlp          fetch-info, download-audio, title-parser, youtube-url, output-lines, version
    /ffmpeg         write-tags.js
    /jobs           download-queue.js
    /media          nicplayer-media:// protocol, byte-range.js (HTTP Range), media-request.js
    /library        library-service.js (tag edits, delete)
    /playlists      playlist-service.js, playlist-order.js
    /settings       settings-service.js
  /src/preload      contextBridge API exposed to the UI (preload.cjs)
  /src/renderer     UI: plain ES modules, no framework/bundler (index.html, css/, fonts/, js/, js/views/)
  /scripts          fetch-binaries.js
  /tests            node --test (run: npm test --workspace desktop)
  /bin              bundled binaries: yt-dlp.exe, ffmpeg.exe, ffprobe.exe, deno.exe (gitignored, fetched by a script)
/pwa                static PWA deployed to GitHub Pages
  index.html, manifest.webmanifest, sw.js, /js, /css, /icons
/shared             code shared by both, e.g. the radio queue builder and manifest schema
/docs               this file and later notes
```

---

## 5. Desktop app

### 5.1 Electron structure and security
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` for the renderer.
- The preload script exposes a small, explicit API, for example:
  `fetchInfo(url)`, `enqueueDownload(url, options)`, `cancelJob(id)`, `onJobProgress(cb)`,
  `listTracks()`, `updateTrackTags(id, tags)`, `playlists.*`, `showPairingQr()`, `updateYtDlp()`.
- All file system and process work happens in the main process only.

### 5.2 Bundled binaries
- `yt-dlp.exe` (standalone build, NOT pip or winget), `ffmpeg.exe` + `ffprobe.exe`, `deno.exe`.
- ✅ **Done in Phase 1.** `npm run fetch-binaries` (`desktop/scripts/fetch-binaries.js`) downloads them,
  verifies each against the publisher's SHA-256 file and writes `desktop/bin/versions.json`.
  `src/main/binaries.js` holds the absolute paths.
- Deno is passed as `--js-runtimes deno:<absolute path>` (verified flag; a relative path silently fails).
  ffmpeg is passed with `--ffmpeg-location <bin dir>`. Both live in `ytdlp/common-arguments.js`.
- "Update yt-dlp": ✅ "Check for update" in the sidebar and in Settings (`yt-dlp --update`, refused while
  downloads are running).

### 5.3 Download flow
> ✅ **Backend done in Phase 1** (`ytdlp/fetch-info.js`, `ytdlp/download-audio.js`, `jobs/download-queue.js`).
> The command actually used differs slightly from the starting point below. See the comments in
> `download-audio.js` and the "Verified facts" list in completed.MD (`--progress` is needed, post-processor
> progress arrives on stderr, crop uses `min(iw,ih)`, metadata comes from a `--print after_move:` JSON line).
> Each job works in `<library>\.incomplete\<jobId>\`; only finished files are moved into the library.

1. **Fetch info** (`yt-dlp -J --no-playlist <url>`): show title, uploader, duration and thumbnail immediately.
   Prefill Title/Artist by splitting `"Artist - Title"` when the video title has that shape; strip common
   suffixes like "(Official Audio)", "(Official Music Video)", "[Lyrics]". The user can edit both before
   downloading.
2. **Download + convert**, one yt-dlp process per job. Starting point (verify each flag):
   ```
   yt-dlp --no-playlist -f bestaudio
     -x --audio-format mp3 --audio-quality 0
     --embed-metadata --embed-thumbnail
     --write-thumbnail --convert-thumbnails jpg
     --ppa "ThumbnailsConvertor+FFmpeg_o:-c:v mjpeg -vf crop=\"'if(gt(ih,iw),iw,ih)':'if(gt(iw,ih),ih,iw)'\""
     --ffmpeg-location <bin> --js-runtimes deno:<bin>\deno.exe
     --newline --progress-template "download:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s"
     --print after_move:filepath
     -o "<library>\%(id)s.%(ext)s"
     <url>
   ```
   - The `--ppa` crop makes the album art square (YouTube thumbnails are 16:9).
   - Use the video ID as the filename. Human-readable names live in the database.
   - After the download, write the user-edited Title/Artist into the MP3 tags (ffmpeg `-metadata`, or a
     tag library such as `node-id3`).
3. **Stages shown in the UI:** Fetching info → Waiting → Downloading (%, speed, ETA) → Converting → Done / Failed.
   Parse progress lines from stdout; anything on stderr goes into the job's error log.
4. **Queue:** at most 3 concurrent jobs (configurable), persisted in SQLite so it survives restarts.
   Cancel kills the child process and cleans up partial files.
5. Pasting a URL anywhere in the window (Ctrl+V) fills the URL box. Reject non-YouTube URLs with a clear message.

### 5.4 Library database (SQLite)
✅ **Done in Phase 1:** `database/open-database.js` creates every table below (schema `user_version = 1`;
add a migration step there for schema changes). `database/repositories.js` has settings, jobs and tracks
access. Playlists, neighbors and the other tables exist but have no repository functions yet.
better-sqlite3 13.x needs no `@electron/rebuild` (Node-API prebuild, verified in Electron 45). Schema:

```
tracks(id TEXT PK /*youtube id*/, title, artist, duration_sec, file_path, art_path,
       file_sha256, file_size, source_url, added_at, updated_at, deleted_at NULL)
playlists(id TEXT PK /*uuid*/, name, origin /*desktop|phone|radio*/, created_at, updated_at, deleted_at NULL)
playlist_tracks(playlist_id, track_id, position)
jobs(id PK, url, status, progress, error, options_json, created_at, updated_at)
neighbors(track_id, neighbor_id, score REAL, reasons TEXT /*json array*/)   -- radio data, top 20 per track
mix_cache(track_id, fetched_at, related_ids_json)                          -- YouTube Mix results
play_events(id PK, track_id, event /*play|skip|complete|like*/, at, device_id)
devices(id PK, name, key_hash, paired_at, last_seen_at)
settings(key PK, value)
```
Use soft deletes (`deleted_at`) so the phone learns about deletions during sync.

### 5.5 Desktop UI (see mockup "Desktop app: Download screen")
> ✅ **Done in Phase 2** (see completed.MD). The footer's phone/LAN items and "Show pairing QR code" are
> placeholders (`src/renderer/js/status-bar.js`), and the Phone sync screen is a placeholder
> (`js/views/phone-sync-view.js`). Phase 3 fills them in.

- Sidebar: Download, Library, Playlists, Phone sync, Settings, and the yt-dlp version with a "Check for update" link.
- Download screen: URL box, format select (MP3 now), Download button; checkboxes for Embed album art,
  Crop art to square, Save art as JPG, Split "Artist - Title". Below that: the detected-video card with
  editable Title/Artist, then the queue, then a "Recently added" grid.
- Footer status bar: phone paired / last sync time, LAN address, track count and disk usage,
  "Show pairing QR code".
- Library: grid/list with search, a built-in player, and tag editing.
- Dark theme, amber accent (#F5A524), Inter font.

---

## 6. LAN server and phone sync

### 6.1 Server
- Listens on `0.0.0.0:<port>` (default 8787). On first run, add a Windows Firewall rule for **Private networks only**.
- **CORS:** allow exactly the GitHub Pages origin (e.g. `https://<user>.github.io`), methods GET/POST,
  header `Authorization`. Answer preflight (OPTIONS) requests correctly.
- **Auth:** every request except `/pair` needs `Authorization: Bearer <deviceKey>`. Store only a hash of the key.
- Endpoints:
  - `POST /pair` `{ token, deviceName }` → `{ deviceId, deviceKey }`. Tokens are single-use and expire after 5 minutes.
  - `GET /manifest` → `{ serverTime, tracks:[{id,title,artist,durationSec,sha256,size,updatedAt,deletedAt}], playlists:[{id,name,origin,trackIds,updatedAt,deletedAt}], neighbors:{ [trackId]: [{id,score,reasons}] } }`
  - `GET /tracks/:id/audio` → the MP3 (support HTTP Range requests)
  - `GET /tracks/:id/art` → the JPG
  - `POST /events` → batch of play/skip/like events from the phone
  - `POST /playlists` → playlists created or changed on the phone
- **Pairing QR code** encodes: `https://<user>.github.io/<repo>/?host=<lan-ip>:<port>&t=<token>`.
  Recommend a DHCP reservation so the desktop's LAN IP stays the same.

### 6.2 Local Network Access (Chrome 142+): how the PWA is allowed to call the desktop
- An HTTPS page (GitHub Pages) calling `http://192.168.x.x` would normally be blocked as mixed content.
  Chrome's Local Network Access feature allows it **after the user grants a permission prompt**, for
  private IP literals, `.local` hostnames, or fetches marked `targetAddressSpace: "local"`.
- Every fetch to the desktop must pass `{ targetAddressSpace: "local" }`.
- Run sync **from the page** (the open app), not from the service worker; workers cannot trigger the prompt.
- Check the permission state (`navigator.permissions.query({ name: "local-network" })`; verify the exact
  name) and, if it is denied, show step-by-step instructions for re-enabling it in Chrome's site settings.
- Never point `<audio>` at the LAN URL. Always download into local storage first, then play from there.

---

## 7. Mobile PWA

### 7.1 Basics
- Installable: `manifest.webmanifest` (name, icons 192/512, `display: standalone`, dark theme color),
  plus a service worker that caches the app shell only (not the music).
- Deployed to GitHub Pages with a GitHub Actions workflow. Use relative paths so it works under `/<repo>/`.
- On first open with `?host=&t=`, call `/pair`, store `{host, deviceId, deviceKey}` in IndexedDB, then
  remove the query string from the URL.

### 7.2 Storage
- Audio and art go in **OPFS** (`navigator.storage.getDirectory()`), as `tracks/<id>.mp3` and `art/<id>.jpg`.
- Metadata, playlists, neighbors, pending events and sync state go in **IndexedDB**.
- On first sync, call `navigator.storage.persist()` and show storage usage (`navigator.storage.estimate()`).

### 7.3 Sync algorithm
1. `GET /manifest`.
2. Compare with the local copy: download tracks that are new or whose `sha256` changed; delete local files
   for tracks with `deletedAt` (if the "Remove songs deleted on the computer" setting is on).
3. Download one file at a time (or 2 in parallel), write to a temp name, verify the sha256, then rename.
   Resumable: a sync interrupted halfway continues where it left off next time.
4. Replace local playlists and neighbors with the server's versions; push local playlist edits and
   pending play events first (`POST /playlists`, `POST /events`).
5. Show progress ("Downloading 2 of 3 new tracks") and ask the user to keep the screen open.

### 7.4 Player
- Plays from OPFS via object URLs (`URL.createObjectURL(file)`); revoke them when done.
- Media Session API: title, artist, artwork, play/pause/next/previous/seek for lock-screen controls.
- Queue, shuffle, repeat, like.

### 7.5 PWA screens (see mockups "Phone: …")
- **Library:** search, "N new tracks on your computer · Sync now" banner, tabs Songs/Artists/Playlists,
  track list with a ⋮ menu, mini player, bottom tabs Library / Playlists / Sync.
- **Now playing:** large art, title/artist, like, seek bar, shuffle/prev/play-pause/next/repeat,
  "Saved on this phone · MP3", Up next.
- **Song options sheet** (⋮ or long-press): **Start radio**, Play next, Add to playlist, Go to artist,
  Edit title and artist.
- **Radio queue:** "Radio · Based on [song]", now-playing card, Save as playlist, Refresh mix, and an
  Up next list where each song shows *why* it was picked (In its YouTube Mix, Last.fm similar, Same artist,
  Similar tempo, Often played together), with a ✕ to skip it.
- **Playlists:** "Your radios" row of recent radios, then your playlists showing song count and origin
  (made on computer / made on phone / saved from a radio).
- **Sync:** paired computer and connection status, sync progress, last sync, track count, Local network
  access status, storage bar, the remove-deleted-songs option, "Pair a different computer".
- **Not yet designed:** first-run pairing screen (scan QR) and the permission-denied help screen. Build simple versions.

---

## 8. Radio (Spotify-style "similar songs")

### 8.1 Scoring on the desktop
For every track, compute a similarity score against every other track and keep the **top 20 neighbors**
with the reasons. Signals, roughly in priority order:
1. **YouTube Mix:** `yt-dlp --flat-playlist -J "https://www.youtube.com/watch?v=<id>&list=RD<id>"` returns
   related video IDs. If two library tracks appear in each other's Mix → strong link. Cache results in
   `mix_cache` and refresh them occasionally, not on every run.
2. **Same artist** (normalized artist names).
3. **Last.fm** `track.getSimilar` / `artist.getSimilar` (free API key, stored in Settings). Optional; phase 3.
4. **Audio features** (tempo, energy, key) via Essentia (essentia.js). Optional; phase 3.
5. **Co-play history** from `play_events`: songs often played in the same session. Phase 4.

Keep the scoring in one readable module, `desktop/src/main/radio/score.js`, with each signal in its own function and weights in one config object.

### 8.2 Building the radio queue on the phone (offline)
Put this in `/shared/radio-queue.js` so it is testable:
- Start from the seed track, take its neighbors, then neighbors-of-neighbors, weighted by score.
- No repeats within the last 30 played songs; at most 2 songs in a row by the same artist.
- Add a little randomness so the same seed gives a different radio each time.
- Lower the weight of tracks the user often skips or ✕'d.
- Extend the queue automatically as it runs low.

### 8.3 Bonus (later)
Mix results that are NOT in the library become "Radio suggestions" on the desktop, with one-click download.

---

## 9. Build phases and acceptance criteria

1. ✅ **Desktop core** (completed 2026-12-10, see completed.MD): binaries script, yt-dlp runner, queue, SQLite.
   *Done when:* pasting a YouTube link produces an MP3 with correct tags, embedded square art, and a
   separate JPG, with live progress, and 3 links queued at once all finish.
2. ✅ **Desktop UI and player** (completed 2026-12-10, see completed.MD): download screen as in the mockup,
   library, playback, tag editing, manual playlists.
3. **LAN server and pairing**: endpoints, auth, CORS, firewall rule, QR code.
   *Done when:* `curl` with a device key can fetch the manifest and an MP3 with a Range request.
4. **PWA shell**: GitHub Pages deploy, install, pairing, OPFS storage, player with Media Session.
5. **Sync engine**: manifest diff, resumable downloads, deletions, playlists both ways, events.
   *Done when:* adding a song on the desktop and tapping Sync now on the phone makes it playable offline.
6. **Radio v1**: YouTube Mix + same artist, neighbors table, phone queue builder, Radio screens.
7. **Radio v2+**: Last.fm, audio features, co-play history, suggestions.
8. **Polish**: permission-denied screen, re-pairing, storage display, error states, packaging the
   desktop app as a Windows installer.

---

## 10. Gotchas

- yt-dlp breaks when YouTube changes; keep it updatable from the UI and show errors clearly.
- Without Deno (or another supported JS runtime), some YouTube formats fail or are missing.
- MP3 conversion re-encodes YouTube's Opus/AAC audio. It's acceptable, but don't transcode twice.
- Chrome may show the Local Network Access prompt only after a user gesture. Trigger the first sync from a button tap.
- The desktop's LAN IP can change; handle "cannot reach computer" with a clear message and a re-pair option.
- ~~`better-sqlite3` must be rebuilt for Electron's Node ABI.~~ Not true for 13.x: it ships a Node-API
  prebuild that loads in Electron 45 as is (verified).
- Downloads are for the owner's personal use.
- **Electron + ESM main:** never `await app.whenReady()` at the top level of `main.js`. Electron waits
  for the entry module to finish before emitting `ready`, so it hangs forever. Use `.then()`.
- **Electron 45 downloads its runtime on first use**, not during `npm install`. With npm workspaces the
  binary is in the root `node_modules`; always launch with `npm start`.
- **Cancelling yt-dlp** must kill the whole process tree (`taskkill /T /F`); yt-dlp.exe starts ffmpeg.exe.
- **Queue scheduling:** a job is still `waiting` in the database for a moment after it starts. Check
  `runningJobs` (already done in `startWaitingJobs()`); `tests/download-queue.test.js` guards this.
- `--no-colors` is deprecated in yt-dlp; use `--color never`.

---

## 11. Start here: Phase 3 (LAN server and pairing)

Phases 1 and 2 are done; read [completed.MD](completed.MD) first. Then build Phase 3 (§6.1): the LAN server,
device auth, CORS, the firewall rule and the pairing QR code.
*Done when:* `curl` with a device key can fetch the manifest and an MP3 with a Range request.
As before, propose installs or new dependencies and wait for the owner's OK before running them. At the end
of the phase, add a Phase 3 section to completed.MD and update this file for Phase 4.

**What already exists to build on**
- `src/main/media/byte-range.js`: `parseByteRange(header, fileSize)` → none / range / unsatisfiable. Tested;
  use it for `GET /tracks/:id/audio`. `media-request.js` `resolveMediaFile(track, id, kind)` has the
  safety rules for which file a track ID may serve (path from the database, file name `<id>.mp3`/`.jpg`).
- `media/media-protocol.js` shows the 200/206/416 response headers that the `<audio>` element accepted.
- Repositories: tracks (`listActive`, `findById`, soft-deleted rows keep `deleted_at` for the manifest),
  playlists (`listActive`, `listTrackIds`). The manifest needs deleted rows too: add a "list all" query.
  `devices` and `play_events` tables exist but have no repository functions yet. `neighbors` stays empty until Phase 6.
- Every change the phone must notice already moves `updated_at` forward (tag edits also change `file_sha256`;
  playlist song changes touch the playlist).
- UI placeholders to replace: `src/renderer/js/status-bar.js` (phone status, LAN address, QR button) and
  `js/views/phone-sync-view.js`.
- Tests: `node --test` in `desktop/tests`. For a hands-on run without touching the real library, start the
  app with `NICPLAYER_USER_DATA_DIR=<empty folder>` (see completed.MD, Phase 2).

**Things Phase 3 will need to decide or build (propose before doing):**
1. **HTTP server:** plain `node:http` (no dependency, a handful of routes) or Express. §2 allows either.
2. **QR code:** needs a library (for example the `qrcode` npm package) unless we write an encoder; check
   the current version and licence before proposing it.
3. **Firewall rule** for Private networks only: `netsh advfirewall firewall add rule … profile=private`
   needs administrator rights (a UAC prompt). Decide with the owner: run it elevated once from the app,
   or show the command for the owner to run.
4. **GitHub Pages origin** for CORS and the URL in the QR code: the owner's `<user>.github.io/<repo>` is not
   known yet. Store it as a setting and ask the owner for the value.
5. **LAN IP choice:** `os.networkInterfaces()` lists VPN and Hyper-V adapters too. Prefer private IPv4 on
   the Wi-Fi/Ethernet adapter, and let Settings override it.
6. **Device keys:** random 32 bytes, store only a SHA-256 hash in `devices.key_hash`; pairing tokens are
   in memory, single-use, 5 minutes. Add a way to unpair a device in Settings / Phone sync.
7. **Local Network Access (Chrome 142+):** verify what the server must answer to the preflight now that the
   older Private Network Access headers were replaced by the permission prompt (§6.2). Verify against
   current Chrome docs; do not rely on memory.
8. **POST /playlists and /events** (phone → desktop): decide conflict rules when both sides changed a
   playlist (for example: newer `updatedAt` wins). Phone-made playlists use `origin = 'phone'`.

**Known issues carried over** (details in completed.MD, Phase 2): yt-dlp error text with non-ASCII
characters is decoded wrongly (`you�re`); YouTube's bot check can fail several parallel downloads (Retry works).
