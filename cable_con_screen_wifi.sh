#!/usr/bin/env bash
# Show and control the phone screen with scrcpy over the USB cable (no Wi-Fi, no `adb tcpip`).
# Counterpart of screen_wifi.sh: same phones and names, but it only uses each phone's own USB serial.
#
# Usage:
#   ./cable_con_screen_wifi.sh             # no phone given: opens every phone that is plugged in
#   ./cable_con_screen_wifi.sh a32         # pick the phone: a9, a32 (or a3), s21 (or s2)
#   ./cable_con_screen_wifi.sh a9 -- --turn-screen-off   # anything after -- goes to scrcpy
# Env: ADB_SERIAL overrides the phone's serial. A phone that is not plugged in is skipped with a message.
set -euo pipefail

phone="${PHONE:-}"
case "${1:-}" in
  a9|A9) phone=a9; shift ;;
  a32|A32|a3|A3) phone=a32; shift ;;
  s21|S21|s2|S2) phone=s21; shift ;;
  -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
esac
[ "${1:-}" = "--" ] && shift

if [ -z "$phone" ]; then
  unset ADB_SERIAL
  self="$(readlink -f "$0")"
  rc=0; pids=()
  for p in a9 a32 s21; do bash "$self" "$p" -- "$@" & pids+=($!); done
  for pid in "${pids[@]}"; do wait "$pid" || rc=1; done
  exit $rc
fi

case "$phone" in
  a9|A9)         D_SERIAL=b2c95802;    NAME="A9 (SM-A910F)" ;;
  a32|A32|a3|A3) D_SERIAL=RQ8R70042LW; NAME="A32 (SM-A325M)" ;;
  s21|S21|s2|S2) D_SERIAL=RQCRC01CCVE; NAME="S21 Ultra" ;;
  *) echo "[cable_con_screen] unknown phone '$phone' (use a9, a32 or s21)" >&2; exit 2 ;;
esac
ADB_SERIAL="${ADB_SERIAL:-$D_SERIAL}"
log() { echo "[cable_con_screen] $*" >&2; }

if ! adb devices | awk -v s="$ADB_SERIAL" '$1==s && $2=="device"{f=1} END{exit !f}'; then
  log "$NAME is not on the USB cable (serial $ADB_SERIAL). Plug it in and accept USB debugging."
  exit 1
fi

log "Opening scrcpy on $NAME over USB ($ADB_SERIAL)"
exec scrcpy -s "$ADB_SERIAL" --no-audio -w --window-title="$NAME (cable)" "$@"
