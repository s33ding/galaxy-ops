#!/data/data/com.termux/files/usr/bin/bash
# Termux base setup (run on the phone): full upgrade, base tools, sshd on port 8022.
# The full upgrade is required: installing android-tools on an outdated Termux fails with
# "CANNOT LINK EXECUTABLE ... cannot locate symbol _ZNSt6__ndk1..." (old libc++).
set -euo pipefail
pkg upgrade -y -o Dpkg::Options::=--force-confnew
pkg install -y openssh git curl wget python nano jq termux-api android-tools nmap
# Optional: authorize a PC key, e.g.  PUBKEY="ssh-ed25519 AAAA... user@pc" bash termux_setup.sh
if [ -n "${PUBKEY:-}" ]; then
  mkdir -p ~/.ssh && chmod 700 ~/.ssh
  grep -qxF "$PUBKEY" ~/.ssh/authorized_keys 2>/dev/null || echo "$PUBKEY" >> ~/.ssh/authorized_keys
  chmod 600 ~/.ssh/authorized_keys
fi
# Keys only: no password or keyboard-interactive login (Include in sshd_config reads sshd_config.d first)
mkdir -p "$PREFIX/etc/ssh/sshd_config.d"
printf '%s\n' "# keys only (termux_setup.sh): no password or keyboard-interactive login" \
  "PasswordAuthentication no" "KbdInteractiveAuthentication no" "PubkeyAuthentication yes" \
  > "$PREFIX/etc/ssh/sshd_config.d/00-keys-only.conf"
grep -q '^Include .*sshd_config.d' "$PREFIX/etc/ssh/sshd_config" \
  || sed -i "1i Include $PREFIX/etc/ssh/sshd_config.d/*.conf" "$PREFIX/etc/ssh/sshd_config"
[ -s ~/.ssh/authorized_keys ] || echo "WARNING: no key in ~/.ssh/authorized_keys: set PUBKEY=... or you cannot log in over ssh"
sshd -t
pgrep -x sshd >/dev/null || sshd
adb version | head -1
ssh -V
echo "sshd listening on port 8022 (user: $(whoami))"
