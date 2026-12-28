#!/usr/bin/env bash
# One-command public milestone checkpoint sync for Fire Wisp Web:
#   1) Verifies/pushes private Umbrel Gitea (gitea/main) first
#   2) Runs the live Nostr protocol hygiene probe
#   3) Mirrors main to GitHub (github/main)
#   4) Syncs sovereign Nostr/GRASP via ngit + Umbrel release-bunker (origin/main)
#   5) Verifies all three remotes match local HEAD
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WISP_REPO="${WISP_REPO:-$HOME/dev/wisp}"
HYGIENE_PROBE="$HOME/.agents/skills/nostr-protocol-hygiene/scripts/probe-nostr-health.mjs"
NGIT_SCRIPT="$WISP_REPO/dist/publish-ngit.sh"

cd "$REPO_ROOT"

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$BRANCH" != "main" ]]; then
  echo "Error: sync-public.sh must be run from 'main' (currently on '$BRANCH')." >&2
  exit 1
fi

HEAD_SHA="$(git rev-parse HEAD)"
echo "=== Syncing firewisp-web main ($HEAD_SHA) ==="

echo "--- 1/4 Private backup: Umbrel Gitea ---"
git push gitea main
GITEA_SHA="$(git ls-remote gitea refs/heads/main | awk '{print $1}')"
if [[ "$GITEA_SHA" != "$HEAD_SHA" ]]; then
  echo "Error: gitea/main ($GITEA_SHA) does not match HEAD ($HEAD_SHA)" >&2
  exit 1
fi

echo "--- 2/4 Live Nostr protocol hygiene probe ---"
if [[ -f "$HYGIENE_PROBE" ]]; then
  node "$HYGIENE_PROBE" --web "$REPO_ROOT" --android "$WISP_REPO"
else
  echo "Warning: hygiene probe not found at $HYGIENE_PROBE (skipping)" >&2
fi

echo "--- 3/4 Public mirror: GitHub ---"
git push github main
GITHUB_SHA="$(git ls-remote github refs/heads/main | awk '{print $1}')"
if [[ "$GITHUB_SHA" != "$HEAD_SHA" ]]; then
  echo "Error: github/main ($GITHUB_SHA) does not match HEAD ($HEAD_SHA)" >&2
  exit 1
fi

echo "--- 4/4 Sovereign publish: ngit / GRASP (Umbrel bunker) ---"
if [[ ! -x "$NGIT_SCRIPT" ]]; then
  echo "Error: ngit publisher script not found at $NGIT_SCRIPT" >&2
  exit 1
fi
"$NGIT_SCRIPT" --keepass web
NGIT_SHA="$(git ls-remote origin refs/heads/main | awk '{print $1}')"
if [[ "$NGIT_SHA" != "$HEAD_SHA" ]]; then
  echo "Error: origin/main ($NGIT_SHA) does not match HEAD ($HEAD_SHA)" >&2
  exit 1
fi

echo "=== All remotes verified at $HEAD_SHA ==="
echo "  gitea  : $GITEA_SHA"
echo "  github : $GITHUB_SHA"
echo "  origin : $NGIT_SHA"
