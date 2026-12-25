#!/usr/bin/env bash
# Connect from the PC to Termux on the phone over SSH (port 8022).
#
# Order: Wi-Fi first, then USB (adb forward). If sshd is down but the phone is on adb,
# it opens Termux, types `sshd` there, and retries.
#
# Usage:
#   ./ssh_con.sh                 # asks which phone (a9, a32 or s21), then interactive shell
#   ./ssh_con.sh a32             # pick the phone: a9, a32 (or a3), s21 (or s2)
#   ./ssh_con.sh a9 'uptime'     # run one command (in bashrc mode: aliases + start folder)
#   ./ssh_con.sh --wifi a3       # force Wi-Fi (or --usb); phone and mode can come in any order
#   NO_BASHRC=1 ./ssh_con.sh a9 cmd  # run without loading ~/.bashrc
# Without a phone argument it asks in a terminal, and uses a9 when not interactive (scripts, agents).
# PHONE=a32 ./ssh_con.sh also picks the phone.
#
# Phones (Wi-Fi works for both; USB uses a different local port per phone):
#   a9   SM-A910F  192.168.15.51  u0_a183  adb b2c95802     USB local port 8022
#   a32  SM-A325M  192.168.15.31  u0_a290  adb RQ8R70042LW  USB local port 8023
#   s21  SM-G998B  192.168.15.6   u0_a372  adb RQCRC01CCVE  USB local port 8024
#        (adb: its USB serial, else whatever adb name it has over Wi-Fi: 192.168.15.6:<port> or adb-RQCRC01CCVE-...)
#
# Settings (env vars, override the phone's defaults):
#   PHONE_IP    phone Wi-Fi IP
#   PHONE_USER  Termux user (whoami)
#   PHONE_PORT  sshd port on the phone (8022)
#   USB_PORT    PC port for the adb forward
#   SSH_KEY     private key           (default ~/.ssh/id_ed25519)
#   ADB_SERIAL  adb device serial
#   PHONE_MAC   phone Wi-Fi MAC, used to find it when its IP changes
#
# If sshd is up but refuses the key, the script puts the key back in Termux ~/.ssh/authorized_keys
# by typing into Termux over adb (USB or adb over Wi-Fi). sshd on the phones is key-only
# (sshd_config.d/00-keys-only.conf), so there is no password fallback.
set -euo pipefail

mode=auto
phone="${PHONE:-}"
# up to two leading options: the phone and/or the mode, in any order
for _ in 1 2; do
  case "${1:-}" in
    --usb)  mode=usb;  shift ;;
    --wifi) mode=wifi; shift ;;
    a9|A9)  phone=a9;  shift ;;
    a32|A32|a3|A3) phone=a32; shift ;;
    s21|S21|s2|S2) phone=s21; shift ;;
    -h|--help) sed -n "2,$(($(grep -n '^set -euo' "$0" | cut -d: -f1)-1))p" "$0"; exit 0 ;;
  esac
done
if [ -z "$phone" ]; then
  if [ -t 0 ] && [ -t 2 ]; then
    read -rp "Phone? a9, a32 (a3) or s21 (s2) [a9]: " phone </dev/tty
  fi
  phone="${phone:-a9}"
fi

