# Termux setup (run on the phone)

| File | What it does |
|---|---|
| `termux_setup.sh` | Full upgrade, base tools (openssh, git, python, jq, termux-api, android-tools), starts sshd on port 8022. Set `PUBKEY="ssh-ed25519 ..."` to authorize a PC key. |
| `configuring_termux.sh` | Original setup: python, pip, awscli, `aws configure`, vim, openssh. |
| `create_bashrc.sh` + `my_bashrc.txt` | Install the custom `~/.bashrc`. |
| `sync_phones.sh` (run on the PC) | Same bashrc, `Download/Scripts/tools` (`ssh-on/off.sh`, `ssh_con.sh`), `~/.ssh/config` and phone-to-phone keys on a9, a32 and s21. |
| `ssh-on.sh` / `ssh-off.sh` | Turn sshd on (kept alive by termux-services) or off. Copied to `Download/Scripts/tools/`. |
| `install_postgres.sh` | PostgreSQL 18 on localhost:5432. Currently **uninstalled**. See below. |
| `install_seaweedfs.sh` | SeaweedFS (S3-compatible object storage + filer). Currently **uninstalled**; `--uninstall` removes it. See below. |
| `con_termux.sh` | Print the SSH command from a JSON file pointed to by `$TERMUX_CRED`. |

```
bash termux_setup.sh
```

## bashrc
`create_bashrc.sh` installs `my_bashrc.txt` as `~/.bashrc`. Its Termux section:
- opens new shells in Downloads (`/storage/emulated/0/Download`, needs storage permission: `termux-setup-storage`)
- keeps sshd (8022) on through termux-services (`sv-enable sshd`), unless `ssh-off.sh` left `~/.ssh_off`
- starts nginx (8080, 8090) and the Drive backend if they are not running, plus `termux-wake-lock`
- loads `~/.ssh/id_ed25519` into one shared ssh-agent
- aliases: `dl` (go to Downloads), `update` (full upgrade), `myip`, `ssh-on`, `ssh-off`
- exports `SVDIR` so `sv` works in SSH sessions too (the Termux app sets it, sshd does not)

The first line, `[ -z "$PS1" ] && return`, skips the bashrc in non-interactive shells. A plain
`ssh termux 'cmd'` therefore runs in `~` without aliases. `../ssh_con.sh` works around this (see below).
`~/.bash_profile` (`[ -f ~/.bashrc ] && . ~/.bashrc`) makes SSH login shells load it.

## `ssh termux` from the PC
Add to the PC `~/.ssh/config`:
```
Host termux
  HostName <phone-ip>
  Port 8022
  User <termux-user>          # run whoami in Termux
  IdentityFile ~/.ssh/id_ed25519

Host termux-usb               # over USB, no Wi-Fi needed
  HostName localhost
  Port 8022
  User <termux-user>
  HostKeyAlias termux
  ProxyCommand sh -c 'adb forward tcp:8022 tcp:8022 >/dev/null && exec nc %h %p'
```
Reserve the phone IP in the router (DHCP reservation), so `termux` keeps working.

## Dark theme (Proton style) and htop for the phone (`theme/`)
```
bash theme/install_theme.sh      # in Termux; safe to re-run, backs up what it replaces
```
- `colors.properties` -> `~/.termux/`: Proton Mail dark palette (background `#1C1B24`, violet `#6D4AFF`/`#8A6EFF`,
  soft text `#E8E6F0`/`#A7A4B5`, Proton green/amber/red). htop and every program use these 16 colors.
- `htoprc` -> `~/.config/htop/`: columns PID, MEM%, RES, state, time, command (fits ~50 columns in portrait),
  sorted by memory, kernel/user threads hidden, refresh 2 s, touch enabled (tap a process or the bottom bar).
  Header: memory, swap, tasks, clock. Android 8 blocks `/proc/stat`, `/proc/loadavg` and `/proc/uptime`, so CPU%,
  CPU/load/uptime meters only show N/A and were removed; htop also does not find the Android battery.
