/**
 * BTC/USD price helper for GrinderZap — same-origin cached price served by firewisp.de
 * (`GET /api/btc-price` → server-side reverse proxy to mempool.space, fetched on demand per click).
 * No third-party request is ever made from the browser.
 */
const TTL_MS = 60_000
const REQUEST_TIMEOUT_MS = 5_000
const RETRY_DELAY_MS = 350
const MAX_SATS = 9_999_999
/** Failure backoff (audit run-2 lb9.no-negative-cache-retry-amplification): a failed lookup is
 *  remembered for 30 s so repeated GrinderZap clicks during an outage do not re-fire upstream. */
const FAILURE_BACKOFF_MS = 30_000
/** Plausibility band for a BTC/USD price (audit run-2 lb9.price-parse-type-coercion). */
const MIN_PLAUSIBLE_USD = 1_000
const MAX_PLAUSIBLE_USD = 10_000_000

interface CacheEntry {
  usd: number
  at: number
}

let cached: CacheEntry | null = null
let failedAt: number | null = null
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
    // Audit run-2 lb9.price-parse-type-coercion: accept only a REAL finite number in a plausible
    // band — no Number() coercion of booleans/arrays/numeric strings (true→$1, [65000]→65000).
    const data = (await res.json()) as { usd?: unknown; USD?: unknown }
    const raw = typeof data?.usd === 'number' ? data.usd : data?.USD
    if (typeof raw !== 'number' || !Number.isFinite(raw)) throw new Error('invalid price')
    if (raw < MIN_PLAUSIBLE_USD || raw > MAX_PLAUSIBLE_USD) throw new Error('implausible price')
    return raw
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
  // Negative cache / failure backoff (30 s): repeated clicks during an outage return null without
  // re-firing the upstream proxy request.
  if (failedAt !== null && now - failedAt < FAILURE_BACKOFF_MS) return null
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const usd = await fetchPriceWithRetry()
      cached = { usd, at: Date.now() }
      failedAt = null
      return usd
    } catch {
      failedAt = Date.now()
      return null
    } finally {
      inflight = null
    }
  })()
  return inflight
}

export function resetBtcPriceCacheForTests(): void {
  cached = null
  failedAt = null
  inflight = null
}
