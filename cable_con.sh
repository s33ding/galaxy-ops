#!/usr/bin/env bash
# Plug a phone in by USB and run this: it finds which phone it is (by serial), its current Wi-Fi IP and network,
# checks that the PC can reach it, turns on adb over Wi-Fi and prints how to connect.
#
# Usage:
#   ./cable_con.sh            # every known phone on a USB cable
#   ./cable_con.sh a9         # only that phone (a9, a32, s21)
#   ./cable_con.sh --screen   # also open scrcpy over Wi-Fi (via screen_wifi.sh)
#
# Phones: a9 b2c95802 (u0_a183), a32 RQ8R70042LW (u0_a290), s21 RQCRC01CCVE (u0_a372)
set -euo pipefail

want=""
screen=0
for a in "$@"; do
  case "$a" in
    a9|A9) want=a9 ;;
    a32|A32|a3|A3) want=a32 ;;
    s21|S21|s2|S2) want=s21 ;;
    --screen) screen=1 ;;
    -h|--help) sed -n "2,$(($(grep -n '^set -euo' "$0" | cut -d: -f1)-1))p" "$0"; exit 0 ;;
    *) echo "unknown argument '$a' (use a9, a32, s21, --screen)" >&2; exit 2 ;;
  esac
done

here="$(dirname "$(readlink -f "$0")")"
log() { echo "[cable_con] $*" >&2; }
name_of() { case "$1" in b2c95802) echo a9 ;; RQ8R70042LW) echo a32 ;; RQCRC01CCVE) echo s21 ;; *) echo "" ;; esac; }
user_of() { case "$1" in a9) echo u0_a183 ;; a32) echo u0_a290 ;; s21) echo u0_a372 ;; esac; }

command -v adb >/dev/null || { log "adb not installed"; exit 1; }
adb start-server >/dev/null 2>&1 || true

# USB devices only (serials without ':'); "unauthorized" means the phone is waiting for "Allow USB debugging"
mapfile -t usb < <(adb devices | awk 'NR>1 && $1 !~ /:/ && $2 != "" {print $1" "$2}')
[ "${#usb[@]}" -gt 0 ] || { log "no phone on USB. Plug the cable in, unlock the phone and allow USB debugging."; exit 1; }

pc_ssid="$(nmcli -t -f active,ssid dev wifi 2>/dev/null | awk -F: '$1=="yes"{print $2; exit}')"
rc=0
found=0
for line in "${usb[@]}"; do
  serial="${line% *}"; state="${line#* }"
  phone="$(name_of "$serial")"
  [ -n "$want" ] && [ "$phone" != "$want" ] && continue
  [ -n "$phone" ] || { log "$serial: not a known phone, skipping"; continue; }
  found=1
  if [ "$state" != device ]; then
    log "$phone: adb state '$state'. Unlock the phone and tap Allow on the USB debugging prompt."; rc=1; continue
  fi
  S=(adb -s "$serial")
  ip="$("${S[@]}" shell ip -4 addr show wlan0 2>/dev/null | awk '/inet /{sub(/\/.*/,"",$2); print $2; exit}')"
  ssid="$("${S[@]}" shell dumpsys wifi 2>/dev/null | grep -m1 'mWifiInfo' | sed -E 's/.*\[SSID: ([^,]*),.*/\1/' || true)"
  if [ -z "$ip" ]; then
    log "$phone: Wi-Fi off or not connected. Turn Wi-Fi on and run again."; rc=1; continue
  fi
  log "$phone: $ip on Wi-Fi '${ssid:-?}' (PC on '${pc_ssid:-wired/?}')"

  # Can the PC and the phone see each other? (phone ping first: wakes its Wi-Fi power saving)
  pc_ip="$(ip -4 route get "$ip" 2>/dev/null | awk '{for(i=1;i<NF;i++) if($i=="src") print $(i+1)}')"
  "${S[@]}" shell ping -c 2 -W 2 "$pc_ip" >/dev/null 2>&1 || true
  if ! ping -c 2 -W 2 "$ip" >/dev/null 2>&1; then
    log "$phone: the PC cannot reach $ip."
    if [ -n "$ssid" ] && [ -n "$pc_ssid" ] && [ "$ssid" != "$pc_ssid" ]; then
      log "  phone is on '$ssid', PC on '$pc_ssid': the router isolates them. Put the phone on '$pc_ssid'."
    else
      log "  same network but no answer: router client/AP isolation, or a VPN on the phone or PC."
    fi
    rc=1; continue
  fi

  if [ "$screen" = 1 ]; then
    PHONE_IP="$ip" ADB_SERIAL="$serial" "$here/screen_wifi.sh" "$phone" & continue
  fi
  if PHONE_IP="$ip" ADB_SERIAL="$serial" timeout 60 "$here/screen_wifi.sh" "$phone" --connect; then
    log "$phone: adb over Wi-Fi ON at $ip:5555 (the cable can come out)"
    log "  screen: ./screen_wifi.sh $phone    ssh: ssh -p 8022 $(user_of "$phone")@$ip"
  else
    log "$phone: could not turn on adb over Wi-Fi"; rc=1
  fi
done
[ "$found" = 1 ] || { log "no ${want:-known} phone on USB"; exit 1; }
wait
exit $rc
