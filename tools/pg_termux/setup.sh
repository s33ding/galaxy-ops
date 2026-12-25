#!/usr/bin/env bash
# Run on the PC. Gives the phone its own Postgres schema `termux` in the knowledge_base DB
# (Docker container knowledge-base-postgres, 127.0.0.1:5434) and the `pgt` client in Termux.
#
#   - role `termux` (login, no other rights) owns schema `termux`; search_path = termux
#   - new random password goes straight into the phone's ~/.pgpass (mode 600), never printed
#   - installs psql in Termux (pkg postgresql, server is not initialised) and deploys pgt.sh
#
# Safe to re-run: it rotates the password. The phone reaches the DB through tunnel.sh.
set -euo pipefail

C=knowledge-base-postgres
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
TOOLS=/storage/emulated/0/Download/Scripts/tools

docker exec "$C" pg_isready -q -U knowledge_base -d knowledge_base || { echo "Postgres is off: run pg1"; exit 1; }

PW=$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')

# SQL goes through stdin so the password is not in any command line
docker exec -i "$C" psql -q -v ON_ERROR_STOP=1 -U knowledge_base -d knowledge_base <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'termux') THEN
    CREATE ROLE termux LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END \$\$;
ALTER ROLE termux PASSWORD '$PW';
ALTER ROLE termux CONNECTION LIMIT 5;
CREATE SCHEMA IF NOT EXISTS termux AUTHORIZATION termux;
ALTER ROLE termux SET search_path = termux;
REVOKE ALL ON SCHEMA hexstrike FROM termux;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
echo "role and schema termux: ok"

# psql client on the phone
ssh termux 'command -v psql >/dev/null || pkg install -y postgresql >/dev/null 2>&1 || pkg install -y postgresql'
ssh termux 'command -v psql >/dev/null' || { echo "psql install failed on the phone"; exit 1; }

# password file on the phone (host:port:db:user:password)
printf '127.0.0.1:5434:knowledge_base:termux:%s\n' "$PW" |
  ssh termux 'umask 077; grep -v "^127.0.0.1:5434:knowledge_base:termux:" ~/.pgpass 2>/dev/null > ~/.pgpass.new; cat >> ~/.pgpass.new; mv ~/.pgpass.new ~/.pgpass; chmod 600 ~/.pgpass'
unset PW
echo "phone ~/.pgpass: ok"

# client script on the phone
ssh termux "mkdir -p $TOOLS && cat > $TOOLS/pgt.sh" < "$REPO/termux/pgt.sh"
echo "phone pgt.sh: ok  (alias pgt in termux/my_bashrc.txt)"
echo "Next: tools/pg_termux/tunnel.sh on, then in Termux: pgt"
