# Drive: your files from the phone, in the browser

A static site (HTML/CSS/JS, no framework) served by nginx, plus a small Python
backend (standard library only) with two storages, picked with the tabs at the top:

| Tab | Storage |
|---|---|
| 📱 Downloads | the phone's `/storage/emulated/0/Download` |
| SeaweedFS (optional, currently off) | SeaweedFS through its filer (`127.0.0.1:8888`), with the S3 buckets in `buckets/`. Shown only when config.json has `"seaweed_filer"` |

```
browser ──► nginx :8090 ──► static/        (site + three.js in static/vendor)
                      └──► /api/ ──► server.py on 127.0.0.1:5000 ──► Downloads folder
                                                                └──► SeaweedFS filer 127.0.0.1:8888
```

What you can do on the page:
- **Home screen** after login: big app icons in the centre (Arquivos, Fotos, SQLite, Enviar, plus one icon per
  Downloads folder; Sitrep and Sair stay in the top bar), a greeting and the phone status. The logo and "Início" go back to it.
- **Login:** three.js radar in the theme colours on desktop (sage rings, orange sweep, embers; `bg.js`, three.js
  downloaded by `setup_drive.sh` with the npm checksum); phones get a plain dark gradient (no image is loaded).
- **Wrong passwords:** exponential backoff per IP in SQLite (`backoff.py`): 5 tries, then locked 30 s, then every
  error locks 3x longer (90 s, 270 s, ... max 6 h), with a countdown on the login. Telegram alerts for wrong passwords
  and lockouts (`notify.py`, bot token and chat id from SSM, max one message per IP per minute, never the password).
- **Cinema and Música** (`media.js`, `/api/media`): video and music libraries from the folders with the film and music icons.
- Browse folders. The location is in the URL (`#/local/Books`), so back, forward, reload and bookmarks work.
- Search the current folder (`/`), sort by name, size or date (click the header, remembered), go up with ⬆ or Backspace.
- Preview without downloading: images, video and audio (with seeking), PDF (new tab), text and code (first 512 KB).
  Use ← → to move between files and Esc to close.
- Upload: button, drag and drop anywhere, or paste (Ctrl+V). Shows progress and speed, and can be cancelled.
  An existing name becomes `name (1).ext`.
- New folder, rename, delete, download. Notifications replace browser popups.
- Disk bar (Downloads).
- **Cinema** (`#/cinema`): the videos in the Downloads folder(s) with the film icon (e.g. `Cinema`; a rename keeps it, the icon is in SQLite). Without one, all of Downloads minus lock-icon (private) folders like `PORN`, as a hero banner plus poster rows: continue
  watching (position kept in the browser), recently added, and one row per folder. Click plays fullscreen with
  autoplay of the next video in the row. The search box filters.
- **Biblioteca** (`#/books`, the folder with the book icon, e.g. `BOOKS`): Netflix-style. Hero with a big cover
  ("Continue lendo" or a daily pick), rows: continue reading, recently added, one row per subfolder (shelf).
  Covers (`books.py`, `/api/cover`): PDF first page (poppler `pdftoppm`), EPUB embedded cover, never cropped;
  other formats get a typographic cover. Title/author from EPUB metadata or the file name. `Book (2).pdf` copies
  are shown once. Click = details (Ler / Baixar, same shelf); PDF opens in the browser, EPUB/MOBI download.
- **AI** (`#/ai`, home icon that replaced "Enviar"; upload is still ▲ in the top bar): chat with Claude Haiku via
  Bedrock (`bedrock.py`, no boto3: hand-rolled SigV4 over `urllib`, since boto3 is not installed on the phone).
  `POST /api/ai` ({"messages":[...]} -> {"reply": "..."}), 2 s cooldown per session, 4000 chars/message, last 20
  turns kept. Credentials (`roberto-security-agent`, a different AWS account, scoped to just one Bedrock model) live
  as SecureStrings in the home account's SSM (`termux-bedrock-access-key` / `-secret-key`), read with the Termux
  IAM user's own SigV4 call to SSM (policy `ReadBedrockChatKey` in `aws/iam_policies/termux_user.json`).
