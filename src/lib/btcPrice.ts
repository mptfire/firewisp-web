/**
 * BTC/USD price helper for GrinderZap — same-origin cached price served by firewisp.de
 * (`GET /api/btc-price` → server-side reverse proxy to mempool.space, fetched on demand per click).
 * No third-party request is ever made from the browser.
 */
const TTL_MS = 60_000
const REQUEST_TIMEOUT_MS = 5_000
const MAX_SATS = 9_999_999

interface CacheEntry {
  usd: number
  at: number
}

let cached: CacheEntry | null = null
let inflight: Promise<number | null> | null = null

/** GrinderZap amount: bitcoin price in USD ÷ 1000 (rounded), min 1 sat, capped for LNURL limits. */
export function grinderZapSats(priceUsd: number): number {
  if (!Number.isFinite(priceUsd) || priceUsd <= 0) return 0
  return Math.min(MAX_SATS, Math.max(1, Math.round(priceUsd / 1000)))
}

export function formatUsd(priceUsd: number): string {
  return `$${Math.round(priceUsd).toLocaleString('en-US')}`
}

/** Current BTC price in USD (60 s in-memory cache, coalesced in-flight request). Null on failure. */
export async function getBtcUsdPrice(): Promise<number | null> {
  const now = Date.now()
  if (cached && now - cached.at < TTL_MS) return cached.usd
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const res = await fetch('/api/btc-price', {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      // Accept either our compact {"usd":…} or mempool.space's {"USD":…} shape.
      const data = (await res.json()) as { usd?: unknown; USD?: unknown }
      const usd = Number(data?.usd ?? data?.USD)
      if (!Number.isFinite(usd) || usd <= 0) throw new Error('invalid price')
      cached = { usd, at: Date.now() }
      return usd
    } catch {
      return null
    } finally {
      inflight = null
    }
  })()
  return inflight
}

export function resetBtcPriceCacheForTests(): void {
  cached = null
  inflight = null
}
