import { useEffect, useRef, useState } from 'react'

/**
 * Same-origin block height endpoint. In production nginx proxies and caches
 * `GET /api/block-height` (plain text). The client NEVER talks to a
 * third-party Bitcoin/mempool API directly — privacy-first by construction.
 */
export const BLOCK_HEIGHT_ENDPOINT = '/api/block-height'

/** Poll cadence while the tab is visible. */
export const BLOCK_CLOCK_POLL_MS = 60_000

/** Per-request hard timeout. */
const BLOCK_CLOCK_TIMEOUT_MS = 5_000

/** Immediate refresh threshold when returning to a visible tab. */
const BLOCK_CLOCK_REFRESH_MS = 30_000

/** Freshness window & timeout for event tag stamping. */
const BLOCK_HEIGHT_TAG_STALE_MS = 90_000
const BLOCK_HEIGHT_TAG_TIMEOUT_MS = 1_500

/** Desktop-only widget: matches the `md:` breakpoint used by the sidebar. */
const BLOCK_CLOCK_MEDIA_QUERY = '(min-width: 768px)'

const BLOCK_HEIGHT_PATTERN = /^\d{6,8}$/

let cachedBlockHeight: number | null = null
let cachedBlockHeightAt = 0

function recordBlockHeight(next: number): number {
  if (cachedBlockHeight === null || next >= cachedBlockHeight) {
    cachedBlockHeight = next
    cachedBlockHeightAt = Date.now()
  }
  return cachedBlockHeight
}

/** Clears the module-level block height cache (unit tests only). */
export function resetBlockHeightCacheForTests(): void {
  cachedBlockHeight = null
  cachedBlockHeightAt = 0
}

/**
 * Strict parser for the plain-text block height endpoint.
 * Accepts ONLY a base-10 integer string of 6-8 digits (no sign, no decimals,
 * no commas, no HTML/JSON wrappers). Returns null for anything else, so an
 * HTML error page or a proxied JSON body can never leak into the UI.
 */
export function parseBlockHeight(raw: string): number | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!BLOCK_HEIGHT_PATTERN.test(trimmed)) return null
  const parsed = Number.parseInt(trimmed, 10)
  if (!Number.isSafeInteger(parsed)) return null
  if (parsed < 100_000 || parsed > 99_999_999) return null
  return parsed
}

const INVALID_TILES: readonly string[] = ['-', '-', '-', '-', '-', '-', '-']

/**
 * Maps a block height onto the 7 digit tiles of a BLOCKCLOCK mini display:
 * - 6 digits: blank-padded to 7  -> [' ','9','7','8','2','4','1'] (empty leading cell)
 * - 7 digits: as-is              -> ['1','0','0','0','0','0','0']
 * - 8+ digits (defensive): last 7 digits
 * Always returns exactly 7 single-character strings (no ₿ tile; padding is a
 * blank space so the slot renders as an empty cell).
 */
export function formatBlockTiles(height: number): readonly string[] {
  if (!Number.isSafeInteger(height) || height < 0) return INVALID_TILES
  const digits = String(height)
  if (digits.length < 7) return [...digits.padStart(7, ' ')]
  return [...digits.slice(-7)]
}

export interface BlockClockState {
  height: number | null
  previousHeight: number | null
}

/**
 * Polls the same-origin block height endpoint for the desktop Block Clock.
 * Strictly desktop (min-width 768px), visible-tab-only, 5s request timeout,
 * silent failure (never throws, never logs spam). Heights lower than the last
 * known value are treated as stale and ignored. All timers, listeners and
 * in-flight requests are cleaned up on unmount or disable.
 */
