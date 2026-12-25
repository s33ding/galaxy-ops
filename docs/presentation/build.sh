#!/usr/bin/env bash
# Build the presentation PDF: renders diagrams/*.mmd to img/*.svg (mermaid-cli via npx), then prints slides.html.
# Needs chromium-browser and node/npx. Output: galaxy-ops.pdf (1920x1080 pages).
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
CHROME="${CHROME:-$(command -v chromium-browser || command -v chromium || command -v google-chrome)}"
mkdir -p img
pp="$(mktemp)"; trap 'rm -f "$pp"' EXIT
printf '{"executablePath":"%s","args":["--no-sandbox"]}' "$CHROME" > "$pp"
for f in diagrams/*.mmd; do
  PUPPETEER_SKIP_DOWNLOAD=1 npx -y @mermaid-js/mermaid-cli -p "$pp" -c diagrams/cfg.json -b transparent \
    -i "$f" -o "img/$(basename "${f%.mmd}").svg" >/dev/null
done
"$CHROME" --headless=new --no-sandbox --disable-gpu --no-pdf-header-footer --virtual-time-budget=5000 \
  --print-to-pdf=galaxy-ops.pdf "file://$PWD/slides.html" 2>/dev/null
echo "wrote $PWD/galaxy-ops.pdf"
