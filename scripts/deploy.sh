#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$REPO_ROOT/.deploy.env" ]]; then
  # shellcheck disable=SC1091
  source "$REPO_ROOT/.deploy.env"
fi
SSH_KEY="${FIREWISP_SSH_KEY:?Set FIREWISP_SSH_KEY (in env or gitignored .deploy.env)}"
REMOTE_TARGET="${FIREWISP_REMOTE:?Set FIREWISP_REMOTE (in env or gitignored .deploy.env)}"
SITE_URL="${FIREWISP_URL:-https://firewisp.de}"

ALLOW_DIRTY=0
SKIP_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --allow-dirty) ALLOW_DIRTY=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
    --build) ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

if [[ "$ALLOW_DIRTY" -eq 0 ]]; then
  if [[ -n "$(git -C "$REPO_ROOT" status --porcelain)" ]]; then
    echo "Error: working tree has uncommitted changes. Commit first (or pass --allow-dirty)." >&2
    exit 1
  fi
fi

# Static Nostr protocol hygiene gate (~50 ms, zero network): blocks deploy if notification kinds
# drift out of buildNotificationsInboxQuery or metadata-only relays leak into inbox queries.
HYGIENE_PROBE="$HOME/.agents/skills/nostr-protocol-hygiene/scripts/probe-nostr-health.mjs"
if [[ -f "$HYGIENE_PROBE" ]]; then
  node "$HYGIENE_PROBE" --web "$REPO_ROOT" --skip-live --strict
fi

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  (cd "$REPO_ROOT" && npm run build)
fi

if [[ ! -f "$REPO_ROOT/dist/index.html" ]]; then
  echo "Error: $REPO_ROOT/dist/index.html not found. Run 'npm run build' or omit --skip-build." >&2
  exit 1
fi

# Lazy-chunk invariant (docs/deployment-guide.md §2): WASM must NOT be in the entry chunk.
ENTRY_JS="$(ls "$REPO_ROOT"/dist/assets/index-*.js 2>/dev/null | head -n 1 || true)"
if [[ -z "$ENTRY_JS" ]]; then
  echo "Error: entry chunk dist/assets/index-*.js not found" >&2
  exit 1
fi
if grep -q "bergamot-translator" "$ENTRY_JS"; then
  echo "Error: bergamot WASM is in the entry chunk (lazy-chunk invariant broken)" >&2
  exit 1
fi

HEAD_COMMIT="$(git -C "$REPO_ROOT" rev-parse HEAD)"
printf '%s\n' "$HEAD_COMMIT" > "$REPO_ROOT/dist/build-commit.txt"

SSH_OPTS=(-i "$SSH_KEY" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes)
# rsync's -e takes a single shell-words string; %q keeps key paths with spaces safe.
printf -v RSYNC_SSH '%q ' ssh "${SSH_OPTS[@]}"
RSYNC_SSH="${RSYNC_SSH% }"

REMOTE_HOST="${REMOTE_TARGET%%:*}"
REMOTE_PATH="${REMOTE_TARGET#*:}"
REMOTE_PATH="${REMOTE_PATH%/}"
printf -v REMOTE_ASSETS_Q '%q' "$REMOTE_PATH/assets"

# --- Zero-disruption sync (docs/deployment-guide.md §4) --------------------
# 1) Upload NEW hashed assets FIRST, with no --delete, so chunks referenced by
#    already-open tabs stay reachable until their tab reloads.
rsync -a --delay-updates -e "$RSYNC_SSH" \
  "$REPO_ROOT/dist/assets/" "$REMOTE_HOST:$REMOTE_PATH/assets/"

# 2) Swap index.html + top-level static files atomically, preserving sibling
#    apps (advent/, sites/, games-test/, napplets/super-dogtoshi-kart/, napplets/play/publish/),
#    .well-known/ and the assets/ tree handled above.
rsync -av --delete-delay --delay-updates \
  --exclude='assets/' --exclude='.well-known/' --exclude='advent/' --exclude='sites/' --exclude='games-test/' --exclude='models/' \
  --exclude='napplets/super-dogtoshi-kart/' --exclude='napplets/media/super-dogtoshi-kart.png' --exclude='napplets/play/publish/' \
  -e "$RSYNC_SSH" \
  "$REPO_ROOT/dist/" "$REMOTE_HOST:$REMOTE_PATH/"

# 3) Prune stale hashed assets once they are older than 48h (grace window for
#    open tabs; the vite:preloadError listener covers anything older).
ssh "${SSH_OPTS[@]}" "$REMOTE_HOST" "find -P $REMOTE_ASSETS_Q -maxdepth 1 -type f -mtime +2 -delete"

echo "=== Live headers ==="
LIVE_HEADERS="$(curl -fsSI "$SITE_URL/")"
printf '%s\n' "$LIVE_HEADERS"