- **Config** (home icon ⚙): profile picture (re-encoded to a 256 px JPEG without EXIF/GPS, stored as a BLOB in
  `drive.db` table `profile`; shown in the top bar and on the home screen, never on the login screen) and theme picker (Galaxy, Meia-noite, AMOLED, Floresta, Violeta, Claro). Saved in SQLite
  (`drive.db`, table `settings`, `settings.py`), so every device gets the same theme; only known values are accepted. The login screen
  follows it too: public `GET /api/theme` (theme id only), applied before the first paint, and the 3D radar takes its
  colours from the theme.
- **Wrong extensions:** audio/video is sent with the type of its real container (magic bytes), e.g. a WebM saved as
  `.mp3` plays as `audio/webm`. Inside a music folder, `.webm` / `.mp4` files are listed as songs.
- **SQLite** (`#/sqlite`): every `.db`/`.sqlite` in Downloads, plus the Drive's own `drive.db` (read-only; the
  authorizer makes `auth.salt`, `auth.hash`, `sessions.token_hash` and `shares.token` read as NULL, even in SQL).
- **Música** (`#/music`, Spotify look): the songs in the folder(s) with the music icon (e.g. `Música`): header, folder
  cards, track table; `#/music/<folder>` is an album page. Album art embedded in the files (ffmpeg), volume slider. Grouped by folder (album-style cards), play one, a folder, all, or shuffle.
  The player bar stays while you switch sections (play/pause, prev/next, seek, shuffle, repeat, space bar, lock-screen
  controls through the Media Session API). Formats: mp3, m4a, flac, ogg, opus, wav, aac.
- **Folders as icons (SQLite):** the home screen shows the real folders of Downloads (Books, Cinema, Música, ...) as big
  icons. **Editar** turns on edit mode: tap a folder to rename it (the real folder is renamed on the phone), pick one
  of 24 icons or any emoji, pick a colour, hide it, move it, or drag to reorder. Everything is kept in `drive.db`,
  table `folders` (`folders.py`): the disk decides which folders exist, SQLite remembers icon, colour, order and
  visibility. A folder renamed outside the Drive (Termux) keeps its icon (same inode), new folders get a default
  icon guessed from the name, removed ones disappear. API: `GET /api/folders?path=`, `POST /api/folders/style`,
  `POST /api/folders/order`; `/api/rename` updates the table too. Cinema and Música are ordinary folders now.
