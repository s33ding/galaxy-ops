# AGENTS.md

Notes for AI agents (Kiro, Claude, etc.) working on this repo and on Roberto's phone.
Read this first. It tells you how to get a shell inside Termux without asking the user to type.

## Environment
- PC: Fedora Linux x86_64, KDE (Konsole, also `ptyxis`), Wayland. Installed: `adb`, `scrcpy`, `gh` (account `s33ding`, SSH).
- Phone: Samsung Galaxy A9 2016, `SM-A910F`, serial `b2c95802`, Android 8.0.0, arm64-v8a.
- Phone Wi-Fi IP on the home network: `192.168.15.51` (DHCP, may change: check with `ip -4 addr show wlan0`).
- Termux: F-Droid build 0.118.3 (`com.termux`), plus Termux:API (`com.termux.api`). User `u0_a183`.
- Termux has storage permission (granted with `adb shell pm grant`).
- The user often runs `scrcpy -w` and watches the phone screen live.
- The user writes in Portuguese (BR) and English. The phone keyboard is Português (BR).

## 1. Fast path: SSH into Termux (preferred)
The PC key `~/.ssh/id_ed25519.pub` is in Termux `~/.ssh/authorized_keys`. sshd listens on port 8022.

sshd is key-only (`$PREFIX/etc/ssh/sshd_config.d/00-keys-only.conf`); a refused key is fixed over adb by `ssh_con.sh`.
Drive HTTPS cert for `:8443`: `tools/drive_tls.sh` (A9 on USB; covers all its IPs).
sshd is supervised by termux-services (`sv status sshd`, needs `SVDIR=$PREFIX/var/service` in SSH sessions).
`ssh-on` / `ssh-off` (scripts in `Download/Scripts/tools/`, aliases in the bashrc) turn it on and off. `~/.ssh_off` = off on purpose: do not turn it back on without asking.
PostgreSQL: uninstalled (backup of the last dump in `~/backups/postgres-*.sql.gz`). Reinstall: `termux/install_postgres.sh`.
PC Postgres from the phone: `pgt` (psql, role and schema `termux` in the PC knowledge_base DB, password in `~/.pgpass`).
Needs `pg1` and `tools/pg_termux/tunnel.sh on` on the PC (reverse ssh tunnel to phone 127.0.0.1:5434). Setup/rotate: `tools/pg_termux/setup.sh`.
SeaweedFS: uninstalled (no `weed`, no service, no `home` AWS profile). Reinstall with `termux/install_seaweedfs.sh`,
then add `"seaweed_filer": "http://127.0.0.1:8888"` to the Drive config to get its tab back.
Phone on the USB cable, any network: `./cable_con.sh [a9|a32|s21] [--screen]` finds its IP, checks the PC reaches it, turns on adb Wi-Fi.
Screen without cable: `./screen_wifi.sh [a9|a32|a3|s21|s2] [--off]` (no phone = all three) (needs `adb tcpip 5555` from that phone's USB once per boot; the script does it).
`./ssh_con.sh [a9|a32|a3|s21|s2] [--wifi|--usb] [cmd]` in the repo root tries Wi-Fi, then USB, and starts sshd by typing into Termux if needed.
24/7: systemd --user service `phone-keepalive` (`tools/keepalive/`, install/undo `install.sh [--uninstall]`) runs both
scripts every 60 s for a9 and a32 (`screen_wifi.sh --connect` = adb Wi-Fi without scrcpy). It respects phone `~/.ssh_off`;
pause a phone with `~/.config/phone_keepalive/<phone>.pause`. Logs: `journalctl --user -u phone-keepalive -f`.
Without a phone it asks in a terminal and uses a9 when not interactive.
Livros chat: Drive AI model `kb:livros` -> phone 127.0.0.1:8765 -> PC `kb-tunnel` (ssh -R) -> PC `kb-api`
(`~/levav-it/crewai/knowledge_base/kb_api.py`, CrewAI librarian + Ollama + pgvector, needs `pg1`). `tools/kb/install.sh [--uninstall]`.
Never bind kb_api to 0.0.0.0. Books are added with `crew.main library` there (reads A9 `Download/Books` over ssh).
Airflow on the A32: `termux/install_airflow.sh` (proot Debian `/opt/airflow`, service `airflow`, 127.0.0.1:8085 only).
Workspace `/storage/emulated/0/Download/data_eng` (`airflow/` = AIRFLOW_HOME with SQLite airflow.db, `dags/`, `sqlite/`).
Keys (fernet, jwt, api) only in A32 `~/.config/airflow` (600), never in data_eng. Airflow has no password of its own:
https://galaxy.ops/airflow/ goes through Caddy `forward_auth` (Drive session) + PC tunnel `airflow-tunnel.service` (18085).
Never bind Airflow to 0.0.0.0. Old install kept as backup in A32 `~/airflow`. A32 has no `~/.aws` yet.
S21 Ultra (SM-G998B, `RQCRC01CCVE`, Android 15): `ssh s21` / `ssh s21-usb` (192.168.15.6, user u0_a372, USB local port 8024).
All three phones: same bashrc and `Download/Scripts/tools` via `termux/sync_phones.sh`; full shell between phones
(`a9`, `a32`, `s21` aliases in Termux). The A9 sshd only admits IPs ticked "SSH" in Drive > Configurações > Acesso.
A32 (SM-A325M, `RQ8R70042LW`): `ssh a32` / `ssh a32-usb`
(192.168.15.31, user u0_a290, USB local port 8023), Termux set up like the A9 (same bashrc, termux-services).
The PC `~/.ssh/config` also has two aliases:
```bash
ssh termux        # Wi-Fi: 192.168.15.51:8022, user u0_a183
ssh termux-usb    # USB: runs `adb forward tcp:8022 tcp:8022` by itself (ProxyCommand + nc)
```

The phone has its own key `~/.ssh/id_ed25519` (`termux@SM-A910F`), loaded into a shared
ssh-agent by `~/.bashrc`. It is not added to GitHub unless the user asks.

Termux `~/.bashrc` (from `termux/my_bashrc.txt`) starts sshd and nginx, takes a wake lock, and
opens interactive shells in `/storage/emulated/0/Download`. Storage permission was granted with
`pm grant`. Non-interactive `ssh termux 'cmd'` runs in `~` (the bashrc returns early).

If the connection is refused, sshd is not running (for example after a reboot). Start it with
the typing method below: type `sshd` and press Enter.

## 2. Fallback: type into Termux through adb
`adb shell` runs as `shell`, not as Termux. `run-as com.termux` does not work (release build).

```bash
adb shell input keyevent 224                                  # wake screen
adb shell am start -n com.termux/.app.TermuxActivity          # open Termux
sleep 3
adb shell "input text 'sshd'"                                 # spaces must be written as %s
adb shell input keyevent 66                                   # Enter
adb exec-out screencap -p > /tmp/phone.png                    # check the result
```

Rules for `input text`: write each space as `%s`, wrap the string in single quotes inside
`adb shell "..."`, and avoid `"`, `` ` ``, `$`, `(`, `\`. `&&`, `>`, `~`, `:`, `=` work.
Use it only to bootstrap, then switch to SSH.

## Installed in Termux
Python: see `requirements.txt` (Termux) and `requirements-crewai.txt` (crewai runs in proot Debian, Python < 3.14).
`drive-start` must not use `cd ... && nohup ... &` (backgrounds a subshell: wrong pid, ssh hangs): `cd` on its own line.
Full `pkg upgrade` done, plus: `openssh git curl wget python nano jq termux-api android-tools nginx nmap poppler`.
Reproduce on a fresh Termux with `termux/termux_setup.sh` (set `PUBKEY=...` to authorize a key).

Pitfalls:
- Android has no `/tmp`: use `$PREFIX/tmp` (`TMPDIR`). Go programs may need a flag for it.
- Termux has no `openssl` CLI (use Python `hashlib`). `pkill -f <pattern>` inside `ssh termux '...'` kills
  your own ssh shell when the pattern is in the command line. Use pid files or `pgrep -x`.
- Phone Wi-Fi power saving: while idle the phone stops answering ARP, so PC to phone fails (ARP `INCOMPLETE`) even though
  phone to PC works. Any packet from the phone fixes it (`adb shell ping -c2 <pc-ip>`). `ssh_con.sh` does this by itself.
- Known pitfall: installing a package on an outdated Termux fails with
`CANNOT LINK EXECUTABLE ... cannot locate symbol "_ZNSt6__ndk1..."`. Fix it with
`pkg upgrade -y -o Dpkg::Options::=--force-confnew`, then reinstall.
The `cannot get content of python-tkinter` exception during install is harmless.

## Home server
- PC: https://galaxy.ops and https://drive.galaxy.ops -> phone :8090 (Drive site), https://hello.galaxy.ops -> phone :8080. Caddy (systemd) on 127.0.0.1:80/443,
  mkcert certificate, `/etc/hosts` entry. Setup and undo: `home_server/galaxy_ops/setup_galaxy_ops.sh [--uninstall]`.
  Never commit or print the mkcert CA key (`mkcert -CAROOT`).
- nginx serves a hello world page at `http://192.168.15.51:8080`. Files are in `home_server/`.
- Drive (`home_server/drive/`): `http://192.168.15.51:8090`. nginx serves the static site and proxies `/api/` to
  `server.py` on 127.0.0.1:5000 (Python stdlib). It serves `/storage/emulated/0/Download`. Password hash in
  `~/.config/drive/config.json`. Commands: `drive-start|stop|restart|passwd`. Deploy changes with:
  `D=/storage/emulated/0/Download/Scripts/termux-proj/drive; tar -C home_server/drive -cf - --exclude=draw_patterns.json --exclude=__pycache__ . | ssh termux "tar -xf - -C $D && bash $D/setup_drive.sh"`
  (`draw_patterns.json` is PC-side draw_cipher config, names only; it has no use on the phone, so it stays out of Download).
  Never print or commit the password. `drive-passwd` makes a new one if the user lost it.
  Login: backoff per IP in drive.db (`login_backoff`, clear a row to unlock), Telegram alerts via `notify.py`.
  The hash is in SQLite `~/.config/drive/drive.db` (`auth_store: sqlite` in config.json, mode 600). Do not read the user's password files.
  Pattern login: `"auth_mode": "pattern"` and `"patterns": {"login": "galaxy-ops-login", "gpg": "galaxy-ops-gpg"}` in config.json.
  `pattern_auth.py` sends the pattern to Lambda `galaxy-ops-login` (account private); the phone can only invoke it
  (profile `galaxy-ops` = role `termux-galaxy-ops-login`) and cannot read the hash, `binary-house` or the bot token.
  The Lambda locks the pattern on the 5th error (5 min, then 30 min, 2 h, 1 day, 1 month; per name, table
  `galaxy-ops-login-backoff`; unlock early: delete the item for that name from the PC) and
  sends every Telegram alert (`notify.py` calls it). Code and IAM: `tools/aws/galaxy_ops_login/deploy.sh`.
  Cofre (`locker.py`, 🔒/🔓 on each row of the local store): locks a file into `<name>.gpg` or a folder into
  `<name>.tar.gpg` (gpg symmetric AES-256). The passphrase comes from the Lambda (action `locker_key`) only for the
  right `galaxy-ops-gpg` drawing; it is HMAC(binary-house, "galaxy-ops-locker|v1"), the same for every item, so any
  locked file also opens with plain gpg. Lock checks the decryption before deleting the original. Change the pattern from the PC with draw_cipher
  (`server.py --settings home_server/drive/draw_patterns.json`). Back to password: remove `auth_mode` and `drive-restart`.
- Web root: `$PREFIX/share/nginx/html`. Config: `$PREFIX/etc/nginx/nginx.conf`.
- Termux has no root, so only ports >= 1024 work.
- After a reboot, opening the Termux app once starts sshd, nginx and Drive (via `~/.bashrc`).
  Use `pgrep -f "nginx: master"`, not `pgrep -x nginx` (nginx renames its process).
  To automate this, install Termux:Boot from F-Droid and add a script in `~/.termux/boot/` (ask the user first).

## Network scanner
- `home_server/drive/netscan.py`: nmap on the phone, home subnet only (validation refuses anything else). Do not widen
  the scope, add nmap scripts or pass user-supplied options. Inventory in `drive.db` (`net_hosts`, `net_scans`).

## AWS
- IAM user `termux` (account s33ding, no console). Inline policy `termux-device` = `aws/iam_policies/termux_user.json`:
  full access (`s3:*`) to bucket `s33ding-termux` only, list bucket names, invoke Lambda `ec2-control`. Other buckets are denied.
- Telegram bot SecureStrings live in account **private** (us-east-1): `termux-tel-api-hass` (unused), `termux-tel-bot-token`,
  `termux-tel-bot-user`, `termux-tel-chat-id`. Only Lambda `galaxy-ops-login` reads token and chat id; the phone has no access.
  Read: `aws ssm get-parameter --name <name> --with-decryption --query Parameter.Value --output text`.
  Never print the values. Secrets do not belong in Downloads: if the user drops one there, move it to SSM and delete the file.
- Its access key is in Termux `~/.aws/credentials` (`[default]`, region us-east-1, mode 600). Never print or commit it.
- Rotate: `aws iam create-access-key --user-name termux --profile s33ding` piped straight into the phone file,
  then `aws iam delete-access-key` for the old one. Admin work uses the PC profile `s33ding`, never the phone.

## adb from Termux to the same phone
Android 8 has no Wireless debugging. From the PC, after each phone reboot: `adb tcpip 5555`.
Then in Termux: `adb connect localhost:5555` and accept the prompt on the phone.

## Repo layout
- `android_tools/`: adb (PC and Termux), scrcpy (PC) and uad-ng (PC) installers.
- `home_server/`: nginx hello world on Termux.
- `termux/`: Termux setup scripts (run on the phone).
- `aws/`, `iot/`: the original Termux to AWS project.
- `tools/`: keepalive service, login Lambda + IAM, pg tunnel, adb helpers. `tests/`: pytest (no network, no phones).
- `docs/`: architecture, requirements, runbooks, backup, threat model, data dictionary, ADRs, assessment against the
  repository criteria PDF (`docs/assessment.md`). Update the runbook and CHANGELOG when you change a command or port.
- Checks before finishing a change: `ruff check .`, `shellcheck --severity=error` on changed `.sh`, `python -m pytest --cov`.

## Cautions
- Ask before: `git push` (public repo), exposing ports to the internet (router port forwarding),
  granting permissions, uninstalling apps on the phone.
- UAD-ng: suggest only **Recommended** packages.
- Never commit private keys or tokens. Only public keys belong in `authorized_keys`.
