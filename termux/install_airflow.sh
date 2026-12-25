#!/data/data/com.termux/files/usr/bin/bash
# Install Apache Airflow on the phone (made for the A32) and keep it running with termux-services.
#
# Airflow needs Linux (glibc) wheels (google-re2, pydantic-core, ...) that do not exist for Android,
# so it runs inside Debian (proot-distro, no root), installed with the official constraints file.
#
# Result:
#   UI/API      https://galaxy.ops/airflow/  through Caddy on the PC, which lets in only a logged-in Drive session
#               (pattern login). Airflow itself listens on 127.0.0.1:8085 of the phone and has no password of its own
#               (simple_auth_manager_all_admins): never bind it to 0.0.0.0. The PC reaches it with an SSH tunnel
#               (home_server/galaxy_ops/airflow-tunnel.service).
#   Workspace   /storage/emulated/0/Download/data_eng   (shared storage: file managers, USB, sftp)
#                 airflow/   AIRFLOW_HOME: airflow.db (SQLite, WAL), logs, airflow.cfg (secrets blanked)
#                 dags/      your DAGs (hello_phone.py is a sample)
#                 sqlite/    SQLite databases to analyze
#   Secrets     ~/.config/airflow (Termux private, mode 600): fernet_key (encrypts saved connections), jwt_secret,
#               api_secret_key. Shared storage is readable by any app with storage permission, so they stay out of it.
#   Providers   postgres, amazon, sqlite (common.sql). AWS uses the Termux ~/.aws profiles; no keys in Airflow.
#   Service     sv up|down|restart airflow   (SVDIR=$PREFIX/var/service in ssh sessions)
#               log: tail -f $PREFIX/var/log/sv/airflow/current
#   CLI         airflow-run airflow dags list
# An older install in ~/airflow is moved once: the DB is copied with the SQLite backup API, DAGs copied, and the
# secrets taken from its airflow.cfg. ~/airflow is left as a backup.
#
# Safe to re-run. Remove: sv-disable airflow; rm -rf $PREFIX/var/service/airflow $PREFIX/bin/airflow-run;
#   proot-distro login debian -- rm -rf /opt/airflow   (data_eng and ~/.config/airflow stay)
set -euo pipefail
AIRFLOW_VERSION="${AIRFLOW_VERSION:-3.4.1}"
PORT="${AIRFLOW_PORT:-8085}"
BASE_URL="${AIRFLOW_BASE_URL:-https://galaxy.ops/airflow}"   # public URL (Caddy on the PC)
BASE_PATH="/${BASE_URL#*://*/}"; [ "$BASE_PATH" = "/$BASE_URL" ] && BASE_PATH=""
DISTRO=debian
DE="${DATA_ENG:-/storage/emulated/0/Download/data_eng}"
AH="$DE/airflow"
OLD="$HOME/airflow"                     # first install location
SEC="$HOME/.config/airflow"
export SVDIR="${SVDIR:-$PREFIX/var/service}"

pkg install -y proot-distro termux-services >/dev/null
# The rootfs folder moved between proot-distro versions, so ask proot-distro instead of testing a path
proot-distro login "$DISTRO" -- true >/dev/null 2>&1 || proot-distro install "$DISTRO"

echo "== Airflow $AIRFLOW_VERSION in Debian (/opt/airflow)"
proot-distro login "$DISTRO" -- env AIRFLOW_VERSION="$AIRFLOW_VERSION" bash -euo pipefail -c '
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq python3 python3-venv ca-certificates tzdata >/dev/null
  PY=$(python3 -c "import sys;print(f\"{sys.version_info[0]}.{sys.version_info[1]}\")")
  [ -x /opt/airflow/bin/python ] || python3 -m venv /opt/airflow
  /opt/airflow/bin/pip install -q --upgrade pip
  /opt/airflow/bin/pip install -q --no-cache-dir "apache-airflow[postgres,amazon,sqlite]==$AIRFLOW_VERSION" \
    --constraint "https://raw.githubusercontent.com/apache/airflow/constraints-$AIRFLOW_VERSION/constraints-$PY.txt"
  /opt/airflow/bin/airflow version