- **Network scanner (backend, `netscan.py`, nmap):** inventory of the devices on the home network, in SQLite
  (`net_hosts`, `net_scans`). Needs `pkg install nmap` (no root: connect scans; MACs come from `/proc/net/arp`,
  manufacturers from nmap's prefix list; random private MACs are labelled as such). **Scope:** only the subnet the
  phone is on (e.g. 192.168.15.0/24); other addresses, hostnames and options are refused. Fixed profiles, no
  scripts: `discover` (who is online, ~6 s), `quick` (top 100 ports), `ports` (your list, max 2000), `services`
  (`-sV` light, one device). One scan at a time, 5 s apart. A device never seen before triggers a Telegram alert
  (after the first scan, which is the baseline). API (login required): `GET /api/net/hosts`,
  `POST /api/net/scan?profile=discover|quick|ports|services&target=&ports=`, `GET /api/net/scan?id=`,
  `POST /api/net/label?ip=&label=`. Extra private ranges can be allowed with `"net_allow": [...]` in config.json.
- **Move by dragging (Arquivos):** drag a file, photo or folder (list row, gallery tile or folder button) onto a folder,
  onto a breadcrumb, onto the ↑ button or onto the top "Arquivos" tab. Select several first to drag them together.
  A message offers "Desfazer". On a phone use Selecionar, then "Mover…" (folder picker). The server refuses moving a
  folder into itself or into its own sub-folder and never overwrites (`POST /api/move?path=&to=`, `move.js`); a moved
  folder keeps its icon and colour. On the home screen, drag the folder icons to reorder them (mouse; on a touchscreen,
  hold the icon and use ◀ ▶).
- **Easy delete:** 🗑 in the viewer (or `Delete`, then it jumps to the next photo); **Selecionar** (or a long press on
  the phone) to pick many files in the list or gallery and delete them with one confirmation.
- **Share by QR code:** ⤴ on a file (list or viewer) makes a temporary link (1 h, 24 h or 7 days) and its QR code.
  Another phone on the same Wi-Fi scans it and downloads that one file without the password. Links point to the
  phone's LAN address (`http://<phone-ip>:8090/api/s/<token>`, or `public_host` in config.json), use a random
  128-bit token, and are stored in SQLite (`drive.db`, table `shares`). QR SVG made by `segno` (`shares.py`).
- **SQLite viewer:** click a `.db`/`.sqlite` file: tables and views with row counts, data grid (100 rows per page,
  sort by column), structure (columns + CREATE), and a SQL tab (Ctrl+Enter). Read-only: `mode=ro`, `query_only`,
  an authorizer that denies writes, 500-row and 3-second limits (`dbview.py`).
- **Gallery tabs (optional):** extra folders in `config.json` `"stores"`, e.g. `{"id": "x", "label": "X", "root": "~/x",
  "view": "gallery"}` (always opens as an elegant gallery). The old Prn tab (`~/prn`) was removed; its files are still there.
- **Gallery** (▦ / ☰ button or `G`): square thumbnails grouped by month, newest first, folders as chips on top.
  Turns on by itself in folders that are mostly photos/videos (manual choice remembered per folder).
  Thumbnails: 320 px JPEG made on the phone by `thumbs.py` (Pillow for images, ffmpeg frame for videos, ▶ badge),
  cached in `~/.cache/drive-thumbs`, at most 2 generated at a time, cached by the browser for a week.
- **Viewer:** counter `12 / 361`, date and size, tap a photo to zoom to full size, preloads the next/previous
  photo, video poster from the thumbnail, swipe and ← → between items.
- **Phones:** no 3D animation (three.js is not even downloaded on touch screens or below 700 px), no scanline
  overlay, icon-only top bar, floating ▲ upload button, 56 px rows with size and date under the name, full-screen
  preview with swipe left/right, full-screen SITREP, status bar with CPU/MEM/BAT, safe areas for notches,
  16 px inputs (no iOS zoom).
- **Look:** clean Apple-like layout (site-builder `apple` design system: system font, pill buttons, glass top bar,
  `cubic-bezier(.28,.11,.32,1)`) in the galaxyops palette: charcoal-green slate, sage, orange accent. Login with the
  mascot as avatar, logo, favicon and empty-state picture.
- **SITREP (phone telemetry):** live gauges in the status bar (CPU, MEM, TMP, BAT, every 5 s). Click the bar,
  ◉ SITREP or press `S` for the panel (every 2 s): per-core clock, memory and swap, temperatures, battery,
  services (sshd, nginx, postgres, seaweedfs, crond, drive) with uptime, and the top 6 processes.
  Android 8 blocks `/proc/stat`, so "CPU" is the average clock of the cores (current / max). "SERVIDOR (TERMUX)"
  is the exact CPU share of the Termux processes. See `sysinfo.py`.

## Install (inside Termux)
```
bash setup_drive.sh
```
It copies the app to `~/.local/share/drive` and downloads three.js (version pinned in
`THREE_VERSION`, checked against the npm registry sha512). It then creates a random password,
which is **printed once**, installs the nginx site, and starts the backend.
Re-running it updates the code and keeps the password.

Open `http://<phone-ip>:8090`, log in, and drag files onto the page to upload.

## Commands (Termux)
| Command | What it does |
|---|---|
| `drive-start` / `drive-stop` / `drive-restart` | Control the backend (`~/.local/share/drive/server.pid`, log in `server.log`) |
| `drive-passwd` | New random password (printed once) |
| `drive-passwd --ask` | Type your own password |
| `drive-passwd --file p.txt` | Use the first line of a file (delete the file afterwards) |
| `drive-passwd --store sqlite` | Keep the hash in SQLite (`drive.db`, current). Also `--store postgres` or `--store file`; remembered in config.json |
| `drive-passwd --root /path` | Serve another folder |

`~/.bashrc` runs `drive-start` when Termux opens.

## Security
- Only a PBKDF2-SHA256 hash (300k iterations, random salt) is stored, never the password.
  Current setup: SQLite `~/.config/drive/drive.db` (mode 600, table `auth`, one row: salt, iterations, hash,
  updated_at), through `sqlite_auth.py` (Python's built-in sqlite3, no database server).
  The server reads it on every login, so `drive-passwd` works without a restart.
  Other stores: `--store postgres` (PostgreSQL `drive.auth`, `pg_auth.py`) or `--store file` (config.json).
  With `--store file`, the hash is kept in `~/.config/drive/config.json` (mode 600) instead.
- Session: random token in an `HttpOnly; SameSite=Strict` cookie, valid 7 days, stored as a SHA-256 hash in SQLite (`drive.db`, table `sessions`), so a restart keeps you logged in.
- 5 wrong passwords from one IP in 5 minutes returns 429.
- Paths are resolved inside the served folder. `../` returns 403.
- SeaweedFS: the filer internals `/etc` and `/topics` are hidden and blocked (403), and `/buckets` cannot be deleted or renamed.
  The filer stays on 127.0.0.1, and the Drive login protects it.
- Previews (`inline=1`) only render images (not SVG), audio, video and PDF. Text, HTML, SVG and scripts are sent as
  `text/plain` with `Content-Security-Policy: sandbox`, so an uploaded file cannot run code on the site.
- Speed: nginx gzips text (three.js 2.1 MB -> 0.43 MB). `app.js`, `style.css` and `media.js` get `?v=<sha1>` from
  `setup_drive.sh` and are cached for a year; images and three.js for 30 days; `index.html` is revalidated (304).
  Sessions are checked in memory after the first SQLite lookup; service status is refreshed every 15 s.
- The backend only listens on 127.0.0.1. nginx is the only way in.
- **Plain HTTP:** the password crosses the home Wi-Fi unencrypted. Use it only on the home network.
  Before exposing it to the internet, put it behind HTTPS (Cloudflare Tunnel, see TASKS.md Phase 3).

## API
| Method | Path | Notes |
|---|---|---|
| POST | `/api/login` | `{"password": "..."}` |
| POST | `/api/logout` | |
| GET | `/api/files?path=dir` | list folder and free disk space |
| GET | `/api/download?path=file` | |
| PUT | `/api/upload?path=dir&name=file` | raw body; an existing name becomes `name (1).ext` |
| POST | `/api/mkdir?path=dir&name=new` | |
| POST | `/api/rename?path=f&name=new` | same folder; 409 if the name exists |
| DELETE | `/api/files?path=file` | local: file or empty folder; seaweed: file or folder with contents |
| GET | `/api/stores` | available storages |
| GET | `/api/thumb?path=f` | 320 px square JPEG thumbnail of an image or video (local store), ETag + 7-day cache |
| GET | `/api/db/tables?path=f.db` | SQLite (read-only): tables, columns, row counts |
| GET | `/api/db/rows?path=f.db&table=t&offset=0&limit=100&order=c&desc=1` | rows, paged |
| POST | `/api/db/query?path=f.db` | `{"sql": "SELECT ..."}`, max 500 rows / 3 s |
| POST | `/api/share?path=f&hours=24` | temporary public link + QR (SVG) for one file |
| GET | `/api/s/<token>` | **public**: the shared file, until the link expires |
| GET | `/api/system` | telemetry: CPU clock per core, server CPU %, memory, swap, temperatures, battery, services, top processes (cached 2 s) |

All file endpoints take `store=local` (default) or `store=seaweed`. `download` accepts `inline=1` (preview) and `Range`.

```
curl -c jar -X POST -d '{"password":"..."}' http://<phone-ip>:8090/api/login
curl -b jar -T movie.mp4 "http://<phone-ip>:8090/api/upload?path=&name=movie.mp4"
```
