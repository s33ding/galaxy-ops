#!/usr/bin/env bash
# Make (or renew) the TLS certificate for Drive's direct-IP HTTPS port (A9 :8443) and install it on the phone.
# mkcert signs it with the same local CA as Caddy (galaxy.ops), for every IP given plus 127.0.0.1/localhost.
# The key goes straight to the phone (mode 600) and is deleted here; it is never printed.
#
# Usage:
#   tools/drive_tls.sh                      # A9's current Wi-Fi IP (read over USB) + the home IP 192.168.15.51
#   tools/drive_tls.sh 192.168.68.106 ...   # these IPs
# Env: SSH_HOST (default termux-usb, else termux)
set -euo pipefail
command -v mkcert >/dev/null || { echo "mkcert not installed" >&2; exit 1; }
HOST="${SSH_HOST:-termux-usb}"
ips=("$@")
if [ "${#ips[@]}" -eq 0 ]; then
  cur="$(adb -s b2c95802 shell ip -4 addr show wlan0 2>/dev/null | awk '/inet /{sub(/\/.*/,"",$2); print $2; exit}')"
  ips=(192.168.15.51); [ -n "$cur" ] && [ "$cur" != 192.168.15.51 ] && ips+=("$cur")
fi
for ip in "${ips[@]}"; do
  [[ "$ip" =~ ^(10|192\.168|172\.(1[6-9]|2[0-9]|3[01]))\.[0-9.]+$ ]] || { echo "not a private IPv4: $ip" >&2; exit 2; }
done
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkcert -cert-file "$tmp/drive.pem" -key-file "$tmp/drive-key.pem" "${ips[@]}" 127.0.0.1 localhost >/dev/null 2>&1
tar -C "$tmp" -cf - drive.pem drive-key.pem | ssh -o BatchMode=yes "$HOST" '
  set -e; d=~/.config/drive/tls; mkdir -p "$d"; chmod 700 "$d"
  tar -xf - -C "$d"; chmod 644 "$d/drive.pem"; chmod 600 "$d/drive-key.pem"
  if nginx -t 2>/dev/null; then nginx -s reload; echo "nginx reloaded"; else echo "cert installed; nginx -t fails (config not deployed yet?)"; fi'
echo "certificate for: ${ips[*]} 127.0.0.1 localhost"
