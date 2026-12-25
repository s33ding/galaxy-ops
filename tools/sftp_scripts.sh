#!/usr/bin/env bash
# Open an SFTP session in the phone's Scripts folder (Download/Scripts) through Termux sshd (port 8022).
# Usage: tools/sftp_scripts.sh [a9|a32] [--usb]      e.g. then: put script.sh / get tools/x.sh
#        tools/sftp_scripts.sh a9 -b batchfile       (extra args go to sftp)
set -euo pipefail
phone=a9; usb=0
while [ $# -gt 0 ]; do
  case "$1" in
    a9|A9) phone=a9; shift ;;
    a32|A32|a3|A3) phone=a32; shift ;;
    --usb) usb=1; shift ;;
    *) break ;;
  esac
done
case "$phone:$usb" in
  a9:0) host=termux ;;      a9:1) host=termux-usb ;;
  a32:0) host=a32 ;;        a32:1) host=a32-usb ;;
esac
exec sftp "$@" "$host:/storage/emulated/0/Download/Scripts"
