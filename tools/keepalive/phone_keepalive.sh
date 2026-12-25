#!/usr/bin/env bash
# Keep the phones reachable 24/7 from the PC: SSH (ssh_con.sh) and adb over Wi-Fi (screen_wifi.sh).
#
# Every INTERVAL seconds, for each phone:
#   1. screen_wifi.sh <phone> --connect   adb over Wi-Fi on port 5555 (re-enabled from USB after a reboot)
#   2. ssh_con.sh <phone>                 SSH on 8022: wakes Wi-Fi, finds a new DHCP IP, falls back to USB,
#                                         starts sshd by typing into Termux, puts the key back if refused
#   It also runs termux-wake-lock on the phone so Android does not put Termux to sleep.
# It does not open scrcpy (run ./screen_wifi.sh for the screen).
#
# Usage:
#   phone_keepalive.sh               # loop forever over a9 and a32 (what the systemd service runs)
#   phone_keepalive.sh --once a9     # one check, then exit
#   PHONES="a9" INTERVAL=120 phone_keepalive.sh
#
# Turned off on purpose:
#   - Phone ~/.ssh_off (set by ssh-off): sshd is NOT started again. The last state seen is kept in
#     ~/.local/state/phone_keepalive/<phone>.ssh_off, because a stopped sshd cannot be asked.
#     Delete that file (or run ssh-on on the phone) to let the watchdog start sshd again.
#   - PC ~/.config/phone_keepalive/<phone>.pause: skip that phone completely (maintenance).
set -uo pipefail

REPO="$(cd "$(dirname "$(readlink -f "$0")")/../.." && pwd)"
INTERVAL="${INTERVAL:-60}"
PHONES="${PHONES:-a9 a32}"
STATE="${XDG_STATE_HOME:-$HOME/.local/state}/phone_keepalive"
PAUSE="${XDG_CONFIG_HOME:-$HOME/.config}/phone_keepalive"
mkdir -p "$STATE" "$PAUSE"

once=0
if [ "${1:-}" = --once ]; then once=1; shift; fi
[ $# -gt 0 ] && PHONES="$*"

log() { echo "[keepalive] $*"; }

phone_info() {   # sets SERIAL, IP, ALIAS for a phone
  case "$1" in
    a9)  SERIAL=b2c95802;    IP=192.168.15.51; ALIAS=termux ;;
    a32) SERIAL=RQ8R70042LW; IP=192.168.15.31; ALIAS=a32 ;;
    *) return 1 ;;
  esac
}

usb_up()  { adb devices | awk -v s="$1" '$1==s && $2=="device" {f=1} END {exit !f}'; }

# Prints "on" or "off" (phone ~/.ssh_off) when SSH works with the key, fails otherwise.
ssh_state() {
  ssh -o BatchMode=yes -o ConnectTimeout=5 -o ServerAliveInterval=5 -o ServerAliveCountMax=2 "$1" \
    'termux-wake-lock >/dev/null 2>&1; test -e ~/.ssh_off && echo off || echo on' 2>/dev/null </dev/null
}

check_phone() {
  local p="$1" st serial
  phone_info "$p" || { log "$p: unknown phone"; return; }
  if [ -e "$PAUSE/$p.pause" ]; then return; fi

  # adb over Wi-Fi (needed by scrcpy, and by ssh_con.sh to type into Termux without a cable)
  if ! timeout 90 "$REPO/screen_wifi.sh" "$p" --connect </dev/null >/dev/null 2>"$STATE/$p.adb.err"; then
    log "$p: adb over Wi-Fi down: $(tail -n1 "$STATE/$p.adb.err")"
  fi

  # SSH: fast path through the ~/.ssh/config alias
  if st="$(ssh_state "$ALIAS")" && [ -n "$st" ]; then
    if [ "$st" = off ]; then
      [ -e "$STATE/$p.ssh_off" ] || log "$p: ~/.ssh_off is set on the phone; sshd will not be restarted"
      touch "$STATE/$p.ssh_off"
    else
      rm -f "$STATE/$p.ssh_off"
    fi
    return
  fi
  if [ -e "$STATE/$p.ssh_off" ]; then return; fi   # off on purpose: leave it

  # Repair with ssh_con.sh. It uses adb to type into Termux: USB if plugged in, else adb over Wi-Fi.
  serial="$SERIAL"
  usb_up "$SERIAL" || serial="$IP:5555"
  log "$p: SSH not answering at $ALIAS, repairing with ssh_con.sh (adb $serial)"
  if st="$(ADB_SERIAL="$serial" NO_BASHRC=1 timeout 180 "$REPO/ssh_con.sh" "$p" \
             'termux-wake-lock >/dev/null 2>&1; test -e ~/.ssh_off && echo off || echo on' \
             </dev/null 2>"$STATE/$p.ssh.err")"; then
    log "$p: SSH back ($(grep -o 'connecting to .*' "$STATE/$p.ssh.err" | tail -n1))"
    grep -q 'found the phone at' "$STATE/$p.ssh.err" && log "$p: $(grep -o 'found the phone at [0-9.]*' "$STATE/$p.ssh.err" | tail -n1): the IP changed, update ~/.ssh/config or reserve the IP in the router"
  else
    log "$p: SSH still down: $(tail -n1 "$STATE/$p.ssh.err")"
  fi
}

log "watching: $PHONES (every ${INTERVAL}s)"
while :; do
  for p in $PHONES; do check_phone "$p"; done
  [ "$once" = 1 ] && exit 0
  sleep "$INTERVAL"
done
