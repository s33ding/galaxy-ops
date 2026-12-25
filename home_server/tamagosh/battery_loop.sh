#!/data/data/com.termux/files/usr/bin/bash
# Run inside Termux. Writes the real battery level to battery.json next to the Tamagosh page every 30 s,
# for browsers without the battery API. The file only holds percentage and charging status.
OUT="$PREFIX/share/nginx/html/tamagosh/battery.json"
mkdir -p "$(dirname "$OUT")"
while true; do
  termux-battery-status > "$OUT.tmp" 2>/dev/null && [ -s "$OUT.tmp" ] && mv "$OUT.tmp" "$OUT"
  sleep 30
done