- `termux.properties`: a third extra-keys row with htop's keys `F2 F3 F4 F5 F6 F9 F10`
  (setup, search, filter, tree, sort, kill, quit), and a bar cursor.

## Python packages (`../requirements.txt`, `install_python_deps.sh`, `install_crewai.sh`)
| Package | Where | Why |
|---|---|---|
| pandas, numpy, pillow | Termux, `pkg install python-pandas ...` | prebuilt for Android; `pip install pandas` would try to compile |
| boto3, fastapi, uvicorn | Termux, `pip install -r requirements.txt` | fastapi's `pydantic-core` is compiled with Rust on the phone (a few minutes, once) |
| crewai (+ tools, pandas, boto3) | Debian via proot-distro, venv `/opt/crewai`, `requirements-crewai.txt` | crewai needs Python < 3.14 and Linux (glibc) wheels (onnxruntime, tiktoken); Termux has Python 3.14 on Android |

```
bash install_python_deps.sh      # Termux packages
bash install_crewai.sh           # Debian + crewai, then:
crewai-shell                     # bash in Debian with the crewai venv, in the current folder
crewai-run python my_crew.py     # one command; $HOME, /storage/emulated/0 and ~/.aws are shared
```

## Airflow (`install_airflow.sh`, installed on the A32)
Debian via proot-distro, venv `/opt/airflow`, official constraints file (Linux wheels such as google-re2), providers
postgres, amazon and sqlite. `airflow standalone` runs as the termux-services service `airflow`, LocalExecutor,
examples off, low parallelism for the phone's RAM. It listens on 127.0.0.1:8085 only and has no login of its own:
open it at https://galaxy.ops/airflow/, where Caddy requires a Drive session (see `home_server/galaxy_ops/README.md`).

Workspace `/storage/emulated/0/Download/data_eng` (visible in file managers and in the Drive):
| Folder | What |
|---|---|
| `airflow/` | AIRFLOW_HOME: `airflow.db` (SQLite, WAL), logs, `airflow.cfg` with the secrets blanked |
| `dags/` | DAG files, scanned every minute (`hello_phone.py` is a sample) |
| `sqlite/` | SQLite databases to analyze |

Secrets stay in Termux `~/.config/airflow` (mode 600), not in shared storage: `fernet_key` (encrypts passwords in
Airflow connections, so keep it: losing it makes saved connections unreadable), `jwt_secret`, `api_secret_key`.
Postgres connections: add them in the UI (Admin > Connections), the password is stored encrypted. AWS: put a
profile in Termux `~/.aws` (shared into Debian); no keys in Airflow connections.

```
bash install_airflow.sh                  # safe to re-run; AIRFLOW_VERSION=... to change version
airflow-run airflow dags list            # CLI inside Debian (15-30 s per command on the phone)
sv restart airflow                       # logs: tail -f $PREFIX/var/log/sv/airflow/current
```
Backup: `sv down airflow`, copy `data_eng/airflow/airflow.db` and `~/.config/airflow/fernet_key`, `sv up airflow`.

## sshd always on: `ssh-on.sh` / `ssh-off.sh`
Both live in the start folder (`/storage/emulated/0/Download`). `/sdcard` cannot run files directly, so call them
with `bash` or with the aliases:

```
ssh-on      # same as: bash ssh-on.sh
ssh-off     # same as: bash ssh-off.sh
```

| | `ssh-on` | `ssh-off` |
|---|---|---|
| sshd | supervised by `runsv`: if it dies it restarts within seconds | stopped, `sv-disable sshd` |
| `~/.ssh_off` flag | removed | created, so opening Termux does not start sshd again |
| open sessions | | keep running (only the listener stops) |

