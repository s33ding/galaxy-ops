# Backup and restore

Tested on 2026-12-14: both databases copied with the SQLite backup API passed `PRAGMA integrity_check`, and Airflow
read the restored `airflow.db` copy (DAG runs listed).

## What to back up
| Data | Where | Loss means | How |
|---|---|---|---|
| Drive DB (password hash, sessions, settings, folders, inventory, shares) | A9 `~/.config/drive/drive.db` | settings and inventory lost; password must be reset | SQLite backup API |
| Drive config | A9 `~/.config/drive/config.json` | login mode and paths | file copy |
| Airflow metadata | A32 `Download/data_eng/airflow/airflow.db` | run history, connections, variables | SQLite backup API |
| Airflow keys | A32 `~/.config/airflow/fernet_key` (+ `jwt_secret`, `api_secret_key`) | **saved connection passwords become unreadable** | file copy, keep with the DB backup, mode 600 |
| DAGs and analysis DBs | A32 `Download/data_eng/dags`, `sqlite/` | your code and data | file copy (also commit DAGs to git) |
| SSH keys and AWS keys | `~/.ssh`, `~/.aws` on each phone | access | do **not** back up: re-create and rotate |
| Pattern records | SSM `/draw_cipher/*` (AWS, versioned) | login | AWS keeps parameter history |
| Downloads (user files) | A9 `/storage/emulated/0/Download` | the files | copy to the PC (`rsync` over SSH) |

## Backup (PC pulls, files stay private)
```bash
B=~/backups/phones/$(date +%F); mkdir -p "$B" && chmod 700 "$B"
# A9 Drive: consistent copy while the service runs
ssh termux 'python -c "import sqlite3,os;s=sqlite3.connect(os.path.expanduser(\"~/.config/drive/drive.db\"));d=sqlite3.connect(os.path.expanduser(\"~/drive-backup.db\"));s.backup(d)"' \
  && scp termux:drive-backup.db termux:.config/drive/config.json "$B/" && ssh termux 'rm ~/drive-backup.db'
# A32 Airflow
ssh a32 'python -c "import sqlite3,sys;s=sqlite3.connect(sys.argv[1]);d=sqlite3.connect(sys.argv[2]);s.backup(d)" /storage/emulated/0/Download/data_eng/airflow/airflow.db ~/airflow-backup.db' \
  && scp a32:airflow-backup.db a32:.config/airflow/fernet_key "$B/" && ssh a32 'rm ~/airflow-backup.db'
rsync -a a32:/storage/emulated/0/Download/data_eng/{dags,sqlite} "$B/data_eng/"
chmod 600 "$B"/*
```
Frequency: weekly, and before every migration or install script re-run. Keep 4 weeks.

## Restore
```bash
# Drive (A9)
ssh termux 'drive-stop'
scp "$B/drive-backup.db" termux:.config/drive/drive.db && ssh termux 'chmod 600 ~/.config/drive/drive.db && drive-start'
curl -s -o /dev/null -w '%{http_code}\n' https://galaxy.ops/api/login/mode     # 200

# Airflow (A32): the fernet_key must be the one from the same backup
ssh a32 'export SVDIR=$PREFIX/var/service; sv down airflow'
scp "$B/airflow-backup.db" a32:/storage/emulated/0/Download/data_eng/airflow/airflow.db
scp "$B/fernet_key" a32:.config/airflow/fernet_key && ssh a32 'chmod 600 ~/.config/airflow/fernet_key; rm -f /storage/emulated/0/Download/data_eng/airflow/airflow.db-{wal,shm}; SVDIR=$PREFIX/var/service sv up airflow'
ssh a32 'curl -s 127.0.0.1:8085/airflow/api/v2/monitor/health'   # after about 1 min
```

## Contingency
- **A9 lost or dead**: the Drive files are gone unless copied; install Termux on another phone, `termux/termux_setup.sh`,
  `home_server/drive/setup_drive.sh`, restore `drive.db`, update the IP in `galaxy.caddyfile` and AGENTS.md.
- **A32 lost**: `termux/install_airflow.sh` on another phone, restore `airflow.db` + `fernet_key`, update the tunnel host.
- **PC lost**: phones keep working on the LAN (`:8090`); rebuild with `home_server/galaxy_ops/setup_galaxy_ops.sh`,
  `lan_share.sh`, `tools/keepalive/install.sh`, and a new mkcert CA (devices re-import the root certificate).