case "$phone" in
  a9|A9)
    D_IP=192.168.15.51; D_USER=u0_a183; D_MAC=98:39:8e:4c:68:b5; D_SERIAL=b2c95802;    D_USB=8022; HOST_ALIAS=termux ;;
  a32|A32|a3|A3)
    D_IP=192.168.15.31; D_USER=u0_a290; D_MAC=fe:8c:88:1f:16:31; D_SERIAL=RQ8R70042LW; D_USB=8023; HOST_ALIAS=a32 ;;
  s21|S21|s2|S2)
    D_IP=192.168.15.6;  D_USER=u0_a372; D_MAC=86:69:b6:8a:85:05; D_SERIAL=RQCRC01CCVE; D_USB=8024; HOST_ALIAS=s21
    # Wireless debugging: no fixed adb name; prefer USB, then 192.168.15.6:<any port>, then the mDNS name
    if [ -z "${ADB_SERIAL:-}" ] && command -v adb >/dev/null; then
      ADB_SERIAL="$(adb devices | awk -v s="$D_SERIAL" -v ip="$D_IP" '$2=="device" && ($1==s || index($1, ip":")==1 || index($1, "adb-"s"-")==1) {print $1}' \
        | awk -v s="$D_SERIAL" '$1==s{print; f=1; exit} {l[NR]=$1} END{if(!f && NR) print l[1]}')"
    fi ;;
  *) echo "[ssh_con] unknown phone '$phone' (use a9, a32 or s21)" >&2; exit 2 ;;
esac

PHONE_IP="${PHONE_IP:-$D_IP}"
PHONE_USER="${PHONE_USER:-$D_USER}"
PHONE_PORT="${PHONE_PORT:-8022}"
USB_PORT="${USB_PORT:-$D_USB}"
PHONE_MAC="${PHONE_MAC:-$D_MAC}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519}"
ADB_SERIAL="${ADB_SERIAL:-$D_SERIAL}"
ADB=(adb -s "$ADB_SERIAL")

# The port is chosen per host in connect_port (Wi-Fi: PHONE_PORT, USB: USB_PORT)
SSH_BASE=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o ConnectTimeout=5
          -o HostKeyAlias="$HOST_ALIAS" -o StrictHostKeyChecking=accept-new)

log()       { echo "[ssh_con] $*" >&2; }
port_open() { timeout 3 bash -c "</dev/tcp/$1/$PHONE_PORT" 2>/dev/null; }
connect_port() { [ "$1" = 127.0.0.1 ] && echo "$USB_PORT" || echo "$PHONE_PORT"; }
ssh_opts()  { SSH_OPTS=(-p "$(connect_port "$1")" "${SSH_BASE[@]}"); }
adb_ok()    { command -v adb >/dev/null && [ "$("${ADB[@]}" get-state 2>/dev/null)" = device ]; }

# Phone Wi-Fi power saving stops answering ARP while idle, so the PC cannot find it.
# Pinging the PC from the phone (through adb) wakes Wi-Fi and refreshes the PC's ARP entry.
wake_wifi_via_adb() {
  adb_ok || return 1
  local pc_ip
  pc_ip="$(ip route get "$PHONE_IP" 2>/dev/null | awk '{for(i=1;i<NF;i++) if($i=="src") print $(i+1)}')"
  [ -n "$pc_ip" ] || return 1
  log "Wi-Fi not answering: waking the phone's Wi-Fi (phone pings $pc_ip)"
  "${ADB[@]}" shell ping -c 2 -W 2 "$pc_ip" >/dev/null 2>&1 || true
}

# DHCP may give the phone a new IP: find it on the local network by its MAC (ping sweep + neighbour table).
find_ip_by_mac() {
  local net ip
  net="$(ip -4 route get "$PHONE_IP" 2>/dev/null | awk '{for(i=1;i<NF;i++) if($i=="src") print $(i+1)}' | cut -d. -f1-3)"
  [ -n "$net" ] || return 1
  log "phone not at $PHONE_IP: looking for MAC $PHONE_MAC on $net.0/24"
  for i in $(seq 1 254); do ping -c1 -W1 "$net.$i" >/dev/null 2>&1 & done; wait
  ip="$(ip neigh | awk -v m="$PHONE_MAC" 'tolower($5)==tolower(m) && $1 ~ /^[0-9.]+$/ {print $1; exit}')"
  [ -n "$ip" ] && [ "$ip" != "$PHONE_IP" ] || return 1
  log "found the phone at $ip (update PHONE_IP / ~/.ssh/config, or reserve the IP in the router)"
  PHONE_IP="$ip"
}

