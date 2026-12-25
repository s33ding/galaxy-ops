# Changelog

All notable changes to this repository. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
There are no numbered releases yet: entries are grouped by date. Sections: Added, Changed, Fixed, Removed, Security.

## Unreleased

### Changed
- Repository renamed on GitHub: `s33ding/Termux-CloudOps` → `s33ding/galaxy-ops` (GitHub redirects the old URL). README title, badges, links, SECURITY.md, issue template and the presentation updated.

### Added
- ruff now also checks PEP 8 whitespace (`W`) and import order (`I`); imports sorted in 14 files.
- README follows the presentation: what lives where, why a phone works (Android is Linux, Termux, ADB, ARM power,
  EC2 cost, smart plugs), overview, a tour of the Drive with screenshots, how the pattern is protected, what was done and why.
- `docs/presentation/`: 14-slide plain-language presentation (English, 16:9, Drive screenshots with IPs covered and book data blurred) `galaxy-ops.pdf`, built from `slides.html` and the
  Mermaid sources in `diagrams/` by `build.sh` (mermaid-cli + headless Chromium).
- `docs/security/architecture.md`: security architecture with a trust-zone figure (Graphviz), the Drive login
  screenshot, Mermaid flows (pattern login, cross-account IAM, Airflow gate, vault, CI) and checks on the live A9.
- `cable_con.sh`: plug a phone in by USB and run it. It finds which phone it is (serial), its Wi-Fi IP and network,
  warns when the PC cannot reach it (e.g. phone on another SSID that the router isolates), turns on adb over Wi-Fi
  and prints the scrcpy and ssh commands. `--screen` also opens scrcpy.
- `screen_wifi.sh` finds the phone's current Wi-Fi IP by itself: over the USB cable (`wlan0`), else from an adb
  Wi-Fi connection to that phone (`ro.serialno`), else the default IP. `PHONE_IP` still overrides it.
- `android_tools/androidmic/`: installer for AndroidMic (phone as PC microphone) on the PC.
- Drive AI chat model "📚 Livros": the CrewAI librarian agent on the PC (`~/levav-it/crewai/knowledge_base`,
  Ollama `llama3.1:8b` + `nomic-embed-text`, pgvector) answers from the books in `Download/Books` and cites title and page.
  PC services `kb-api` (127.0.0.1:8765) and `kb-tunnel` (reverse SSH, phone 127.0.0.1:8765), `tools/kb/install.sh`.
- Online EPUB reader in the Library (`/api/epub/<id>/!toc|<entry>`): chapters in a same-origin iframe with a
  no-script CSP, chapter list, font size, light/sepia/dark theme, position saved per book.
- `tools/notebook/llama_question.py`: ask the notebook's Llama (Ollama as user `my-server`, 127.0.0.1:11434 only)
  over SSH; starts Ollama and pulls the model (`llama3.1:8b` by default) when needed.
- Airflow 3.4.1 on the A32 (`termux/install_airflow.sh`): proot Debian, termux-services service `airflow`,
  SQLite metadata DB, workspace `Download/data_eng` (`airflow/`, `dags/`, `sqlite/`), postgres/amazon/sqlite providers.
- `https://galaxy.ops/airflow/` behind the Drive login (Caddy `forward_auth`) and the PC SSH tunnel
  `airflow-tunnel.service`; Airflow tile on the Drive home screen.
- `phone-keepalive` systemd user service (`tools/keepalive/`): keeps SSH and adb over Wi-Fi up on both phones 24/7.
- `screen_wifi.sh --connect`: set up adb over Wi-Fi without opening scrcpy.
- `screen_wifi.sh` with no phone opens (and `--off`/`--connect` act on) a9, a32 and s21; an unreachable phone is
  skipped. The S21 falls back to port 5555 from its USB cable (serial `RQCRC01CCVE`) when Wireless debugging is off.
- `screen_wifi.sh` unlocks the lock screen with the `.env` secret for that phone (`<phone>=...`, file mode 600,
  git-ignored) when it opens scrcpy: swipe, wait for the password field (uiautomator), type one character at a time,
  one attempt only. `--no-unlock` skips it; `--connect`/`--off` never unlock.
- `ssh_con.sh s21` (SM-G998B, 192.168.15.6, user u0_a372, USB local port 8024).
- `termux/sync_phones.sh`: same `~/.bashrc`, `Download/Scripts/tools` (with `ssh_con.sh`), `~/.ssh/config` and
  phone keys on a9, a32 and s21; `a9`/`a32`/`s21` aliases in the bashrc to jump between phones.

