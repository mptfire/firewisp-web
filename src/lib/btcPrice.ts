/**
 * BTC/USD price helper for GrinderZap — same-origin cached price served by firewisp.de
 * (`GET /api/btc-price` → server-side reverse proxy to mempool.space, fetched on demand per click).
 * No third-party request is ever made from the browser.
 */
const TTL_MS = 60_000
const REQUEST_TIMEOUT_MS = 5_000
const RETRY_DELAY_MS = 350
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

/** AbortSignal.timeout() is missing on older browsers (Safari < 16.4, Firefox < 100, older
 *  Android WebViews): calling it there threw synchronously and made GrinderZap always show
 *  "Bitcoin price unavailable". Fall back to AbortController + setTimeout when unavailable. */
function createTimeoutSignal(ms: number): { signal: AbortSignal; clear: () => void } {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return { signal: AbortSignal.timeout(ms), clear: () => {} }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  return { signal: controller.signal, clear: () => clearTimeout(timer) }
}

async function fetchPriceOnce(): Promise<number> {
  const { signal, clear } = createTimeoutSignal(REQUEST_TIMEOUT_MS)
  try {
    const res = await fetch('/api/btc-price', {
      cache: 'no-store',
      credentials: 'same-origin',
      signal,
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    // Accept either our compact {"usd":…} or mempool.space's {"USD":…} shape.
    const data = (await res.json()) as { usd?: unknown; USD?: unknown }
    const usd = Number(data?.usd ?? data?.USD)
    if (!Number.isFinite(usd) || usd <= 0) throw new Error('invalid price')
    return usd
  } finally {
    clear()
  }
}

async function fetchPriceWithRetry(): Promise<number> {
  try {
    return await fetchPriceOnce()
  } catch (err) {
    const isAbort = err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')
    // A timeout already waited the full budget; only retry transient network/HTTP/parse failures.
    if (isAbort) throw err
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
    return fetchPriceOnce()
  }
}

/** Current BTC price in USD (60 s in-memory cache, coalesced in-flight request). Null on failure. */
export async function getBtcUsdPrice(): Promise<number | null> {
  const now = Date.now()
  if (cached && now - cached.at < TTL_MS) return cached.usd
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const usd = await fetchPriceWithRetry()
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
