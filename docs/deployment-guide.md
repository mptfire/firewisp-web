# Runbook: Zero-Disruption Live Releases — `firewisp-web` (`firewisp.de`)

**Audience:** Autonomous coding / deployment agents
**Goal:** Ship live updates to `firewisp.de` without kicking active users off, breaking open tabs, or regressing `/advent`, `/models/*`, `/wasm/*`, or `/emotes/*`.

---

## 1. Core Invariant

Active users stay connected (React state, Nostr WebSockets, `localStorage`, and IndexedDB models survive deploys) **as long as old hashed chunks in `/assets/*` remain reachable** until their tab reloads. Deleting old hashed chunks immediately causes lazy-loaded routes, locale JSONs, and the Bergamot worker to 404 or receive `index.html` from the SPA fallback and crash.

---

## 2. Pre-Flight Gates (Run Before Any Push or Deploy)

Run heavy build/test jobs under the host memory cap to prevent `earlyoom` kills:

```bash
# 1. Clean working tree on main
git status --short   # must be empty

# 2. Typecheck
npm run typecheck    # exit 0

# 3. Full Vitest suite (memory-capped)
systemd-run --user --scope -p MemoryHigh=3G -p MemoryMax=4G -p MemorySwapMax=1G nice -n 10 -- \
  env CI=1 NO_COLOR=1 npm test   # exit 0, 0 failures

# 4. Production build (memory-capped)
systemd-run --user --scope -p MemoryHigh=3G -p MemoryMax=4G -p MemorySwapMax=1G nice -n 10 -- \
  npm run build      # exit 0

# 5. Lazy-chunk invariant: WASM must NOT be in the entry chunk
grep -rn "bergamot-translator" dist/assets/index-*.js && exit 1 || echo "OK: WASM lazy"
```

`scripts/deploy.sh` enforces step 4 (unless `--skip-build`) and step 5 itself and aborts on failure.

---

## 3. Mandatory Release Order (Gitea-First)

Execute strictly in this order. Do **not** skip or reorder steps:

1. **Commit locally** on `main` (clean tree).
2. **Push Umbrel Gitea first:**
   ```bash
   git push gitea main
   git ls-remote gitea refs/heads/main   # verify remote SHA === local HEAD
   ```
3. **Deploy to `firewisp.de`** (using the zero-disruption sync rules in §4):
   ```bash
   ./scripts/deploy.sh
   ```
4. **Run live smoke checks** (§6) — `deploy.sh` runs them automatically and fails on any regression.
5. **Public remote sync (ONLY when explicitly approved by owner):**
   ```bash
   git push github main
   git push ngit main      # remote name here is `origin` (nostr://…relay.ngit.dev/firewisp-web)
   ```

> Standing owner rule (2026-12-17): do **not** push to GitHub or ngit during a session. Push Gitea only; public remotes are synced after the session once the owner confirms.

---

## 4. Zero-Disruption Sync Rules (`scripts/deploy.sh` / `rsync`)

`scripts/deploy.sh` implements exactly these three phases:

1. **Upload new hashed assets first (NO `--delete` on `/assets/`):**
   ```bash
   rsync -a --delay-updates dist/assets/ "$REMOTE_HOST:$REMOTE_PATH/assets/"
   ```
2. **Swap `index.html` and top-level static files atomically** while preserving sibling apps and mirrors (`/advent`, `/sites`, `/models`, `/.well-known`, `/assets`):
   ```bash
   rsync -av --delete-delay --delay-updates \
     --exclude='assets/' --exclude='.well-known/' --exclude='advent/' --exclude='sites/' --exclude='models/' \
     dist/ "$REMOTE_HOST:$REMOTE_PATH/"
   ```
3. **Prune stale hashed assets on a 48-hour grace window** (gives open tabs 2 full days before old chunks are removed):
   ```bash
   ssh "$REMOTE_HOST" "find '$REMOTE_PATH/assets' -type f -mtime +2 -delete"
   ```

Deploy target comes from `.deploy.env` (gitignored): `FIREWISP_SSH_KEY=~/.ssh/oracle_key`, `FIREWISP_REMOTE=billy@178.254.39.208:/srv/firewisp.rtard.de/` (`REMOTE_PATH=/srv/firewisp.rtard.de`).

---

## 5. Client & Edge Safeguards

### Client (`src/main.tsx` — one-time setup; in place)
`vite:preloadError` listener reloads a tab once per 60 s window if a lazy chunk 404s after the 48h prune window (a long-lived tab spanning multiple deploys can still recover):

