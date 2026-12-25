#!/usr/bin/env bash
# Install AndroidMic (phone as PC microphone) on a Linux x86_64 PC: AppImage + menu entry.
# Usage: install_pc.sh [version]   (default below)
set -euo pipefail
VER="${1:-2.2.12}"
DIR="$HOME/Applications"
APP="$DIR/android-mic_${VER}_x86_64.AppImage"
mkdir -p "$DIR" "$HOME/.local/share/applications"
if [ ! -x "$APP" ]; then
  curl -fL -o "$APP" "https://github.com/teamclouday/AndroidMic/releases/download/${VER}/android-mic_${VER}_x86_64.AppImage"
  chmod +x "$APP"
fi
cat > "$HOME/.local/share/applications/androidmic.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=AndroidMic
Comment=Use your Android phone as a microphone
Exec=$APP
Terminal=false
Categories=AudioVideo;Audio;
DESKTOP
update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true
echo "Installed: $APP"
