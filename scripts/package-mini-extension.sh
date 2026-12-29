#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NAPP_DIR="$ROOT_DIR/napps/firewisp-mini"
EXT_SRC="$ROOT_DIR/extension/firewisp-mini"
OUT_DIR="$ROOT_DIR/dist-ext"

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR/chromium" "$OUT_DIR/firefox"

for target in chromium firefox; do
  cp "$NAPP_DIR/index.html" "$OUT_DIR/$target/"
  cp "$NAPP_DIR/icon.png" "$OUT_DIR/$target/"
  cp -R "$NAPP_DIR/assets" "$OUT_DIR/$target/assets"
done

cp "$EXT_SRC/manifest.json" "$OUT_DIR/chromium/manifest.json"
cp "$EXT_SRC/background.js" "$OUT_DIR/chromium/background.js"
cp "$EXT_SRC/manifest.firefox.json" "$OUT_DIR/firefox/manifest.json"

if command -v zip >/dev/null 2>&1; then
  (cd "$OUT_DIR/chromium" && zip -qr "$OUT_DIR/firewisp-mini-0.1.0-chromium.zip" .)
  (cd "$OUT_DIR/firefox" && zip -qr "$OUT_DIR/firewisp-mini-0.1.0-firefox.xpi" .)
fi

ls -lh "$OUT_DIR"
