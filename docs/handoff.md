# HANDOFF: yt-dlp Music Player (Desktop + Android PWA)

This document is the full brief for building the app. Read it completely before writing code.
Design mockups (for the human owner; may not be reachable from your environment):
https://claude.ai/artifact/G5K6B6ExjNy9Tzn3NLYbMf

> **Status (2026-12-11): Phases 1–5 are complete (4 and 5 passed the real-phone check). Phases 6 and 7
> (Radio) are deferred by the owner. Phase 8 (Polish: the Windows installer) is complete (owner check passed).
> Every phase is done except Radio; ask the owner what comes next, §11.**
> **2026-12-12: the Download screen has a "YouTube search" tab (default; results can be previewed) next to "YouTube link" (branch `youtube-search`,
> owner check pending); see completed.MD.**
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
| LAN server | Plain `node:http`, `0.0.0.0:8787` (setting `lan_port`), starts with the app (Phase 3). |
| PWA address | `https://kosinix.github.io/nicplayer/` (setting `pwa_url`). CORS allows exactly `https://kosinix.github.io` (Phase 3). |
| QR code | `qrcode-generator` 2.0.4, SVG made in the main process (Phase 3). |
| Firewall | Rule `nicplayer LAN server`: inbound TCP on the port, Private profile only; added from the app via one UAC prompt (Phase 3). |
| Device auth | 32-byte keys, only SHA-256 hashes stored; pairing tokens in memory, single-use, 5 minutes (Phase 3). |
| App updates | electron-updater (GitHub Releases, drafts ignored). Automatic by default, switch in Settings for manual; install refused while downloads run; an older bundled yt-dlp is updated again at startup. |
| Playlist conflicts | Newer `updatedAt` wins; unknown songs are dropped (Phase 3). |
| PWA code | Plain ES modules, no bundler/build step; deployed by `.github/workflows/pages.yml` (only `pwa/`) (Phase 4). |
| PWA storage | OPFS `tracks/<id>.mp3`, `art/<id>.jpg` (temp name → SHA-256 check → `move()`); IndexedDB `nicplayer` with stores `settings`, `tracks`, `pendingEvents`, own small wrapper (Phase 4). |
| Service worker | App shell only; cache first per version. The Pages workflow writes the commit id into `sw.js` (`APP_VERSION`), a new version waits for "Restart" (or the next cold start). Keep `SHELL_FILES` complete; a test checks it (Phase 4, versioned updates after Phase 8). |
| Lock-screen art | `data:` URL with real size; `<img>` uses object URLs (Phase 4). |
| Sync | One "Sync now": events → playlist edits → manifest → deletions → downloads → missing art (Phase 5). |
| Resumable downloads | Streamed into `tracks/<id>.mp3.partial` (commit every 2 MB), `Range: bytes=<size>-` when the record's `partialSha256` matches (Phase 5). |
| Deleted songs | Setting "Remove songs deleted on the computer", default on; a song **playing** keeps its file until the next sync (Phase 5). |
| Remove from phone | Sticks (`keepOffPhone`): Sync never re-downloads it; "On your computer only" list with Download (Phase 5). |
| Phone playlists | IndexedDB `playlists` (database version 2), `changedOnPhone` until sent; manifest replaces the rest (Phase 5). |
| Playsesh | Phone-only automatic playlists of the songs you listen to (tapped or auto-played, added after 30 s), one per calendar day, replayed in the order added; IndexedDB `playseshes` (database version 3, so Radio's neighbors store becomes version 4). A song skipped with Next at 3–30 s leaves the current Playsesh; nothing else takes songs out. That rule has a desktop on/off switch (Settings → "Playsesh (phone)", setting `playsesh_skip_removes`, default on), sent as manifest `phoneSettings: { playseshSkipRemoves }`; the old skip-limit setting is gone (2026-12-12, completed.MD "Playsesh", "Changed the same day"). |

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
    /lan            lan-server.js, cors.js, device-auth.js, manifest.js, phone-changes.js,
                    network-address.js, firewall.js, pairing-qr.js, phone-sync-service.js
  /src/preload      contextBridge API exposed to the UI (preload.cjs)
  /src/renderer     UI: plain ES modules, no framework/bundler (index.html, css/, fonts/, js/, js/views/)
  /scripts          fetch-binaries.js
  /tests            node --test (run: npm test --workspace desktop)
  /bin              bundled binaries: yt-dlp.exe, ffmpeg.exe, ffprobe.exe, deno.exe (gitignored, fetched by a script)
/pwa                static PWA deployed to GitHub Pages (Phase 4: see completed.MD for every module)
  index.html, manifest.webmanifest, sw.js, /js, /js/views, /css, /fonts, /icons
/scripts            serve-pwa.js (local static server for the PWA screens)
/tests/pwa          node --test for the PWA's pure modules (npm run test:pwa)
/site               the about page, deployed at /nicplayer/about/ next to the PWA
/.github/workflows  pages.yml (deploys /pwa, plus /site as about/)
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
> ✅ **Done in Phase 2** (see completed.MD). The footer's phone/LAN items, "Show pairing QR code" and the
> Phone sync screen were filled in by Phase 3.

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
> ✅ **Done in Phase 3.** The API as built (exact request/response shapes, error codes, `hasArt`, the
> `outcome` values of `POST /playlists`) is in completed.MD, "The API as built". Build the PWA against that table.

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
- Check the permission state with `navigator.permissions.query({ name: "local-network" })` (name verified
  against the WICG spec in Phase 3, and **confirmed on the owner's Android phone**; the app still falls back to
  the older `"local-network-access"`) and, if it is denied, show step-by-step instructions for
  re-enabling it in Chrome's site settings.
- Verified in Phase 3: the server needs no special header for this; it is a permission prompt only.
- Never point `<audio>` at the LAN URL. Always download into local storage first, then play from there.

---

## 7. Mobile PWA

> ✅ **§7.1, §7.2 and §7.4 built in Phase 4, §7.3 in Phase 5** (completed.MD). §7.5 screens: Library (Songs only,
> no Artists tab), Playlists (list + one playlist, no "Your radios" row), Sync; no radio items in the song sheet yet.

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

> ⏸ **Deferred (owner's decision, 2026-12-11):** Phases 6 and 7 are on hold. Do not build radio features until
> the owner brings them back. Notes for when it resumes are in §11.5.

### 8.1 Scoring on the desktop
For every track, compute a similarity score against every other track and keep the **top 20 neighbors**
with the reasons. Signals, roughly in priority order:
1. **YouTube Mix:** `yt-dlp --flat-playlist -J "https://www.youtube.com/watch?v=<id>&list=RD<id>"` returns
   related video IDs. If two library tracks appear in each other's Mix → strong link. Cache results in
   `mix_cache` and refresh them occasionally, not on every run.
2. **Same artist** (normalized artist names).
3. **Last.fm** `track.getSimilar` / `artist.getSimilar` (free API key, stored in Settings). Optional; phase 3.
4. **Audio features** (tempo, energy, key) via Essentia (essentia.js). Optional; phase 3.
5. **Co-play history** from `play_events`: songs often played in the same session. Phase 7 (Radio v2+, see §9).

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
3. ✅ **LAN server and pairing** (completed 2026-12-11, see completed.MD): endpoints, auth, CORS, firewall rule, QR code.
   *Done when:* `curl` with a device key can fetch the manifest and an MP3 with a Range request.
4. ✅ **PWA shell** (completed 2026-12-11, see completed.MD; real-phone check passed): GitHub Pages deploy,
   install, pairing, OPFS storage, player with Media Session.
5. ✅ **Sync engine** (completed 2026-12-11, see completed.MD; real-phone check passed): manifest diff, resumable
   downloads, deletions, playlists both ways, events.
   *Done when:* adding a song on the desktop and tapping Sync now on the phone makes it playable offline.
6. ⏸ **Radio v1** (deferred by the owner, 2026-12-11): YouTube Mix + same artist, neighbors table, phone queue
   builder, Radio screens.
7. ⏸ **Radio v2+** (deferred by the owner, 2026-12-11): Last.fm, audio features, co-play history, suggestions.
8. ✅ **Polish** (completed 2026-12-11, see completed.MD; owner check passed): Windows installer
   (`npm run dist`), "Add firewall rule" also turns off block rules on the app. The phone screens were left as
   they are (the owner had no notes from the real-phone check).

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
- **yt-dlp output encoding:** only `--encoding utf-8` works for the standalone exe (`PYTHONIOENCODING` /
  `PYTHONUTF8` are ignored). Already in `common-arguments.js`.
- **Windows "Allow access?" prompt:** if it is ever cancelled for `electron.exe`, Windows adds *block* rules
  that beat the app's allow rule. The Phone sync screen's firewall check reports them ("blocked").
- **`npm install <pkg> --workspace desktop`** from the root fails ("Cannot read properties of null (reading
  'location')"). Run `npm install` from inside `desktop/` instead.
- **Stopping a test run of the app:** killing `npm`/`npx` can leave `electron.exe` running (and port 8787
  bound). Stop it by its PID with `taskkill /PID <pid> /T /F`.

---

## 11. Start here: what's next

Read [completed.MD](completed.MD) first: Phase 8 (and "The API as built" in Phase 3 if you touch the LAN side).

### 11.1 Phases 4 and 5: done
The real-phone check (install, pairing, Local Network Access prompt, lock screen, Sync now, offline playback,
quiet check banner, resumed download, phone playlists) passed on 2026-12-11. For a later real-phone check,
repeat the same steps: push, Pages deploy, firewall rule, scan the QR code, then exercise the new feature.

### 11.2 Phase 8: done (plus Install app and versioned updates)
The owner's check passed on 2026-12-11: the installed app opened the existing library, "Add firewall rule" fixed the
blocked state, the phone synced without pairing again, Update yt-dlp worked. To ship a change to the installed app:
`cd desktop && npm run dist`, then run `desktop/dist/nicplayer-setup-<version>.exe` over the old install.

**After Phase 8, built 2026-12-11 (completed.MD, "After Phase 8"):** a prominent "Install app" button on the
phone, and updates that arrive one whole version at a time with "A new version is ready. Restart". Verified in
desktop Chrome; the **real-phone check** is still to do: push (the Pages workflow writes the version), open the
app on the phone (the old worker is replaced at once; the next launch runs the new version, Sync screen shows
"App version: <commit>"); in Chrome (not the installed app) tap Install app → Chrome's dialog; then push any
small PWA change and check that the banner appears and Restart loads it.

**README and about page (built 2026-12-11, completed.MD "README and the about page"):** `site/` is deployed at
`https://kosinix.github.io/nicplayer/about/`; `pwa/sw.js` leaves `about/` alone, and the app version now comes from
the last commit that changed `pwa/`. Owner still to do: the first GitHub Release with the installer, then check the
page (also on the phone with the app installed) after the push.

**Automated releases (built 2026-12-11, completed.MD "Automated releases"):** `npm run release` picks the version
(never-released current version, else next patch; or `minor` / `major` / `X.Y.Z`), commits it and tags it, without
pushing. Pushing the tag runs `.github/workflows/release.yml` (Windows runner): fetch binaries, all tests,
`npm run dist`, then a **draft** GitHub Release with the installer, `SHA256SUMS.txt` and notes. The owner publishes
it after checking. Not yet run on GitHub: the first real tag push is the test.

**Desktop auto-updater (built 2026-12-11, completed.MD "Desktop auto-updater"):** electron-updater 6.8.11 with
GitHub Releases. Default: background check (10 s after start, every 6 h) and download, then "Restart to update"
in the sidebar (quitting also installs); Settings → App updates → "Update automatically" off makes it all manual.
After an app update, an older bundled yt-dlp is updated again at startup (downloads wait for it). The release
workflow now uploads `latest.yml` and the `.blockmap`. Owner still to do: look at the Settings panel, then the real
update test 0.2.1 → 0.2.2 (0.2.1 must be installed by hand once).

### 11.3 Library page design review (2026-12-12, finished)
**Finished on 2026-12-12 at the owner's request after phase 3.** Built on branch `library-accessibility`: phases
1–3, the "#" column with click to play, and the animated equalizer (completed.MD has a section for each). **Not built:**
phase 4 (View menu items, "Date added" naming, the dashed empty-state border), sortable column headers and
multi-select. They are listed below in case they come back.

A review of the desktop Library page against Apple's Human Interface Guidelines (apple-design skill) produced a
four-phase plan. **Phase 1 (accessibility) is built** on branch `library-accessibility` (completed.MD, "Library
design review, phase 1"). Still to do, in order:

- **Phase 2 is built (2026-12-12)** except sortable headers, which the owner left out (completed.MD, "Library
  design review, phase 2"). Also built: the "#" column with click to play, and the animated equalizer. The original
  phase 2 notes follow for reference:
- **Phase 2, desktop conventions (original plan)** (`popup-menu.js`, `library-view.js`, `track-components.js`, `app.css`; also
  affects Recently added and playlists, so check those):
  - Right-click on a row or card opens the same menu as ⋮ (`openPopupMenu` must accept a point, not only an anchor).
  - Clickable column headers (Title, Artist, Time, Added) with a direction arrow and `aria-sort`; clicking again
    reverses; the sort dropdown stays for the grid and follows the headers; remember key + direction in
    `localStorage`; add Time as a sort key.
  - Selection and keyboard: list as `role="grid"` with a roving `tabindex`; ↑/↓ move, Enter plays, Shift+F10 or the
    Menu key opens the menu, Delete runs "Delete from library…"; single click selects (persistent highlight),
    **but** since 2026-12-12 a single click on a Library row plays it (the owner's choice, see completed.MD "Library
    list: # column"), so selection needs another gesture (e.g. click the row's empty area with Ctrl, or keyboard
    only); ask the owner. Later: Ctrl/Shift multi-select for "Add to playlist".
- **Phase 3, search and robustness** (`library-view.js`): count "12 of 340 songs" while searching; Esc clears,
  Ctrl+F focuses; sticky header + toolbar; reuse row elements by track id instead of rebuilding, debounce search
  ~80 ms, keep focus on the row after Edit (next row after Delete); empty states get buttons ("Download a song",
  "Clear search", "Try again").
- **Phase 4, menu and polish**: View menu items "as Grid" (Ctrl+1), "as List" (Ctrl+2), "Sort by" submenu, Find
  (Ctrl+F) over IPC (`app-menu.js`, `main.js`, `preload.cjs`, update `app-menu.test.js`); "Date added" for both the
  sort option and the column; drop the dashed border on `.empty-state`.
- Left out on purpose: resizable columns, browse by artist. Dark-only appearance is a deliberate choice (media app);
  do not add an in-app appearance switch.

**Next:** every phase is done except Radio (deferred). Ask the owner what comes next: bring Radio back
(§11.5), or more polish (e.g. a smaller ffmpeg build to shrink the 279 MB installer).

### 11.4 Playsesh: built 2026-12-12, real-phone check pending
See completed.MD "Playsesh" for the rules and the owner's checklist. Owner still to do: full desktop `npm test`
(the worktree it was built in had no `node_modules`) and the real-phone check.

### 11.5 Deferred: Radio (Phases 6–7), notes for later
- Tables `neighbors` and `mix_cache` exist (no repository functions); the manifest sends `neighbors: {}`
  (`desktop/src/main/lan/manifest.js`). `play_events` already fill from the phone.
- Open decisions: when the YouTube Mix fetch runs (bot check!) and how often `mix_cache` is refreshed;
  `desktop/src/main/radio/score.js` (one function per signal, top 20 per track); how `/shared/radio-queue.js`
  reaches the deployed `pwa/` (workflow copy, or a copy kept identical by a test as with `playlist-order.js`);
  phone storage for neighbors (IndexedDB version 3); radio screens (§7.5); likes (unliking is not sent, desktop
  likes do not reach the phone).
- Packaging: electron-builder packs the symlinked `nicplayer-shared` workspace with only its `package.json`. Once
  `shared/radio-queue.js` exists and the desktop imports it, check that it is inside `app.asar` (completed.MD,
  Phase 8, "Verified facts").

**Known issues carried over:** YouTube's bot check with parallel downloads (Retry works).
