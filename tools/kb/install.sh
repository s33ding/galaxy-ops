#!/usr/bin/env bash
# Install (or remove) the librarian API and its tunnel to the phone as systemd --user services on the PC.
#   ./install.sh               install, enable, start
#   ./install.sh --uninstall   stop, disable, remove
# KB_DIR=... picks the CrewAI project (default ~/levav-it/crewai/knowledge_base).
# Needs the knowledge_base Postgres on (pg1) and Ollama running. Logs: journalctl --user -u kb-api -u kb-tunnel -f
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
units="$HOME/.config/systemd/user"
KB_DIR="${KB_DIR:-$HOME/levav-it/crewai/knowledge_base}"

if [ "${1:-}" = --uninstall ]; then
  systemctl --user disable --now kb-tunnel.service kb-api.service 2>/dev/null || true
  rm -f "$units/kb-api.service" "$units/kb-tunnel.service"
  systemctl --user daemon-reload
  echo "kb-api and kb-tunnel removed"
  exit 0
fi

[ -x "$KB_DIR/.venv/bin/python" ] && [ -f "$KB_DIR/kb_api.py" ] || { echo "no kb_api.py / .venv in $KB_DIR"; exit 1; }
mkdir -p "$units"
sed "s|KB_DIR|$KB_DIR|g" "$here/kb-api.service" > "$units/kb-api.service"
cp "$here/kb-tunnel.service" "$units/kb-tunnel.service"
systemctl --user daemon-reload
systemctl --user enable --now kb-api.service kb-tunnel.service
systemctl --user --no-pager status kb-api.service kb-tunnel.service | grep -E "●|Active:"
