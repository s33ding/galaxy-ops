#!/data/data/com.termux/files/usr/bin/bash
# Run inside Termux. Installs Drive: Python backend (127.0.0.1:5000) + static site via nginx (port 8090).
# Re-running is safe: it updates the code and keeps the existing password.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
APP="$HOME/.local/share/drive"
CONF="$HOME/.config/drive/config.json"
NGINX_DIR="$PREFIX/etc/nginx"

pkg install -y python nginx curl python-pillow ffmpeg poppler nmap >/dev/null   # pillow + ffmpeg: thumbnails, poppler: PDF covers, nmap: network scanner
python -c "import segno" 2>/dev/null || pip install --no-cache-dir segno   # QR codes for share links
command -v yt-dlp >/dev/null || pip install --no-cache-dir yt-dlp            # Vídeos: YouTube to MP4 / MP3 / transcript

echo "== Copying app to $APP"
mkdir -p "$APP"
cp "$here/server.py" "$here/set_password.py" "$here/pg_auth.py" "$here/sqlite_auth.py" "$here/sysinfo.py" "$here/thumbs.py" "$here/dbview.py" "$here/shares.py" "$here/notify.py" "$here/backoff.py" "$here/folders.py" "$here/netscan.py" "$here/books.py" "$here/settings.py" "$here/bedrock.py" "$here/access.py" "$here/pattern_auth.py" "$here/locker.py" "$here/ytdl.py" "$APP/"
rm -rf "$APP/static.new" && cp -r "$here/static" "$APP/static.new"

THREE_VERSION="${THREE_VERSION:-0.187.0}"
mkdir -p "$APP/static.new/vendor"
if [ "$(cat "$APP/static/vendor/.version" 2>/dev/null)" = "$THREE_VERSION" ]; then
  echo "== three.js $THREE_VERSION already installed"
  cp "$APP"/static/vendor/three.module.js "$APP"/static/vendor/three.core.js "$APP"/static/vendor/LICENSE "$APP/static/vendor/.version" "$APP/static.new/vendor/"
else
  echo "== Downloading three.js $THREE_VERSION for the login background (checksum from the npm registry)"
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  meta="$(curl -fsSL "https://registry.npmjs.org/three/$THREE_VERSION")"
  tarball="$(python -c 'import json,sys;print(json.loads(sys.argv[1])["dist"]["tarball"])' "$meta")"
  integrity="$(python -c 'import json,sys;print(json.loads(sys.argv[1])["dist"]["integrity"])' "$meta")"
  curl -fsSL -o "$tmp/three.tgz" "$tarball"
  actual="sha512-$(python -c 'import hashlib,base64,sys;print(base64.b64encode(hashlib.sha512(open(sys.argv[1],"rb").read()).digest()).decode())' "$tmp/three.tgz")"
  [ "$actual" = "$integrity" ] || { echo "three.js checksum mismatch" >&2; exit 1; }
  tar -xzf "$tmp/three.tgz" -C "$tmp" package/build/three.module.js package/build/three.core.js package/LICENSE
  cp "$tmp"/package/build/three.module.js "$tmp"/package/build/three.core.js "$tmp/package/LICENSE" "$APP/static.new/vendor/"
  echo "$THREE_VERSION" > "$APP/static.new/vendor/.version"
fi
# Cache busting: ?v= in index.html becomes a hash of each file, so nginx can let browsers cache them for a year
for f in $(cd "$APP/static.new" && ls *.js *.css); do
  v="$(python -c 'import hashlib,sys;print(hashlib.sha1(open(sys.argv[1],"rb").read()).hexdigest()[:10])' "$APP/static.new/$f")"
  sed -i "s|$f?v=[A-Za-z0-9]*|$f?v=$v|" "$APP/static.new/index.html"
done
rm -rf "$APP/static" && mv "$APP/static.new" "$APP/static"

if [ ! -f "$CONF" ]; then
  echo "== Creating password (shown once, save it)"
  python "$APP/set_password.py"
fi

echo "== Helper commands: drive-start, drive-stop, drive-restart, drive-passwd"
cat > "$PREFIX/bin/drive-start" <<EOF
#!$PREFIX/bin/bash
pid="\$(cat "$APP/server.pid" 2>/dev/null || true)"
if [ -n "\$pid" ] && kill -0 "\$pid" 2>/dev/null; then echo "drive already running (pid \$pid)"; exit 0; fi
cd "$APP"   # start from the app folder: htop shows the short name "python server.py"
nohup python server.py >> "$APP/server.log" 2>&1 < /dev/null &
echo \$! > "$APP/server.pid"
echo "drive started (pid \$!)"
EOF
cat > "$PREFIX/bin/drive-stop" <<EOF
#!$PREFIX/bin/bash
pid="\$(cat "$APP/server.pid" 2>/dev/null || true)"
[ -n "\$pid" ] && kill "\$pid" 2>/dev/null && echo "drive stopped" || echo "drive not running"
rm -f "$APP/server.pid"
EOF
printf '#!%s/bin/bash\ndrive-stop; sleep 1; drive-start\n' "$PREFIX" > "$PREFIX/bin/drive-restart"
printf '#!%s/bin/bash\npython "%s/set_password.py" "$@" && drive-restart\n' "$PREFIX" "$APP" > "$PREFIX/bin/drive-passwd"
chmod +x "$PREFIX"/bin/drive-{start,stop,restart,passwd}

echo "== nginx site on port 8090 (+ 8443 HTTPS, see ~/.config/drive/tls)"
if [ ! -f "$HOME/.config/drive/tls/drive.pem" ]; then
  echo "   NOTE: no TLS cert in ~/.config/drive/tls/drive.pem: nginx will refuse the config (port 8443)."
  echo "   Make it from the PC first: tools/drive_tls.sh"
fi
mkdir -p "$NGINX_DIR/conf.d"
# Allow list (Configurações > Acesso): nginx includes this file in both servers. Keep the current one if it exists.
[ -f "$NGINX_DIR/allowlist.conf" ] || printf '# access list OFF\nallow all;\n' > "$NGINX_DIR/allowlist.conf"
mkdir -p "$PREFIX/etc/ssh/sshd_config.d"
grep -q 'include allowlist.conf;' "$NGINX_DIR/nginx.conf" || sed -i '0,/server_name  localhost;/s//server_name  localhost;\n        include allowlist.conf;/' "$NGINX_DIR/nginx.conf"
sed "s|@STATIC@|$APP/static|" "$here/nginx-drive.conf" > "$NGINX_DIR/conf.d/drive.conf"
grep -q 'include conf.d/\*.conf;' "$NGINX_DIR/nginx.conf" || sed -i 's|^http {|http {\n    include conf.d/*.conf;|' "$NGINX_DIR/nginx.conf"
nginx -t
if pgrep -f "nginx: master" >/dev/null; then nginx -s reload; else nginx; fi

drive-restart
ip=$( (ip -4 addr show wlan0 2>/dev/null || ifconfig wlan0 2>/dev/null) | awk '/inet /{print $2}' | cut -d/ -f1 | head -1)
echo "Drive ready: http://${ip:-<phone-ip>}:8090"