# Prints the host to use (PHONE_IP or 127.0.0.1), or fails.
find_host() {
  if [ "$mode" != usb ]; then
    if port_open "$PHONE_IP" || { wake_wifi_via_adb && port_open "$PHONE_IP"; } \
       || { find_ip_by_mac && port_open "$PHONE_IP"; }; then
      echo "$PHONE_IP"; return 0
    fi
  fi
  if [ "$mode" != wifi ] && adb_ok; then
    "${ADB[@]}" forward tcp:"$USB_PORT" tcp:"$PHONE_PORT" >/dev/null
    # adb forward accepts the TCP connection even when sshd is down, so check for a real SSH banner
    if [ -n "$(ssh-keyscan -T 3 -p "$USB_PORT" 127.0.0.1 2>/dev/null)" ]; then
      echo 127.0.0.1; return 0
    fi
  fi
  return 1
}

start_sshd_via_adb() {
  adb_ok || return 1
  log "sshd not reachable: opening Termux and typing 'sshd' on the phone"
  "${ADB[@]}" shell input keyevent 224                                   # wake screen
  "${ADB[@]}" shell am start -n com.termux/.app.TermuxActivity >/dev/null 2>&1
  sleep 3
  "${ADB[@]}" shell input text sshd
  "${ADB[@]}" shell input keyevent 66                                    # Enter
  sleep 3
}

key_ok() { ssh_opts "$1"; ssh "${SSH_OPTS[@]}" -o BatchMode=yes "$PHONE_USER@$1" true 2>/dev/null; }

# sshd is up but refuses the key: append the public key and fix the modes sshd checks (StrictModes).
fix_key() {
  local host="$1" pub
  pub="$(cut -d' ' -f1,2 "$SSH_KEY.pub")"
  if adb_ok; then
    log "key refused: typing it into Termux ~/.ssh/authorized_keys over adb"
    "${ADB[@]}" shell input keyevent 224
    "${ADB[@]}" shell am start -n com.termux/.app.TermuxActivity >/dev/null 2>&1
    sleep 3
    # input text: spaces as %s, no quotes or $ (see AGENTS.md)
    "${ADB[@]}" shell "input text 'mkdir%s-p%s~/.ssh%s&&%secho%s${pub/ /%s}%s>>%s~/.ssh/authorized_keys%s&&%schmod%s700%s~%s~/.ssh%s&&%schmod%s600%s~/.ssh/authorized_keys'"
    "${ADB[@]}" shell input keyevent 66
    sleep 2
    key_ok "$host" && return 0
  fi
  return 1   # no adb: sshd is key-only, so there is no password way to put the key back
}

if host="$(find_host)" || { start_sshd_via_adb && host="$(find_host)"; }; then
  if ! key_ok "$host" && ! fix_key "$host"; then
    log "sshd at $host refuses $SSH_KEY and the key could not be restored."
    log "Plug the phone in (adb serial $ADB_SERIAL) so the key can be typed into Termux, then rerun this script."
    exit 1
  fi
  ssh_opts "$host"
  log "connecting to $phone: $PHONE_USER@$host:$(connect_port "$host")"
  if [ $# -gt 0 ] && [ "${NO_BASHRC:-0}" != 1 ]; then
    # Run commands in "bashrc mode": load ~/.bashrc (aliases, ssh-agent, services, start folder)
    # the same way as an interactive session. PS1 is set because the bashrc returns early without it.
    # NO_BASHRC=1 ./ssh_con.sh 'cmd' skips this.
    exec ssh "${SSH_OPTS[@]}" "$PHONE_USER@$host" "bash -c $(printf '%q' "PS1=ssh_con; shopt -s expand_aliases; . ~/.bashrc"$'\n'"$*")"
  fi
  exec ssh "${SSH_OPTS[@]}" "$PHONE_USER@$host" "$@"
fi

log "could not reach Termux."
log "On the phone: open Termux and run 'sshd'. Check Wi-Fi ($PHONE_IP) or the USB cable (adb devices)."
exit 1