'

# Wrapper: run a command inside Debian with the Airflow venv and settings, Termux home at the same path
cat > "$PREFIX/bin/airflow-run" <<EOF
#!$PREFIX/bin/bash
# Run a command inside Debian with Airflow set up. Example: airflow-run airflow dags list
# Termux home and /storage/emulated/0 are bound at the same paths by proot-distro's default mode
exec proot-distro login $DISTRO --shared-tmp \\
  -- env PATH=/opt/airflow/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \\
     HOME=/root AIRFLOW_HOME="$AH" \\
     AIRFLOW__DATABASE__SQL_ALCHEMY_CONN=sqlite:///$AH/airflow.db \\
     AIRFLOW__CORE__DAGS_FOLDER="$DE/dags" \\
     AIRFLOW__CORE__FERNET_KEY_CMD="cat $SEC/fernet_key" \\
     AIRFLOW__API_AUTH__JWT_SECRET_CMD="cat $SEC/jwt_secret" \\
     AIRFLOW__API__SECRET_KEY_CMD="cat $SEC/api_secret_key" \\
     AIRFLOW__CORE__LOAD_EXAMPLES=False \\
     AIRFLOW__CORE__EXECUTOR=LocalExecutor \\
     AIRFLOW__CORE__PARALLELISM=4 \\
     AIRFLOW__CORE__MAX_ACTIVE_TASKS_PER_DAG=2 \\
     AIRFLOW__API__HOST=127.0.0.1 AIRFLOW__API__PORT=$PORT AIRFLOW__API__WORKERS=1 \\
     AIRFLOW__API__BASE_URL=$BASE_URL \\
     AIRFLOW__CORE__EXECUTION_API_SERVER_URL=http://127.0.0.1:$PORT$BASE_PATH/execution/ \\
     AIRFLOW__CORE__SIMPLE_AUTH_MANAGER_ALL_ADMINS=True \\
     AIRFLOW__DAG_PROCESSOR__REFRESH_INTERVAL=60 \\
     AIRFLOW__SCHEDULER__MIN_FILE_PROCESS_INTERVAL=60 \\
     AWS_CONFIG_FILE="\$HOME/.aws/config" AWS_SHARED_CREDENTIALS_FILE="\$HOME/.aws/credentials" \\
     bash -c 'cd "\$1" && shift && exec "\$@"' _ "\$PWD" "\$@"
EOF
chmod +x "$PREFIX/bin/airflow-run"

echo "== workspace $DE"
mkdir -p "$AH" "$DE/dags" "$DE/sqlite"
[ -w "$DE" ] || { echo "cannot write $DE: run termux-setup-storage"; exit 1; }

echo "== secrets in $SEC (taken from $OLD/airflow.cfg when present)"
umask 077; mkdir -p "$SEC"; chmod 700 "$SEC"
python - "$OLD/airflow.cfg" "$SEC" <<'PY'
import base64, configparser, os, secrets, sys
cfg, sec = sys.argv[1], sys.argv[2]
old = configparser.ConfigParser(interpolation=None)
old.read(cfg)
for fname, (section, key), new in [
        ("fernet_key", ("core", "fernet_key"), lambda: base64.urlsafe_b64encode(os.urandom(32)).decode()),
        ("jwt_secret", ("api_auth", "jwt_secret"), lambda: secrets.token_urlsafe(32)),
        ("api_secret_key", ("api", "secret_key"), lambda: secrets.token_urlsafe(32))]:
    path = os.path.join(sec, fname)
    if os.path.exists(path):
        continue
    value = old.get(section, key, fallback="").strip() or new()
    with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
        f.write(value)
    print("  wrote", fname)
PY
umask 022

