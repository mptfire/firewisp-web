#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SSH_KEY="${FIREWISP_SSH_KEY:-/home/mynameissteve/.ssh/oracle_key}"
REMOTE_TARGET="${FIREWISP_REMOTE:-billy@178.254.39.208:/srv/firewisp.rtard.de/}"
SITE_URL="${FIREWISP_URL:-https://firewisp.de}"

if [[ "${1:-}" == "--build" ]]; then
  (cd "$REPO_ROOT" && npm run build)
fi

if [[ ! -f "$REPO_ROOT/dist/index.html" ]]; then
  echo "Error: $REPO_ROOT/dist/index.html not found. Run 'npm run build' or pass --build." >&2
  exit 1
fi

rsync -av --delete --exclude='.well-known/' \
  -e "ssh -i $SSH_KEY -o BatchMode=yes" \
  "$REPO_ROOT/dist/" "$REMOTE_TARGET"

echo "=== Live headers ==="
curl -fsSI "$SITE_URL/"

echo "=== NIP-05 check ==="
curl -fsSI "$SITE_URL/.well-known/nostr.json"

LOCAL_SHA="$(sha256sum "$REPO_ROOT/dist/index.html" | awk '{print $1}')"
LIVE_SHA="$(curl -fsSL "$SITE_URL/" | sha256sum | awk '{print $1}')"

echo "local dist/index.html: $LOCAL_SHA"
echo "live  $SITE_URL/: $LIVE_SHA"

if [[ "$LOCAL_SHA" != "$LIVE_SHA" ]]; then
  echo "Error: live index.html sha256 does not match dist/index.html" >&2
  exit 1
fi

echo "Deploy verified OK."