Install on a new phone:
```
mkdir -p /storage/emulated/0/Download/Scripts/tools && cp termux/ssh-on.sh termux/ssh-off.sh /storage/emulated/0/Download/Scripts/tools/
pkg install termux-services     # then close and reopen Termux once
bash /storage/emulated/0/Download/Scripts/tools/ssh-on.sh
```
Check: `sv status sshd` (inside Termux). If you turn sshd off, `../ssh_con.sh` can still bring it back over USB,
because it types `sshd` into Termux through adb.

## PostgreSQL (`install_postgres.sh`)
> **Status: uninstalled from the phone.** It only held the Drive password hash, which moved to SQLite
> (`~/.config/drive/drive.db`). A dump was kept in `~/backups/postgres-<date>.sql.gz`. The script stays here to reinstall it.

```
bash install_postgres.sh     # in Termux; safe to re-run, never touches an existing database
```
- Data in `$PREFIX/var/lib/postgresql`. termux-services runs it (`sv status|up|down postgres`) and restarts it if it dies.
- Listens on `127.0.0.1:5432` only, so the home network cannot reach it.
- `psql` uses the Unix socket with no password (only the Termux user can open the socket).
- `psql -h localhost` and apps (Python `psycopg`, pandas `read_sql`) use TCP with the password in `~/.pgpass` (mode 600).
  Read it with `cut -d: -f5 ~/.pgpass` when an app needs it.
- A database named after the Termux user (`whoami`) is created, so plain `psql` opens it.
- From the PC, through an SSH tunnel (nothing opened on the network):
  ```
  ssh -N -L 15432:localhost:5432 termux &
  psql -h localhost -p 15432 -U u0_a183 u0_a183
  ```
- Backup: `pg_dumpall -h $PREFIX/tmp | gzip > /storage/emulated/0/Download/pg-$(date +%F).sql.gz`,
  then `aws s3 cp` it to `s3://s33ding-termux/backups/`.
- Pitfall: when the service folder exists, runsv starts postgres on an empty data folder and `initdb` then fails with
  `lock file "postmaster.pid" already exists`. The script runs `sv down postgres` before `initdb` to avoid that.

## SeaweedFS (`install_seaweedfs.sh`)
> **Status: uninstalled from the phone** (no data was stored in it). The script stays here to reinstall it:
> `bash install_seaweedfs.sh`. Remove again with `bash install_seaweedfs.sh --uninstall`.
> To show it in the Drive again, add `"seaweed_filer": "http://127.0.0.1:8888"` to `~/.config/drive/config.json` and run `drive-restart`.

Self-hosted S3-compatible storage on the phone. It's not packaged in Termux, so the script downloads the official
`linux_arm64` build (version in `SEAWEED_VERSION`, default 4.57), checks its `.md5`, and installs `$PREFIX/bin/weed`.

```
bash install_seaweedfs.sh    # in Termux; safe to re-run (keeps data and keys)
```

| Part | Port (127.0.0.1 only) | |
|---|---|---|
| master | 9333 | `curl localhost:9333/cluster/status` |
| volume | 8081 | 8080 is taken by nginx |
| filer | 8888 | HTTP file browser/API |
| S3 API | 8333 | needs keys |

- Data: `~/seaweedfs` (master, volume, filer). Logs: `~/seaweedfs/log/current`.
- Service: `sv status|restart|down|up seaweedfs` (`$PREFIX/var/service/seaweedfs/run`, written by the script).
  It uses about 80 MB of RAM. Limits: volumes of 1 GB, at most 8.
- S3 keys: `~/.config/seaweedfs/s3.json` (mode 600). Use them without printing:
  ```
  eval "$(python -c "import json,os;c=json.load(open(os.path.expanduser('~/.config/seaweedfs/s3.json')))['identities'][0]['credentials'][0];print('export AWS_ACCESS_KEY_ID=%s AWS_SECRET_ACCESS_KEY=%s'%(c['accessKey'],c['secretKey']))")"
  aws --endpoint-url http://127.0.0.1:8333 s3 mb s3://my-bucket
  aws --endpoint-url http://127.0.0.1:8333 s3 cp file.txt s3://my-bucket/
  ```
