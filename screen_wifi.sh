#!/usr/bin/env bash
# Show and control the phone screen over Wi-Fi with scrcpy (no cable).
#
# Android 8 has no "Wireless debugging", so adb over Wi-Fi must be enabled from USB
# once per phone boot (`adb tcpip 5555`). After that the cable can stay unplugged until the
# next reboot.
#
# Usage:
#   ./screen_wifi.sh               # no phone given: opens all three (a9, a32 and s21) over Wi-Fi
#   ./screen_wifi.sh a32           # pick the phone: a9, a32 (or a3), s21 (or s2)
#   ./screen_wifi.sh a3 --off      # back to USB-only adb for that phone (closes port 5555 on it)
#   ./screen_wifi.sh a9 -- --turn-screen-off   # anything after -- goes to scrcpy
#   ./screen_wifi.sh a9 --connect  # only make sure adb over Wi-Fi is on and connected, no scrcpy
#                                  # (used by tools/keepalive/phone_keepalive.sh)
#   ./screen_wifi.sh a9 --no-unlock  # open scrcpy without unlocking the lock screen
# Unlock: when scrcpy opens and the phone is locked, the screen is woken and the PIN/password from
# .env (lines `a9=...`, `a32=...`; printable ASCII, no single quote) is typed with adb. Never done by --connect or --off.
# Without a phone argument (or PHONE env) it opens all phones; with --off it closes all. PHONE=a32 also works.
# A phone that is not reachable is skipped with a message; the others still open.
# If adb over Wi-Fi is off, it turns it on from USB, but only on that phone's own cable (its serial).
#
# Phones:  a9  SM-A910F  192.168.15.51  serial b2c95802
#          a32 SM-A325M  192.168.15.31  serial RQ8R70042LW
#          s21 Galaxy S21 Ultra  192.168.15.6  serial RQCRC01CCVE  Android "Wireless debugging" (pair once: adb pair <ip:port> <code>).
#              Its port changes each time Wireless debugging is turned on: the script uses the one already
#              connected, else finds it by mDNS, else 5555 (enabled from its USB cable like the others),
#              else asks for it (or S21_PORT=<port>).
# IP: found by itself (USB cable: asks the phone; else an adb Wi-Fi connection to that phone; else the default above).
# Env: PHONE_IP, ADB_SERIAL (override the phone's defaults), ADB_PORT (default 5555)
set -euo pipefail

phone="${PHONE:-}"
off=0
connect_only=0
no_unlock="${NO_UNLOCK:-0}"
for _ in 1 2 3 4; do
  case "${1:-}" in
    a9|A9) phone=a9; shift ;;
    a32|A32|a3|A3) phone=a32; shift ;;
    s21|S21|s2|S2) phone=s21; shift ;;
    --off) off=1; shift ;;
    --connect) connect_only=1; shift ;;
    --no-unlock) no_unlock=1; export NO_UNLOCK=1; shift ;;
    -h|--help) sed -n "2,$(($(grep -n '^set -euo' "$0" | cut -d: -f1)-1))p" "$0"; exit 0 ;;
  esac
done
if [ -z "$phone" ]; then
  # No phone given: run for both (scrcpy windows open side by side; --off runs one after the other)
  unset PHONE_IP ADB_SERIAL
  self="$(readlink -f "$0")"
  rc=0
  if [ "$off" = 1 ]; then
    bash "$self" a9 --off || rc=1
    bash "$self" a32 --off || rc=1
    bash "$self" s21 --off || rc=1
    exit $rc
  fi
  if [ "$connect_only" = 1 ]; then
    bash "$self" a9 --connect || rc=1
    bash "$self" a32 --connect || rc=1
    bash "$self" s21 --connect || rc=1
    exit $rc
  fi
  bash "$self" a9 "$@" & p1=$!
  bash "$self" a32 "$@" & p2=$!
  bash "$self" s21 "$@" & p3=$!
  wait "$p1" || rc=1
  wait "$p2" || rc=1
  wait "$p3" || rc=1
  exit $rc
fi
case "$phone" in
  a9|A9)         D_IP=192.168.15.51; D_SERIAL=b2c95802;    NAME="A9 (SM-A910F)" ;;
  a32|A32|a3|A3) D_IP=192.168.15.31; D_SERIAL=RQ8R70042LW; NAME="A32 (SM-A325M)" ;;
  s21|S21|s2|S2) D_IP=192.168.15.6;  D_SERIAL=RQCRC01CCVE; NAME="S21 Ultra" ;;
  *) echo "[screen_wifi] unknown phone '$phone' (use a9, a32 or s21)" >&2; exit 2 ;;
esac

