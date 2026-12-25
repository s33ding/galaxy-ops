#!/data/data/com.termux/files/usr/bin/bash
# Run in Termux (alias pgt). psql into the PC's knowledge_base Postgres as role `termux`,
# schema `termux` only. Needs the PC tunnel: tools/pg_termux/tunnel.sh on (on the PC).
# Password comes from ~/.pgpass (written by tools/pg_termux/setup.sh).
#   pgt                      interactive psql
#   pgt -c 'select now()'    any psql arguments
export PGHOST=127.0.0.1 PGPORT=5434 PGUSER=termux PGDATABASE=knowledge_base
command -v psql >/dev/null || { echo "psql missing: pkg install postgresql"; exit 1; }
if ! pg_isready -q -t 3; then
  echo "No Postgres on 127.0.0.1:5434. On the PC run: pg1 && ~/Github/termux/tools/pg_termux/tunnel.sh on"
  exit 1
fi
exec psql "$@"
