#!/usr/bin/env bash
# Install (or remove) the phone keepalive as a systemd --user service on the PC.
#   ./install.sh               install, enable, start
#   ./install.sh --uninstall   stop, disable, remove
# Logs: journalctl --user -u phone-keepalive -f
# To run while logged out (after a PC reboot, before login): sudo loginctl enable-linger "$USER"
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
unit="$HOME/.config/systemd/user/phone-keepalive.service"

if [ "${1:-}" = --uninstall ]; then
  systemctl --user disable --now phone-keepalive.service 2>/dev/null || true
  rm -f "$unit"
  systemctl --user daemon-reload
  echo "phone-keepalive removed"
  exit 0
fi

chmod +x "$here/phone_keepalive.sh"
mkdir -p "$(dirname "$unit")"
sed "s|%h/Github/termux|$(cd "$here/../.." && pwd)|" "$here/phone-keepalive.service" > "$unit"
systemctl --user daemon-reload
systemctl --user enable --now phone-keepalive.service
systemctl --user --no-pager status phone-keepalive.service | head -n 5
[ "$(loginctl show-user "$USER" -p Linger --value)" = yes ] \
  || echo "Note: linger is off, so it only runs while you are logged in. Enable: sudo loginctl enable-linger $USER"
