#!/usr/bin/env bash
# SSH into Termux over the USB cable only (adb forward), never Wi-Fi.
# Same arguments as ssh_con.sh (phone a9|a32|s21, optional command); --wifi is not accepted.
#
# Usage:
#   ./cable_con_ssh.sh            # asks which phone, interactive shell
#   ./cable_con_ssh.sh a32        # pick the phone
#   ./cable_con_ssh.sh a9 uptime  # run one command
set -euo pipefail
for a in "$@"; do
  [ "$a" = --wifi ] && { echo "[cable_con_ssh] --wifi is not allowed here; use ssh_con.sh" >&2; exit 2; }
done
case "${1:-}" in
  -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
esac
exec "$(dirname "$(readlink -f "$0")")/ssh_con.sh" --usb "$@"