- AWS CLI profile `home` (in Termux `~/.aws/config` and `credentials`, endpoint `http://127.0.0.1:8333`,
  path-style addressing). `[default]` stays the real AWS `termux` user:
  ```
  aws --profile home s3 ls                      # SeaweedFS on the phone
  aws s3 ls s3://s33ding-termux                 # real AWS
  export AWS_PROFILE=home                       # make SeaweedFS the default for this shell
  ```
  Python: `boto3.Session(profile_name="home").client("s3")` (boto3 reads `endpoint_url` from the profile).
- From the PC (SSH tunnel, nothing opened on the network):
  `ssh -N -L 8333:localhost:8333 -L 8888:localhost:8888 termux &`, then use `http://localhost:8333` as the S3 endpoint
  and `http://localhost:8888` for the filer UI.
- Pitfalls: Android has no `/tmp`, so the service passes `-grpc.localSocketDir=$PREFIX/tmp` (without it weed exits with
  `stat /tmp: no such file or directory`). `sv restart` prints `timeout` because shutdown takes more than 7 s, but the restart still happens.

## Phone screen without the cable (`../screen_wifi.sh`, run on the PC)
```
./screen_wifi.sh                        # Wi-Fi scrcpy; turns on adb over Wi-Fi if USB is plugged in
./screen_wifi.sh -- --turn-screen-off   # mirror with the phone display off (saves battery)
./screen_wifi.sh --off                  # adb back to USB only (closes port 5555)
```

How it works and tips:
- Android 8 has no "Wireless debugging" (that is Android 11+). adb over Wi-Fi has to be enabled from USB
  with `adb tcpip 5555`, **once per phone boot**. After that, unplug the cable and it keeps working until the next reboot.
- On Android 11+ (for example an S21) you can skip the cable: Developer options > Wireless debugging >
  "Pair device with pairing code", then `adb pair <ip>:<pair-port>` and `adb connect <ip>:<port>`.
- adb over TCP still requires the authorization the PC already has (RSA key), but it opens port 5555 on the
  home network. Run `--off` when you do not need it.
- Wi-Fi mirroring uses less than USB: `--video-bit-rate=4M --max-size=1280 --max-fps=30`. If it lags, lower them:
  `./screen_wifi.sh -- -b 2M -m 1024`.
- `-w` keeps the phone awake while mirroring. `--turn-screen-off` (`-S`) turns the phone's own display off while you control it from the PC.
- Useful keys in scrcpy: `Alt+o` turns the phone screen off and keeps mirroring, `Alt+Shift+o` turns it on,
  `Alt+h` is Home, `Alt+b` is Back, `Alt+p` is Power, `Alt+r` rotates. Drag an APK onto the window to install it, or any other file to copy it to `/sdcard/Download`.
- Same Wi-Fi power-saving issue as SSH: if `adb connect` times out, wake the phone (unlock it) and try again.
- Only SSH, no screen: `ssh termux` over Wi-Fi needs no adb at all.

## Same setup on every phone: `sync_phones.sh` (run on the PC)

```bash
termux/sync_phones.sh            # a9, a32 and s21 (unreachable phones are skipped)
termux/sync_phones.sh s21        # one phone
```
It installs `my_bashrc.txt`, copies `ssh-on.sh`, `ssh-off.sh` and `ssh_con.sh` to `Download/Scripts/tools/`, writes
`~/.ssh/config` (`Host a9 a32 s21`), creates the phone key `~/.ssh/id_ed25519` if missing and puts the other phones'
keys in `~/.ssh/authorized_keys` with full shell access. Old files are kept as `*.bak.<date>`.
From any phone: `a9`, `a32`, `s21` (aliases for `ssh_con.sh <phone>`, Wi-Fi only) or `ssh <phone>`.
The A9 sshd also has the Drive access list (`sshd_config.d/10-allowlist.conf`, Drive > Configurações > Acesso):
a phone needs "SSH" ticked there to reach the A9.

