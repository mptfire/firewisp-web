# Edge reference — Caddy `/api/btc-price` handler (firewisp.de)

**Why this file exists.** Audit run-2 `lightning.lb9.caddy-config-unversioned-stale-notes`: the live
`/api/btc-price` handler exists only in the Caddyfile on ecoblu
(`/opt/matrix/caddy/config/Caddyfile`), not in this repo, and the frozen audit notes drifted after
the handler changed from a single upstream to a multi-upstream proxy. This document is the
**read-only reference** of the intended handler; `scripts/deploy.sh` now asserts the observable
contract after every deploy (JSON body, `content-type: application/json`, `cache-control: no-store`,
no `Access-Control-Allow-*`, no `X-Powered-By`, `POST` → 405). Caddy itself is still edited only on
ecoblu with explicit owner approval and `caddy validate` + reload.

## Expected handler (in the `firewisp.de` site block, next to `handle /api/block-tip`)

- `GET`/`HEAD` only — any other method → `405`.
- `log_skip`.
- Headers: `Strict-Transport-Security`, `X-Content-Type-Options nosniff`, `Referrer-Policy no-referrer`,
  `Content-Type application/json; charset=utf-8`, `Cache-Control no-store`, `X-Robots-Tag noindex`,
  `-Server`.
- `rewrite * /api/v1/prices`.
- `reverse_proxy https://mempool.space https://mempool.ninja https://mempool.emzy.de` with
  `lb_policy first`, `fail_duration 30s`, `max_fails 1`, `unhealthy_status 429 5xx`,
  `lb_retries 2`, `lb_try_duration 5s`, `lb_try_interval 250ms` (no `header_up Host` — Caddy v2.11
  sets Host from the upstream SNI; the earlier `header_up Host`/`User-Agent` lines are gone).
- `header_down` stripping: `X-Powered-By`, all `Access-Control-Allow-*`, `Onion-Location`, `Pragma`,
  `Vary`, `Expires`, `ETag`, `Alt-Svc`, `Content-Security-Policy`.

## Accepted risks (owner decision 2026-12-18)

No server-side cache and no rate limit (stock `caddy:2-alpine` has no cache/rate-limit module; the
owner chose strip-only). Each GrinderZap click (60 s browser cache, 30 s failure backoff since batch F)
is one VPS→upstream request; the upstream never sees the user's IP.

## Verify live (read-only)

```bash
curl -sS -D - -o /dev/null https://firewisp.de/api/btc-price | grep -iE 'HTTP/|content-type|cache-control|x-robots|x-content-type'
curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://firewisp.de/api/btc-price   # expect 405
```

Note: `/assets/*` and `/wasm/*` true-404 behaviour is a **separate** edge change (owner sign-off,
backup + `caddy validate` + rollback) — not part of this reference.