ADB_SERIAL="${ADB_SERIAL:-$D_SERIAL}"
ADB_PORT="${ADB_PORT:-5555}"
log() { echo "[screen_wifi] $*" >&2; }

# Find the phone's current Wi-Fi IP (DHCP and other networks change it):
# 1. USB cable plugged in: ask the phone (wlan0). 2. An adb Wi-Fi connection that is this phone
# (matched by ro.serialno). 3. The default IP above.
discover_ip() {
  local ip t
  if adb devices | awk -v s="$ADB_SERIAL" 'NR>1 && $1==s && $2=="device"{f=1} END{exit !f}'; then
    ip="$(adb -s "$ADB_SERIAL" shell ip -4 addr show wlan0 2>/dev/null | awk '/inet /{sub(/\/.*/,"",$2); print $2; exit}')"
    [ -n "$ip" ] && { echo "$ip"; return 0; }
  fi
  for t in $(adb devices | awk 'NR>1 && $2=="device" && $1 ~ /^[0-9.]+:[0-9]+$/ {print $1}'); do
    if [ "$(adb -s "$t" shell getprop ro.serialno 2>/dev/null | tr -d '\r')" = "$ADB_SERIAL" ]; then
      echo "${t%:*}"; return 0
    fi
  done
  echo "$D_IP"
}
if [ -z "${PHONE_IP:-}" ]; then
  PHONE_IP="$(discover_ip)"
  [ "$PHONE_IP" = "$D_IP" ] || log "$NAME found at $PHONE_IP (default $D_IP)"
fi
TARGET="$PHONE_IP:$ADB_PORT"

# S21: Wireless debugging listens on a new random port each time it is turned on
if [ "$phone" = s21 ]; then
  if [ -n "${S21_PORT:-}" ]; then
    TARGET="$PHONE_IP:$S21_PORT"
  else
    cur="$(adb devices | awk -v ip="$PHONE_IP" 'NR>1 && $2=="device" && index($1, ip":")==1 {print $1; exit}')"
    [ -n "$cur" ] || cur="$(adb mdns services 2>/dev/null | awk -v ip="$PHONE_IP" '/_adb-tls-connect/ {for(i=1;i<=NF;i++) if(index($i, ip":")==1) {print $i; exit}}')"
    # Already on 5555 (adb tcpip from USB), or its USB cable is plugged in: use the common 5555 path below
    if [ -z "$cur" ] && { adb devices | grep -q "^$PHONE_IP:$ADB_PORT[[:space:]]*device" \
         || adb devices | awk -v s="$ADB_SERIAL" '$1==s && $2=="device"{f=1} END{exit !f}'; }; then
      cur="$PHONE_IP:$ADB_PORT"
    fi
    if [ -z "$cur" ] && [ "$off" = 0 ] && [ -t 0 ]; then
      read -rp "S21 port (Developer options > Wireless debugging > IP address & port): " p </dev/tty
      [ -n "$p" ] && cur="$PHONE_IP:${p##*:}"
    fi
    if [ -z "$cur" ]; then
      [ "$off" = 1 ] && { log "S21 not connected, nothing to turn off"; exit 0; }
      log "S21: turn on Wireless debugging (or plug its USB cable), or pass its port (S21_PORT=<port>)."
      log "First time only: Pair device with pairing code, then: adb pair $PHONE_IP:<pair-port> <code>"
      exit 1
    fi
    TARGET="$cur"
  fi
fi

# Only this phone's own USB serial, never another plugged-in phone
usb_serial() { adb devices | awk -v s="$ADB_SERIAL" 'NR>1 && $1==s && $2=="device" {print $1; exit}'; }
wifi_ok()    { adb devices | grep -q "^${TARGET}[[:space:]]*device"; }

if [ "$off" = 1 ]; then
  if wifi_ok; then adb -s "$TARGET" usb >/dev/null; else s="$(usb_serial)"; [ -n "$s" ] && adb -s "$s" usb >/dev/null; fi
  adb disconnect "$TARGET" >/dev/null 2>&1 || true
  log "adb over Wi-Fi OFF (port $ADB_PORT closed on the phone)"
  exit 0
fi
[ "${1:-}" = "--" ] && shift

if ! wifi_ok; then
  adb connect "$TARGET" >/dev/null 2>&1 || true
  sleep 1
fi