```ts
const CHUNK_RELOAD_KEY = 'fw_chunk_reload'
const CHUNK_RELOAD_WINDOW_MS = 60_000
window.addEventListener('vite:preloadError', () => {
  try {
    const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0')
    if (!Number.isFinite(lastReload) || Date.now() - lastReload > CHUNK_RELOAD_WINDOW_MS) {
      sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
      window.location.reload()
    }
  } catch {
    /* storage blocked — nothing else we can do */
  }
})
```

### Edge / Caddy (Verify Only — Never Edit Caddy Without Explicit Owner Approval)
* `index.html`: `Cache-Control: no-cache` ✅ verified live
* `/assets/*`: `Cache-Control: public, max-age=31536000, immutable` ✅ verified live; **real `404` on missing files (never SPA-fallback `/assets/*`)** ⚠️ **OPEN GAP — see §8**
* `/fonts/*`: immutable ✅
* `/models/*`: `Content-Type: application/gzip` on `.gz`, **no `Content-Encoding` header**, `log_skip` ✅ verified live
* `/wasm/*`: `Content-Type: application/wasm` ✅ verified live (no-cache)
* CSP on `/`: `script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'` ✅ verified live; `Cross-Origin-Opener-Policy: same-origin` ✅

---

## 6. Post-Deploy Live Smoke Checks

`scripts/deploy.sh` runs these (fails the deploy on any regression):

```bash
# 1. HTML + CSP + COOP headers
curl -sI https://firewisp.de/ | grep -iE 'http/|cache-control|content-security-policy|cross-origin-opener-policy'

# 2. WASM served with correct MIME (not SPA HTML)
curl -sI https://firewisp.de/wasm/bergamot/bergamot-translator.wasm | grep -iE 'http/|content-type|content-length'

# 3. Models manifest + .gz headers (no Content-Encoding)
curl -sI https://firewisp.de/models/manifest.json | grep -iE 'http/|content-type'
curl -sI https://firewisp.de/models/esen/vocab.esen.spm.gz | grep -iE 'http/|content-type|content-encoding'

# 4. Preserved sibling endpoints
curl -sI https://firewisp.de/advent/ | head -n 5
curl -sI https://firewisp.de/emotes/gg.png | grep -iE 'http/|content-type'

# 5. GrinderZap price (on-demand Caddy proxy to mempool.space, no cron/cache)
curl -s https://firewisp.de/api/btc-price   # → {"time":…,"USD":45460,…} (on-demand Caddy proxy to mempool.space)
```

Plus the existing deploy assertions: NIP-05 `/.well-known/nostr.json` 200, live `index.html` sha256 == `dist/index.html`, live `build-commit.txt` == `git rev-parse HEAD`.

---

## 7. Mandatory `STATUS: BLOCKED` Triggers

STOP immediately and return `STATUS: BLOCKED` with raw diagnostics if any of the following occur:
* Any pre-flight gate (`typecheck`, `npm test`, `npm run build`, lazy-chunk check) exits non-zero.
* `gitea` push fails or does not match local `HEAD` before deploy.
* `deploy.sh` would run `--delete` against `/assets/`, `/advent/`, or `/models/`.
* Any live smoke check returns SPA HTML (`text/html`) for `/assets/*`, `/wasm/*`, `/models/*`, or `/emotes/*`, or a `.gz` model returns a `Content-Encoding` header.
* A release requires editing ecoblu Caddy / CSP config without explicit owner sign-off.
* Pushing to `github` or `ngit` without explicit owner authorization.

---

## 8. Known Edge Gap (owner sign-off needed — Caddy not edited)

Verified 2026-12-17: `https://firewisp.de/assets/definitely-missing-xyz.js` returns **`HTTP 200 text/html`** (the `firewisp.de` catch-all block in `/opt/matrix/caddy/config/Caddyfile` uses `try_files {path} /index.html` for everything except the explicitly handled prefixes).

Proposed Caddy change (must be applied with owner approval; backup `Caddyfile.bak.*`, `caddy validate`, reload):

```caddyfile
# before the catch-all `handle {` in the firewisp.de block:
handle /assets/* {
    root * /srv/firewisp.rtard.de
    header Cache-Control "public, max-age=31536000, immutable"
    file_server
}
handle /wasm/* {
    root * /srv/firewisp.rtard.de
    file_server
}
```

`file_server` without `try_files` returns a real 404 for a missing hashed chunk instead of `index.html`. Until this lands, the 48h prune + `vite:preloadError` listener keep tabs working, and missing `/assets/*` 200s are not caught by `deploy.sh` (smoke checks probe existing files only).
