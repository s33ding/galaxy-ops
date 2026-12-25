#!/data/data/com.termux/files/usr/bin/bash
# For phones without nginx (A32): serve the Tamagosh page on 127.0.0.1:8080 (this phone only) with Python,
# keep battery.json updated, and open it in the browser. Run again to restart. Stop: serve_local.sh --stop
D="$PREFIX/share/nginx/html/tamagosh"; RUN="$PREFIX/var/run"; mkdir -p "$RUN"
for f in http battery; do [ -f "$RUN/tamagosh-$f.pid" ] && kill "$(cat "$RUN/tamagosh-$f.pid")" 2>/dev/null; rm -f "$RUN/tamagosh-$f.pid"; done
[ "${1:-}" = "--stop" ] && { echo "Tamagosh web stopped"; exit 0; }
cd "$D"
nohup bash battery_loop.sh >/dev/null 2>&1 &
echo $! > "$RUN/tamagosh-battery.pid"
cd "$PREFIX/share/nginx/html"
nohup python -m http.server 8080 --bind 127.0.0.1 >/dev/null 2>&1 &
echo $! > "$RUN/tamagosh-http.pid"
sleep 1
termux-open-url "http://127.0.0.1:8080/tamagosh/" 2>/dev/null || true
echo "Tamagosh web on http://127.0.0.1:8080/tamagosh/"