## `ssh_con.sh` (repo root, run on the PC)
One command to get into Termux, whatever the connection state:

```
./ssh_con.sh                    # interactive shell (starts in Downloads)
./ssh_con.sh 'pwd; myip'        # one command, in bashrc mode
NO_BASHRC=1 ./ssh_con.sh 'pwd'  # one command, plain shell in ~
./ssh_con.sh --wifi             # only Wi-Fi
./ssh_con.sh --usb              # only USB
```

What it does, in order:
1. **Wi-Fi:** tests `PHONE_IP:8022`. If it does not answer and the phone is on adb, it runs
   `adb shell ping <pc-ip>` to wake the phone's Wi-Fi, then tests again.
2. **USB:** `adb forward tcp:8022 tcp:8022`, then a real SSH login test on `127.0.0.1` (adb forward
   accepts TCP even when sshd is down, so a port test alone is not enough).
3. **sshd down:** if adb works, it opens Termux and types `sshd` (`adb shell input text`), then retries 1 and 2.
4. Otherwise it prints what to check and exits with 1.

**Bashrc mode:** commands run as `bash -c 'PS1=ssh_con; shopt -s expand_aliases; . ~/.bashrc` + newline + `cmd'`.
Setting `PS1` gets past the early return. The newline makes the aliases defined by the bashrc usable in `cmd`.
The command's exit code is passed through, so `./ssh_con.sh false` returns 1.

Settings (environment variables):

| Variable | Default | Meaning |
|---|---|---|
| `PHONE_IP` | `192.168.15.51` | phone Wi-Fi IP |
| `PHONE_USER` | `u0_a183` | Termux user (`whoami` in Termux) |
| `PHONE_PORT` | `8022` | sshd port |
| `SSH_KEY` | `~/.ssh/id_ed25519` | private key on the PC |
| `ADB_SERIAL` | (none) | adb serial when several phones are connected |
| `NO_BASHRC` | `0` | `1` = do not load the bashrc for commands |

## Troubleshooting
| Symptom | Cause | Fix |
|---|---|---|
| `could not reach Termux` and `adb devices` is empty | phone off, cable out, or USB debugging prompt not accepted | unlock the phone, accept "Allow USB debugging?", or replug |
| Wi-Fi times out or `No route to host`, but phone to PC works | Wi-Fi power saving: the idle phone stops answering ARP (`ip neigh` shows `INCOMPLETE`) | any traffic from the phone fixes it. `ssh_con.sh` does it through adb. Without USB: set Wi-Fi > Advanced > "Keep Wi-Fi on during sleep: Always", or run a keepalive ping in Termux |
| `Connection closed by 127.0.0.1 port 8022` | adb forward is up but sshd is not running (phone rebooted) | open Termux (the bashrc starts sshd), or let `ssh_con.sh` type `sshd` |
| `nginx: [emerg] still could not bind()` | nginx already running. `pgrep -x nginx` misses it because nginx renames its process | check with `pgrep -f "nginx: master"` |
| `CANNOT LINK EXECUTABLE ... _ZNSt6__ndk1` | outdated Termux packages | `pkg upgrade -y -o Dpkg::Options::=--force-confnew` |
| Phone IP changed | DHCP (it happened: .30 -> .51) | `ssh_con.sh` finds the phone by MAC (`PHONE_MAC`) and connects anyway. Fix for good: reserve the IP in the router, or set a static IP on the phone (Wi-Fi > network > Advanced > IP: Static, 192.168.15.51 / gateway 192.168.15.1 / prefix 24 / DNS 192.168.15.1) |
| (old) Phone IP changed | DHCP | `myip` in Termux, then `PHONE_IP=<ip> ./ssh_con.sh`. Reserve the IP in the router (MAC in `adb shell ip addr show wlan0`) |
