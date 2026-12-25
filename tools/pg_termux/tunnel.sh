#!/usr/bin/env bash
# Run on the PC. Reverse SSH tunnel: phone 127.0.0.1:5434 -> PC 127.0.0.1:5434 (knowledge_base Postgres).
# The PC opens the connection (ssh termux), so the PC needs no sshd and Postgres stays off the LAN.
# Usage: tunnel.sh on|off|status   [HOST=termux-usb tunnel.sh on  to go over the cable]
set -euo pipefail

HOST="${HOST:-termux}"
PID="${XDG_RUNTIME_DIR:-/tmp}/pg_termux_tunnel.pid"
LOG="${XDG_RUNTIME_DIR:-/tmp}/pg_termux_tunnel.log"

running() { [ -f "$PID" ] && kill -0 "$(cat "$PID")" 2>/dev/null; }

case "${1:-status}" in
  on)
    if running; then echo "tunnel: already on (pid $(cat "$PID"))"; exit 0; fi
    setsid ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 \
      -R 127.0.0.1:5434:127.0.0.1:5434 "$HOST" >"$LOG" 2>&1 &
    echo $! > "$PID"
    sleep 3
    if running; then echo "tunnel: on via $HOST (pid $(cat "$PID")). In Termux: pgt"
    else echo "tunnel: failed, see $LOG"; cat "$LOG"; rm -f "$PID"; exit 1; fi
    ;;
  off)
    running && kill "$(cat "$PID")"
    rm -f "$PID"; echo "tunnel: off"
    ;;
  status)
    running && echo "tunnel: on (pid $(cat "$PID"))" || echo "tunnel: off"
    ;;
  *) echo "usage: $0 on|off|status"; exit 2 ;;
esac
