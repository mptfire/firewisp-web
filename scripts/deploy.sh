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

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  (cd "$REPO_ROOT" && npm run build)
fi

if [[ ! -f "$REPO_ROOT/dist/index.html" ]]; then
  echo "Error: $REPO_ROOT/dist/index.html not found. Run 'npm run build' or omit --skip-build." >&2
  exit 1
fi

HEAD_COMMIT="$(git -C "$REPO_ROOT" rev-parse HEAD)"
printf '%s\n' "$HEAD_COMMIT" > "$REPO_ROOT/dist/build-commit.txt"

# --exclude='advent/': the Advent calendar is a SEPARATE live app served from
# the /advent/ subpath (Caddy handle_path /advent/*). It is not part of
# this build, so --delete would otherwise destroy it.
# --exclude='sites/': the product subdomain sites (scrapper / swc / scrapperhub /
# getfirewisp.webapp / getfirewisp.mobileapp .firewisp.de) live under sites/ and
# are deployed separately — same reason as advent/.
# --delay-updates: stage transfers then move into place at the end, so index.html
# and its hashed chunks land together (no window pointing at missing assets).
printf -v SSH_KEY_Q '%q' "$SSH_KEY"
rsync -av --delete-delay --delay-updates --exclude='.well-known/' --exclude='advent/' --exclude='sites/' \
  -e "ssh -i $SSH_KEY_Q -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes" \
  "$REPO_ROOT/dist/" "$REMOTE_TARGET"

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