if ! wifi_ok; then
  serial="$(usb_serial)"
  if [ "$phone" = s21 ] && [ -z "$serial" ]; then
    log "Could not connect to S21 at $TARGET. Is Wireless debugging on, and was the PC paired (adb pair)?"
    exit 1
  fi
  if [ -z "$serial" ]; then
    log "$NAME not reachable on $TARGET and its USB cable (serial $ADB_SERIAL) is not plugged in."
    log "adb over Wi-Fi is off (the phone rebooted?). Plug the cable in once and run this again."
    exit 1
  fi
  log "Enabling adb over Wi-Fi from USB ($serial): adb tcpip $ADB_PORT"
  adb -s "$serial" tcpip "$ADB_PORT" >/dev/null
  sleep 3
  # Wake the phone's Wi-Fi (power saving drops ARP when idle) before connecting
  adb -s "$serial" shell ping -c 2 -W 2 "$(ip route get "$PHONE_IP" | awk '{for(i=1;i<NF;i++) if($i=="src") print $(i+1)}')" >/dev/null 2>&1 || true
  for _ in 1 2 3 4 5; do
    adb connect "$TARGET" >/dev/null 2>&1 || true
    wifi_ok && break
    sleep 2
  done
  wifi_ok || { log "Could not connect to $TARGET"; exit 1; }
  log "adb over Wi-Fi ON. You can unplug the cable now."
fi

[ "$connect_only" = 1 ] && exit 0

# Unlock the lock screen with the secret from .env (never printed, never in the log)
locked() { adb -s "$TARGET" shell dumpsys window 2>/dev/null | grep -Eq 'mShowingLockscreen=true|isKeyguardShowing=true|mKeyguardShowing=true'; }
# The password screen is FLAG_SECURE (black in scrcpy), so look for its input field with uiautomator
bouncer_open() {
  adb -s "$TARGET" shell 'uiautomator dump /sdcard/Download/.ui_unlock.xml >/dev/null 2>&1; cat /sdcard/Download/.ui_unlock.xml; rm -f /sdcard/Download/.ui_unlock.xml' 2>/dev/null \
    | grep -Eq 'resource-id="[^"]*:id/(passwordEntry|pinEntry)"'
}

unlock_phone() {
  local envf secret size w h i c esc
  envf="$(dirname "$(readlink -f "$0")")/.env"
  [ -r "$envf" ] || return 0
  secret="$(sed -n "s/^${phone}=//p" "$envf" | head -n1 | tr -d '\r')"
  [ -n "$secret" ] || return 0
  locked || return 0
  case "$secret" in
    *[![:print:]]*) log "unlock: the .env secret for $phone has a non-printable character; skipping"; return 0 ;;
  esac
  log "Phone is locked: unlocking with the .env secret for $phone"
  size="$(adb -s "$TARGET" shell wm size | grep -o '[0-9]*x[0-9]*' | tail -n1)"
  w="${size%x*}"; h="${size#*x}"
  # Wake, then always swipe up first: the password field only exists after the swipe
  adb -s "$TARGET" shell input keyevent 224
  sleep 0.7
  adb -s "$TARGET" shell input swipe $((w/2)) $((h*4/5)) $((w/2)) $((h/5)) 300
  sleep 1.2
  if ! bouncer_open; then
    log "unlock: no password field after the first swipe, swiping again"
    adb -s "$TARGET" shell input keyevent 224
    sleep 0.5
    adb -s "$TARGET" shell input swipe $((w/2)) $((h*4/5)) $((w/2)) $((h/5)) 300
    sleep 1.2
  fi
  bouncer_open || { log "unlock: password screen did not open; not typing"; return 1; }
  sleep 0.5
  # One character at a time; each one single-quoted for the phone's shell (' becomes '\'')
  for ((i = 0; i < ${#secret}; i++)); do
    c="${secret:i:1}"
    case "$c" in
      " ") adb -s "$TARGET" shell input keyevent 62 ;;
      "'") adb -s "$TARGET" shell "input text \"'\"" ;;
      *) esc="$c"; adb -s "$TARGET" shell "input text '$esc'" ;;
    esac >/dev/null 2>&1 || { log "unlock: adb input failed at character $((i+1)); not pressing Enter"; return 1; }
    sleep 0.15
  done
  adb -s "$TARGET" shell input keyevent 66
  for _ in 1 2 3 4 5 6; do locked || { log "Unlocked"; return 0; }; sleep 0.5; done
  log "unlock: still locked after typing (wrong secret in .env?). Not retrying, to avoid a lockout."
  return 1
}
[ "$no_unlock" = 1 ] || unlock_phone || true

log "Opening scrcpy on $NAME at $TARGET"
# Lower bitrate and size than USB defaults, so Wi-Fi stays smooth.
# -w keeps the phone awake while mirroring.
exec scrcpy -s "$TARGET" -w --window-title="$NAME" --video-bit-rate=4M --max-size=1280 --max-fps=30 "$@"