for hdr in "content-security-policy:" "strict-transport-security:" "x-content-type-options:"; do
  if ! grep -qi "^$hdr" <<< "$LIVE_HEADERS"; then
    echo "Error: missing required live security header '$hdr'" >&2
    exit 1
  fi
done
if ! grep -qiE "^x-frame-options:|frame-ancestors" <<< "$LIVE_HEADERS"; then
  echo "Error: missing required framing protection header (X-Frame-Options or CSP frame-ancestors)" >&2
  exit 1
fi

echo "=== Post-deploy live smoke checks ==="
# WASM served with the right MIME (never SPA HTML)
WASM_HDRS="$(curl -fsSI "$SITE_URL/wasm/bergamot/bergamot-translator.wasm")"
grep -qi '^content-type: application/wasm' <<< "$WASM_HDRS" || { echo "Error: /wasm/* wrong Content-Type" >&2; exit 1; }

# Models manifest + gz without Content-Encoding
curl -fsSI "$SITE_URL/models/manifest.json" >/dev/null
GZ_HDRS="$(curl -fsSI "$SITE_URL/models/esen/vocab.esen.spm.gz")"
grep -qi '^content-type: application/gzip' <<< "$GZ_HDRS" || { echo "Error: model .gz must be application/gzip" >&2; exit 1; }
if grep -qi '^content-encoding:' <<< "$GZ_HDRS"; then
  echo "Error: model .gz must NOT carry Content-Encoding" >&2
  exit 1
fi

# Preserved sibling endpoints
curl -fsSI "$SITE_URL/advent/" >/dev/null
curl -fsSI "$SITE_URL/emotes/gg.png" >/dev/null

# GrinderZap price: same-origin JSON (Caddy reverse-proxies mempool.space on demand)
BTC_PRICE_JSON="$(curl -fsS -m 6 "$SITE_URL/api/btc-price" 2>/dev/null || true)"
grep -qiE '"(usd|USD)":[0-9]' <<< "$BTC_PRICE_JSON" || { echo "Error: /api/btc-price missing or invalid" >&2; exit 1; }

# Audit run-2 batch F (lb9.deploy-smoke-missing-edge-header-assertions): assert the edge hardening
# contract on /api/btc-price — headers plus the 405 method guard, not just the JSON body.
BTC_PRICE_HDRS="$(curl -sS -D - -o /dev/null -m 6 "$SITE_URL/api/btc-price" 2>/dev/null || true)"
grep -qi '^content-type: application/json' <<< "$BTC_PRICE_HDRS" || { echo "Error: /api/btc-price Content-Type must be application/json" >&2; exit 1; }
grep -qi '^cache-control: no-store' <<< "$BTC_PRICE_HDRS" || { echo "Error: /api/btc-price must be Cache-Control: no-store" >&2; exit 1; }
if grep -qi '^access-control-allow-' <<< "$BTC_PRICE_HDRS"; then
  echo "Error: /api/btc-price must not send Access-Control-Allow-* headers" >&2
  exit 1
fi
if grep -qi '^x-powered-by:' <<< "$BTC_PRICE_HDRS"; then
  echo "Error: /api/btc-price must not expose X-Powered-By" >&2
  exit 1
fi
BTC_PRICE_POST="$(curl -sS -o /dev/null -w '%{http_code}' -m 6 -X POST "$SITE_URL/api/btc-price" 2>/dev/null || true)"
if [ "$BTC_PRICE_POST" != "405" ]; then
  echo "Error: POST /api/btc-price must return 405 (got $BTC_PRICE_POST)" >&2
  exit 1
fi

echo "=== NIP-05 check ==="
curl -fsSI "$SITE_URL/.well-known/nostr.json"

LOCAL_SHA="$(sha256sum "$REPO_ROOT/dist/index.html" | awk '{print $1}')"
LIVE_SHA="$(curl -fsSL "$SITE_URL/" | sha256sum | awk '{print $1}')"
LIVE_COMMIT="$(curl -fsSL "$SITE_URL/build-commit.txt" | tr -d '[:space:]')"

echo "local dist/index.html: $LOCAL_SHA"
echo "live  $SITE_URL/: $LIVE_SHA"
echo "head  commit: $HEAD_COMMIT"
echo "live  commit: $LIVE_COMMIT"

if [[ "$LOCAL_SHA" != "$LIVE_SHA" ]]; then
  echo "Error: live index.html sha256 does not match dist/index.html" >&2
  exit 1
fi

if [[ "$LIVE_COMMIT" != "$HEAD_COMMIT" ]]; then
  echo "Error: live build-commit.txt ($LIVE_COMMIT) does not match HEAD ($HEAD_COMMIT)" >&2
  exit 1
fi

echo "Deploy verified OK."