export function useBlockClock(enabled: boolean): BlockClockState {
  const [state, setState] = useState<BlockClockState>({ height: null, previousHeight: null })
  const lastSuccessAtRef = useRef(0)

  useEffect(() => {
    if (!enabled) return
    if (typeof window === 'undefined' || typeof document === 'undefined') return

    const mediaQuery = window.matchMedia(BLOCK_CLOCK_MEDIA_QUERY)
    let intervalId: ReturnType<typeof setInterval> | null = null
    let inFlight: AbortController | null = null
    let disposed = false

    const applyHeight = (next: number) => {
      if (disposed) return
      recordBlockHeight(next)
      setState((prev) => {
        if (prev.height !== null && next < prev.height) return prev // stale lower height: ignore
        if (prev.height === next) return prev
        return { height: next, previousHeight: prev.height }
      })
    }

    const fetchHeight = async () => {
      if (disposed || inFlight !== null) return
      if (document.visibilityState !== 'visible') return
      const controller = new AbortController()
      inFlight = controller
      const timeoutId = setTimeout(() => controller.abort(), BLOCK_CLOCK_TIMEOUT_MS)
      try {
        const res = await fetch(BLOCK_HEIGHT_ENDPOINT, {
          cache: 'no-store',
          credentials: 'omit',
          headers: { Accept: 'text/plain' },
          signal: controller.signal,
        })
        if (!res.ok) return
        const text = await res.text()
        const parsed = parseBlockHeight(text)
        if (parsed !== null) {
          lastSuccessAtRef.current = Date.now()
          applyHeight(parsed)
        }
      } catch {
        // Silent failure: aborted, offline, or invalid body — keep last known height.
      } finally {
        clearTimeout(timeoutId)
        if (inFlight === controller) inFlight = null
      }
    }

    const startPolling = (immediate: boolean) => {
      if (intervalId !== null || disposed) return
      if (!mediaQuery.matches) return // desktop-only gate: never poll below 768px
      if (document.visibilityState !== 'visible') return // never start a timer in a background tab
      if (immediate) void fetchHeight()
      intervalId = setInterval(() => {
        void fetchHeight()
      }, BLOCK_CLOCK_POLL_MS)
    }

    const stopPolling = () => {
      if (intervalId !== null) {
        clearInterval(intervalId)
        intervalId = null
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        // Immediate refresh only when the last good fetch is stale (>30s);
        // startPolling itself is gated on desktop viewport + visible tab.
        startPolling(Date.now() - lastSuccessAtRef.current > BLOCK_CLOCK_REFRESH_MS)
      } else {
        stopPolling()
      }
    }

    const handleMediaQueryChange = () => {
      if (mediaQuery.matches) startPolling(true)
      else stopPolling()
    }

    if (mediaQuery.matches) startPolling(true)
    mediaQuery.addEventListener('change', handleMediaQueryChange)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      disposed = true
      mediaQuery.removeEventListener('change', handleMediaQueryChange)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      stopPolling()
      if (inFlight !== null) {
        inFlight.abort()
        inFlight = null
      }
    }
  }, [enabled])

  return state
}

/**
 * Extracts and strictly validates a NIP-01 `blockheight` (or `block_height`) tag
 * from a Nostr event. Returns null when absent or invalid.
 */
export function extractEventBlockHeight(
  event: { tags?: readonly string[][] } | null | undefined,
): number | null {
  if (!event || !Array.isArray(event.tags)) return null
  for (const tag of event.tags) {
    if (!Array.isArray(tag) || typeof tag[0] !== 'string' || typeof tag[1] !== 'string') continue
    const key = tag[0].toLowerCase()
    if (key !== 'blockheight' && key !== 'block_height') continue
    const parsed = parseBlockHeight(tag[1])
    if (parsed !== null) return parsed
  }
  return null
}

/**
 * Extracts a validated Bitcoin block height from a NIP-57 zap receipt (`kind: 9735`),
 * checking outer receipt tags first and falling back to the embedded `description` JSON
 * (`kind: 9734` zap request tags). Returns null when absent or invalid.
 */
export function extractZapReceiptBlockHeight(
  event: { kind?: number; tags?: readonly string[][] } | null | undefined,
): number | null {
  const outer = extractEventBlockHeight(event)
  if (outer !== null) return outer
  if (!event || !Array.isArray(event.tags)) return null
  const descTag = event.tags.find((t) => Array.isArray(t) && t[0] === 'description' && typeof t[1] === 'string')
  if (!descTag?.[1]) return null
  try {
    const parsed = JSON.parse(descTag[1]) as { tags?: readonly string[][] } | null
    return extractEventBlockHeight(parsed)
  } catch {
    return null
  }
}

/**
 * Returns the latest Bitcoin block height for stamping published events.
 * Uses the fresh module cache when polled within 90s; otherwise performs a fast
 * 1.5s same-origin fetch to `/api/block-height`. Fails silently with cached height or null.
 */
export async function getBlockHeightForTag(): Promise<number | null> {
  if (cachedBlockHeight !== null && Date.now() - cachedBlockHeightAt <= BLOCK_HEIGHT_TAG_STALE_MS) {
    return cachedBlockHeight
  }
  if (typeof fetch !== 'function') {
    return cachedBlockHeight
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timeoutId = controller ? setTimeout(() => controller.abort(), BLOCK_HEIGHT_TAG_TIMEOUT_MS) : null
  try {
    const res = await fetch(BLOCK_HEIGHT_ENDPOINT, {
      cache: 'no-store',
      credentials: 'omit',
      headers: { Accept: 'text/plain' },
      signal: controller?.signal,
    })
    if (!res.ok) return cachedBlockHeight
    const parsed = parseBlockHeight(await res.text())
    if (parsed !== null) {
      return recordBlockHeight(parsed)
    }
    return cachedBlockHeight
  } catch {
    return cachedBlockHeight
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId)
  }
}
