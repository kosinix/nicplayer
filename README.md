<div align="center">

<img src="pwa/icons/icon-192.png" alt="nicplayer icon" width="96" height="96">

# nicplayer

**No subscriptions. No ads. Just your music.**

Search YouTube or paste a link on your Windows PC, and nicplayer saves the song as a tagged MP3 with album art.
Your Android phone syncs the library over home Wi-Fi and plays it anywhere, with no connection.

[**⬇ Download for Windows**](https://github.com/kosinix/nicplayer/releases/latest/download/nicplayer-setup.exe) &nbsp;·&nbsp;
[**📱 Open the phone app**](https://kosinix.github.io/nicplayer/) &nbsp;·&nbsp;
[**🌐 Website**](https://kosinix.github.io/nicplayer/about/)

<br><br>

<img src="site/screenshots/desktop-search.webp" alt="The desktop app searching YouTube, with play and Download buttons on each result" width="100%">

<br><br>

<img src="site/screenshots/phone-now-playing.webp" alt="Now playing on the phone" height="400">&nbsp;
<img src="site/screenshots/phone-sync.webp" alt="Syncing songs from the computer" height="400">&nbsp;
<img src="site/screenshots/phone-lock-screen.webp" alt="Lock-screen controls" height="400">

</div>

---

## What it does

| On your computer (Windows) | On your phone (Android) |
|---|---|
| Search YouTube and play a result before you save it, or paste a link | Install the app from Chrome in one tap, no app store needed |
| Downloads as a high-quality MP3 | Pair with your computer by scanning a QR code |
| Title and artist filled in for you, and you can edit them | **Sync now** copies new songs, art and playlists over Wi-Fi |
| Square album art embedded in the file and saved as a JPG | Plays fully offline from the phone's own storage |
| Up to 3 downloads at once, with live progress | Lock-screen controls with album art |
| Library with search, a built-in player and playlists | Playlists made on the phone sync back to the computer |
| Keeps the downloader up to date with one click | |

Everything stays on your own devices. There is no account, no cloud and no server in between: the phone talks to
your computer directly on your home network.

## Get started

### 1. Install on your computer

1. Download the [**latest installer**](https://github.com/kosinix/nicplayer/releases/latest/download/nicplayer-setup.exe).
   The [latest release](https://github.com/kosinix/nicplayer/releases/latest) page has the same file, what changed,
   and checksums.
2. Run it. It installs for your user only and does not ask for administrator rights.
3. The installer isn't signed, so Windows SmartScreen may warn you the first time.
   Click **More info → Run anyway**.

The download is about 280 MB because it bundles everything nicplayer needs: yt-dlp, ffmpeg and Deno.
There is nothing else to install.

### 2. Open the computer to your phone

The phone reaches nicplayer on port **8787** of your home network.

- When Windows asks **"Allow access?"**, choose **Allow** on **private networks**.
- If you missed that prompt, open **Phone sync** in nicplayer and click **Add firewall rule**.
  This adds a rule for private networks only. Public Wi-Fi stays closed.

### 3. Pair your phone

You need Android with **Chrome 142 or newer**, on the same Wi-Fi as the computer.

1. On the computer, click **Show pairing QR code** in the status bar.
2. Scan it with the phone's camera and open the link in Chrome.
3. Tap **Install app** to add nicplayer to your home screen.
4. Tap **Sync now**. When Chrome asks for access to devices on your local network, choose **Allow**.

Your songs now play offline. Sync again whenever you add music on the computer.

> **Tip:** give your computer a fixed address on your router (a "DHCP reservation") so the phone always finds it.
> If the address changes, pair again from the Sync screen.

## Troubleshooting

| Problem | What to do |
|---|---|
| Phone says it can't reach the computer | Check that both are on the same Wi-Fi, nicplayer is open on the computer, and **Phone sync** shows the port as open. |
| Phone sync shows the firewall as **blocked** | Click **Add firewall rule** and confirm the Windows prompt. It also removes the block rules Windows adds when "Allow access?" was dismissed. |
| Chrome never asked for local network access, or you denied it | The Sync screen shows how to allow it again in Chrome's site settings. |
| A download fails | YouTube changes often. Click **Check for update** in the sidebar, then **Retry**. |
| The phone app looks out of date | When a new version is ready, a banner appears. Tap **Restart**. |

## Build from source

You need Windows 11 and Node.js 22.12 or newer.

```bash
npm install
npm run fetch-binaries     # downloads yt-dlp, ffmpeg and Deno into desktop/bin and checks their SHA-256
npm start                  # runs the desktop app
```

| Task | Command |
|---|---|
| Desktop tests | `npm test --workspace desktop` |
| Phone app tests | `npm run test:pwa` |
| Serve the phone app and website locally | `npm run serve-pwa` → `localhost:5173/nicplayer/` and `/nicplayer/about/` |
| Build the Windows installer | `cd desktop && npm run dist` → `desktop/dist/nicplayer-setup-<version>.exe` |

The phone app ([`pwa/`](pwa/)) and the website ([`site/`](site/)) are plain files with no build step.
Every push to `master` that changes either one deploys both to GitHub Pages
([workflow](.github/workflows/pages.yml)): the app at `/nicplayer/`, the website at `/nicplayer/about/`.

### Releasing the Windows installer

```bash
npm run release              # picks the version, commits it, creates the tag (pushes nothing)
git push origin master v0.2.0   # the command it prints; starts the release workflow
```

| Command | Version |
|---|---|
| `npm run release` | The version in `desktop/package.json` if it was never released, otherwise the next patch (`0.1.0` → `0.1.1`) |
| `npm run release -- minor` / `major` | Next minor (`0.2.0`) or major (`1.0.0`) |
| `npm run release -- 0.4.2` | Exactly that version |

It asks before changing anything, and refuses when there are uncommitted changes, you're not on `master`, the
tag exists, or the version isn't higher than the last release.

Pushing the tag runs the [release workflow](.github/workflows/release.yml) on a GitHub Windows machine. It
downloads the latest yt-dlp, ffmpeg and Deno, runs every test, builds the installer, and creates a **draft**
release with `nicplayer-setup-<version>.exe`, the same file as `nicplayer-setup.exe`, `SHA256SUMS.txt` and notes
listing the bundled versions. Download the installer from the draft, check it, then click **Publish**. The download
links (`releases/latest/download/nicplayer-setup.exe`, here and on the website) only see published releases, and
switch to the new installer the moment you publish.

The draft also gets `latest.yml` and the installer's `.blockmap`, which the desktop app's auto-updater reads.
Installed apps find the new version only after you publish: by default they download it in the background and
show **Restart to update** (Settings → App updates → "Update automatically" turns that off).

### Project layout

```
desktop/   Electron app: downloads (yt-dlp), library (SQLite), player, LAN server for the phone
pwa/       Phone app (PWA): pairing, sync, offline storage, player
site/      Website (the about page), deployed next to the phone app
shared/    Code used by both
scripts/   Helper scripts for the phone app
tests/pwa/ Tests for the phone app
docs/      Design brief (handoff.md) and build notes (completed.MD)
```

### How it fits together

```
 ┌──────────────── Windows PC ────────────────┐            ┌────────── Android phone ──────────┐
 │  YouTube link → yt-dlp → MP3 + tags + art  │   Wi-Fi    │  nicplayer app (from GitHub Pages) │
 │  SQLite library · player · playlists       │ ◄────────► │  Sync now → saved on the phone     │
 │  LAN server on port 8787 (paired devices)  │   (LAN)    │  plays offline · lock-screen media │
 └────────────────────────────────────────────┘            └───────────────────────────────────┘
```

The phone app is served from GitHub Pages over HTTPS and talks to the computer over plain HTTP on your
network. Chrome allows this through its Local Network Access permission. Each phone gets its own key when it pairs,
and the computer stores only a hash of it. The design brief is in [docs/handoff.md](docs/handoff.md).

## Built with

[Electron](https://www.electronjs.org/) ·
[yt-dlp](https://github.com/yt-dlp/yt-dlp) ·
[FFmpeg](https://ffmpeg.org/) ·
[Deno](https://deno.com/) ·
[better-sqlite3](https://github.com/WiseLibs/better-sqlite3) ·
[qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) ·
[Inter](https://rsms.me/inter/)

## Please note

nicplayer is a personal project for keeping music you're allowed to download. Respect the rights of the people who make
it and YouTube's terms of service. You are responsible for what you download with it.

## License

nicplayer's own code is released under the [MIT License](LICENSE).

The Windows installer also bundles other programs, each under its own license: FFmpeg (GPL-3.0), yt-dlp (Unlicense),
Deno (MIT), better-sqlite3 (MIT), qrcode-generator (MIT) and the Inter font (SIL OFL 1.1). Their full texts and where
to get FFmpeg's source are in [desktop/licenses/](desktop/licenses/THIRD-PARTY-NOTICES.txt). The installed app keeps
them in its `resources\licenses` folder.