### Security
- Drive's nginx (A9) now also listens on `8443` with TLS (mkcert cert for `192.168.15.51`, same CA as Caddy's
  `galaxy.ops`), so direct-IP LAN access to Drive can be encrypted instead of only plaintext. Port `8090`
  (plain HTTP) stays as-is in parallel: some devices on the LAN may be bookmarked to `http://<phone-ip>:8090`
  and the access-list devices must keep working. Cert/key live in A9 `~/.config/drive/tls/` (600/644), not in
  Downloads. Regenerate when the phone's IP changes: `mkcert <new-ip>` on the PC, then `scp` both files to the
  phone and `nginx -s reload`. The mkcert CA itself is not installed on other LAN devices by this change, so
  `https://192.168.15.51:8443` still shows a certificate warning on them until that's done per device (see
  runbook). `galaxy.ops`/Caddy and the allowlist (`Drive > Configurações > Acesso`) are unchanged. See
  [ADR 0006](docs/adr/0006-drive-tls-on-lan-ip-and-csp-permissions-policy.md).
- Added `Content-Security-Policy` (per-script SHA-256 hashes for the two inline `<script>` tags, no
  `'unsafe-inline'`; `object-src`/`base-uri` `'none'`; `frame-ancestors 'none'`) and `Permissions-Policy`
  (denies camera, microphone, geolocation, sensors, USB, payment, FLoC) to every Drive response, on both
  `:8090` and `:8443`. Found missing by a `nikto` scan; confirmed safe to restrict this tightly because the
  app never requests any of those browser permissions and loads no script/style/font from outside its own
  origin. See [ADR 0006](docs/adr/0006-drive-tls-on-lan-ip-and-csp-permissions-policy.md) and the updated
  entries in [threat-model.md](docs/security/threat-model.md).
- Phone-to-phone SSH is now a full shell (was SFTP only, `restrict,command=sftp-server`): a compromised phone
  can run commands on the other two. S21 (192.168.15.6) added with SSH to the A9 Drive access list.
- Repository governance: SECURITY.md, CONTRIBUTING.md, CODE_OF_CONDUCT.md, CODEOWNERS, issue and PR templates,
  Dependabot, `docs/` (architecture, runbooks, backup, threat model, data dictionary, ADRs, assessment).
- CI: ruff, shellcheck, pytest with a coverage gate, gitleaks on full history, pip-audit, SBOM (SPDX),
  dependency review, CodeQL, OpenSSF Scorecard.
- Unit tests (88) for the login lockout, the pattern Lambda, the access list, share links, the scanner scope and
  the read-only SQLite browser.

### Changed
- Airflow listens on the A32 loopback only and has no login of its own; the Drive session is the gate.
- Airflow keys (fernet, JWT, API) moved out of `airflow.cfg` into A32 `~/.config/airflow` (mode 600).

### Fixed
- `ssh_con.sh`: dropped the password fallback for a refused key (sshd is key-only now); the key goes back over adb.
- A9 sshd is key-only now (`sshd_config.d/00-keys-only.conf`: no password or keyboard-interactive); also in
  `termux/termux_setup.sh` for new phones. Checked: key login works, password login gets `Permission denied (publickey)`.
- ADR 0006 deployed on the A9 (was only in the repo): HTTPS on `:8443`, CSP and Permissions-Policy on `:8090`/`:8443`.
  CSP now allows `frame-src` for the embed players `media.js` uses (they would have been blocked). New
  `tools/drive_tls.sh` makes the cert for all the phone's IPs (`drive.pem`, no IP in the file name).
- Runbook: the 8443 section was duplicated, and it told to copy the mkcert `rootCA-key.pem` to other machines; now only `rootCA.pem`.
- Biblioteca: "⬇ Baixar" for EPUB too (was PDF only) and on the featured book at the top, next to "📖 Ler".
- `install_airflow.sh`: proot-distro 5.11 rejects `--kill-on-exit` and moved its rootfs folder.
- `sv restart airflow` left the old Airflow running (proot does not forward TERM): service `control/t` script.
- `screen_wifi.sh`: shellcheck SC1087 in `wifi_ok`.
- Missing shebangs in `iot/take_photo.sh`, `iot/other_sensors/*.sh`, `termux/create_bashrc.sh`.
- Unused imports and variables in the Drive backend (ruff F401/F841).

### Security
- `requirements-dev.txt` pins pytest 9.2.0 (8.4.2 has PYSEC-2026-1845).

## 2026-12-12
- Drive: home screen, three.js login, exponential backoff with Telegram alerts, Cinema and Music pages,
  share by QR code, SQLite viewer, redesign. `ssh_con.sh` finds the phone by MAC when its IP changes.
  See `git log --until=2026-12-12` for the full list.

## 2023-09-23
- First version: Termux sensors to S3, Lambda to DynamoDB (Integrative Project 4).
