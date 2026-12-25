#!/usr/bin/env bash
# Make Termux the same on every phone, from the PC, over SSH:
#   ~/.bashrc                       <- termux/my_bashrc.txt (old one kept as ~/.bashrc.bak.<date>)
#   Download/Scripts/tools/         <- ssh-on.sh, ssh-off.sh, ssh_con.sh (other tools there are left alone)
#   ~/.ssh/config                   <- Host a9, a32, s21 (old one kept as ~/.ssh/config.bak.<date>)
#   ~/.ssh/id_ed25519               created if missing (the phone's own key, no passphrase, never leaves the phone)
#   ~/.ssh/authorized_keys          the other phones' keys with full shell access (replaces older sftp-only lines);
#                                   the PC key and any other line stay as they are
# Then from any phone: `a9`, `a32`, `s21` (or `ssh_con <phone>`, or plain `ssh <phone>`).
#
# Usage: termux/sync_phones.sh [a9] [a32] [s21]    (default: all three; a phone that is not reachable is skipped)
# Undo on a phone: restore the .bak.<date> files, and delete the other phones' lines from ~/.ssh/authorized_keys.
set -euo pipefail

REPO="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
declare -A ALIAS=([a9]=termux [a32]=a32 [s21]=s21)   # PC ~/.ssh/config aliases
ALL=(a9 a32 s21)
targets=("$@")
[ ${#targets[@]} -gt 0 ] || targets=("${ALL[@]}")
for p in "${targets[@]}"; do [ -n "${ALIAS[$p]:-}" ] || { echo "unknown phone '$p' (use a9, a32 or s21)" >&2; exit 2; }; done

log() { echo "[sync_phones] $*" >&2; }
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=8)

# 1. Every reachable phone gets its own key; collect the public keys (public, safe to pass around)
declare -A PUB
for p in "${ALL[@]}"; do
  if pub="$("${SSH[@]}" "${ALIAS[$p]}" 'mkdir -p ~/.ssh && chmod 700 ~/.ssh
      [ -f ~/.ssh/id_ed25519 ] || ssh-keygen -q -t ed25519 -N "" -C "termux@$(getprop ro.product.model)" -f ~/.ssh/id_ed25519
      cat ~/.ssh/id_ed25519.pub' 2>/dev/null)" && [ -n "$pub" ]; then
    PUB[$p]="$pub"
  else
    log "$p: not reachable over SSH (${ALIAS[$p]}), skipped"
  fi
done

# ~/.ssh/config for the phones (same on all three)
PHONE_SSH_CONFIG='# Managed by termux/sync_phones.sh (PC repo). Jump between phones: ssh a9 | ssh a32 | ssh s21
Host a9
  HostName 192.168.15.51
  User u0_a183
Host a32
  HostName 192.168.15.31
  User u0_a290
Host s21
  HostName 192.168.15.6
  User u0_a372
Host a9 a32 s21
  Port 8022
  IdentityFile ~/.ssh/id_ed25519
  IdentitiesOnly yes
  PasswordAuthentication no
  KbdInteractiveAuthentication no
  StrictHostKeyChecking accept-new
  ConnectTimeout 5'

stage="$(mktemp -d)"; trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/tools"
cp "$REPO/termux/my_bashrc.txt" "$stage/bashrc"
cp "$REPO/termux/ssh-on.sh" "$REPO/termux/ssh-off.sh" "$REPO/ssh_con.sh" "$stage/tools/"
printf '%s\n' "$PHONE_SSH_CONFIG" > "$stage/ssh_config"

rc=0
for p in "${targets[@]}"; do
  [ -n "${PUB[$p]:-}" ] || { rc=1; continue; }
  : > "$stage/peer_keys"
  for q in "${ALL[@]}"; do
    [ "$q" != "$p" ] && [ -n "${PUB[$q]:-}" ] && echo "${PUB[$q]}" >> "$stage/peer_keys"
  done
  log "$p: installing bashrc, tools, ssh config and $(wc -l < "$stage/peer_keys") phone key(s)"
  # shellcheck disable=SC2016  # runs on the phone
  if ! tar -C "$stage" -cf - . | "${SSH[@]}" "${ALIAS[$p]}" 'set -e
      S="$PREFIX/tmp/sync_phones"; rm -rf "$S"; mkdir -p "$S"; tar -xf - -C "$S"
      d="$(date +%Y%m%d-%H%M%S)"; DL=/storage/emulated/0/Download
      cmp -s "$S/bashrc" ~/.bashrc || { [ -f ~/.bashrc ] && cp -p ~/.bashrc ~/.bashrc.bak.$d; cp "$S/bashrc" ~/.bashrc; }
      mkdir -p "$DL/Scripts/tools" && cp "$S"/tools/* "$DL/Scripts/tools/"
      cmp -s "$S/ssh_config" ~/.ssh/config || { [ -f ~/.ssh/config ] && cp -p ~/.ssh/config ~/.ssh/config.bak.$d; cp "$S/ssh_config" ~/.ssh/config; }
      touch ~/.ssh/authorized_keys; cp -p ~/.ssh/authorized_keys ~/.ssh/authorized_keys.bak.$d
      while read -r t k c; do
        [ -n "$k" ] || continue
        grep -vF "$k" ~/.ssh/authorized_keys > "$S/ak" || true
        echo "$t $k $c" >> "$S/ak"; cat "$S/ak" > ~/.ssh/authorized_keys
      done < "$S/peer_keys"
      chmod 700 ~/.ssh; chmod 600 ~/.ssh/authorized_keys ~/.ssh/config
      rm -rf "$S"'; then
    log "$p: install failed"; rc=1
  fi
done
log "done. From any phone: a9 | a32 | s21 (new Termux sessions load the new bashrc)"
exit $rc