if [ -f "$OLD/airflow.db" ] && [ ! -f "$AH/airflow.db" ]; then
  echo "== moving $OLD -> $AH (DB via SQLite backup, DAGs copied; $OLD kept as a backup)"
  sv -w 90 down airflow 2>/dev/null || true
  python -c 'import sqlite3,sys; s=sqlite3.connect(sys.argv[1]); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.close(); s.close()' \
    "$OLD/airflow.db" "$AH/airflow.db"
  cp -n "$OLD"/dags/*.py "$DE/dags/" 2>/dev/null || true
fi

if [ ! -e "$DE/README.md" ]; then
  cat > "$DE/README.md" <<'EOF'
# data_eng (A32)
Data engineering workspace on the phone, used by Airflow (https://galaxy.ops/airflow/).

- `airflow/`  Airflow home: airflow.db (SQLite metadata), logs. Do not edit while the service runs.
- `dags/`     DAG files (Airflow scans this folder every minute).
- `sqlite/`   SQLite databases to analyze. In a task: `sqlite3.connect("/storage/emulated/0/Download/data_eng/sqlite/x.db")`.

Secrets never go here (shared storage is readable by other apps): Airflow keys are in Termux `~/.config/airflow`,
AWS uses the Termux `~/.aws` profiles, Postgres passwords belong in Airflow connections (encrypted with the fernet key).
EOF
fi

if [ ! -e "$DE/dags/hello_phone.py" ]; then
  cat > "$DE/dags/hello_phone.py" <<'EOF'
"""Sample DAG: proves the scheduler and workers run on the phone. Delete it when you have your own."""
from datetime import datetime

from airflow.sdk import dag, task


@dag(schedule="@hourly", start_date=datetime(2026, 1, 1), catchup=False, tags=["phone"])
def hello_phone():
    @task
    def where():
        import platform, socket
        return f"{socket.gethostname()} {platform.machine()} python {platform.python_version()}"

    @task
    def say(msg: str):
        print("hello from", msg)

    say(where())


hello_phone()
EOF
fi

echo "== database"
airflow-run airflow db migrate >/dev/null
# airflow.cfg (shared storage) gets generated secrets: blank them, the *_CMD settings above win anyway
sed -i -E 's/^(fernet_key|secret_key|jwt_secret) = .+/\1 =/' "$AH/airflow.cfg"

echo "== service (termux-services: airflow standalone = api-server + scheduler + dag-processor + triggerer)"
mkdir -p "$SVDIR/airflow/log"
cat > "$SVDIR/airflow/run" <<EOF
#!$PREFIX/bin/sh
exec 2>&1
exec $PREFIX/bin/airflow-run airflow standalone
EOF
cat > "$SVDIR/airflow/log/run" <<EOF
#!$PREFIX/bin/sh
mkdir -p $PREFIX/var/log/sv/airflow
exec svlogd -tt $PREFIX/var/log/sv/airflow
EOF
chmod +x "$SVDIR/airflow/run" "$SVDIR/airflow/log/run"
# proot does not pass TERM on to its child: on sv down/restart, stop `airflow standalone` (proot's direct child)
# first; proot then exits by itself. Exit 1 so runsv still sends TERM to proot as usual.
mkdir -p "$SVDIR/airflow/control"
cat > "$SVDIR/airflow/control/t" <<EOF
#!$PREFIX/bin/sh
pid=\$(cat $SVDIR/airflow/supervise/pid 2>/dev/null) && [ -n "\$pid" ] && pkill -TERM -P "\$pid"
exit 1
EOF
chmod +x "$SVDIR/airflow/control/t"
sleep 6   # runsvdir picks up new service folders every 5 s
sv-enable airflow 2>/dev/null || true
sv -w 90 restart airflow || true   # re-runs pick up the new settings; proot needs >7 s to stop

echo "== waiting for the API on :$PORT (first start takes a few minutes on a phone)"
for _ in $(seq 1 90); do
  curl -sf "http://127.0.0.1:$PORT$BASE_PATH/api/v2/monitor/health" >/dev/null && break
  sleep 5
done
curl -s "http://127.0.0.1:$PORT$BASE_PATH/api/v2/monitor/health" && echo
echo "UI: $BASE_URL/ (Drive login first)"
