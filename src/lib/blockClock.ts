import { useEffect, useRef, useState } from 'react'

/**
 * Same-origin block tip endpoints. In production Caddy serves `GET /api/block-tip`
 * (`{"height":...,"hash":"..."}`) and `GET /api/block-height` (plain text).
 * The client NEVER talks to a third-party Bitcoin/mempool API directly — privacy-first by construction.
 */
export const BLOCK_HEIGHT_ENDPOINT = '/api/block-height'
export const BLOCK_TIP_ENDPOINT = '/api/block-tip'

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
const BLOCK_HASH_PATTERN = /^[0-9a-f]{64}$/

export interface BlockTip {
  height: number
  hash: string | null
}

let cachedBlockHeight: number | null = null
let cachedBlockHash: string | null = null
let cachedBlockHeightAt = 0

function recordBlockTip(nextHeight: number, nextHash: string | null): BlockTip {
  if (cachedBlockHeight === null || nextHeight > cachedBlockHeight) {
    cachedBlockHeight = nextHeight
    cachedBlockHash = nextHash
    cachedBlockHeightAt = Date.now()
  } else if (nextHeight === cachedBlockHeight) {
    cachedBlockHeightAt = Date.now()
    if (nextHash !== null) {
      cachedBlockHash = nextHash
    }
  }
  return { height: cachedBlockHeight, hash: cachedBlockHash }
}

/** Clears the module-level block height cache (unit tests only). */
export function resetBlockHeightCacheForTests(): void {
  cachedBlockHeight = null
  cachedBlockHash = null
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

/**
 * Strict validator for a 64-character lowercase hexadecimal Bitcoin block hash.
 */
export function parseBlockHash(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return BLOCK_HASH_PATTERN.test(trimmed) ? trimmed : null
}

/**
 * Parses either a plain-text height (`"978662"`) or a JSON tip object
 * (`{"height":978662,"hash":"0000..."}`). Invalid hashes are stripped to `null`
 * while preserving a valid height.
 */
export function parseBlockTip(raw: string): BlockTip | null {
  if (typeof raw !== 'string') return null
  const plainHeight = parseBlockHeight(raw)
  if (plainHeight !== null) {
    return { height: plainHeight, hash: null }
  }
  const trimmed = raw.trim()
  if (!trimmed.startsWith('{')) return null
  try {
    const parsed = JSON.parse(trimmed) as { height?: unknown; hash?: unknown } | null
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    if (typeof parsed.height !== 'number' && typeof parsed.height !== 'string') return null
    const height = parseBlockHeight(String(parsed.height))
    if (height === null) return null
    return { height, hash: parseBlockHash(parsed.hash) }
  } catch {
    return null
  }
}

/**
 * Builds the NIP-XX `blockheight` event tag for a validated tip.
 */
export function buildBlockHeightTag(tip: BlockTip, includeHash = true): string[] {
  return includeHash && tip.hash
    ? ['blockheight', String(tip.height), tip.hash]
    : ['blockheight', String(tip.height)]
}

async function fetchTipEndpoint(
  endpoint: string,
  accept: string,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<BlockTip | null> {
  if (typeof fetch !== 'function') return null
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const onExternalAbort = () => controller?.abort()
  if (controller && externalSignal) {
    if (externalSignal.aborted) controller.abort()
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
  try {
    const res = await fetch(endpoint, {
      cache: 'no-store',
      credentials: 'omit',
      headers: { Accept: accept },
      signal: controller?.signal,
    })
    if (!res.ok) return null
    return parseBlockTip(await res.text())
  } catch {
    return null
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId)
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort)
  }
}

async function fetchTipWithFallback(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<BlockTip | null> {
  const tip = await fetchTipEndpoint(
    BLOCK_TIP_ENDPOINT,
    'application/json, text/plain',
    timeoutMs,
    externalSignal,
  )
  if (tip !== null) return tip
  if (externalSignal?.aborted) return null
  return fetchTipEndpoint(BLOCK_HEIGHT_ENDPOINT, 'text/plain', timeoutMs, externalSignal)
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

    const applyTip = (tip: BlockTip) => {
      if (disposed) return
      recordBlockTip(tip.height, tip.hash)
      setState((prev) => {
        if (prev.height !== null && tip.height < prev.height) return prev // stale lower height: ignore
        if (prev.height === tip.height) return prev
        return { height: tip.height, previousHeight: prev.height }
      })
    }

    const fetchHeight = async () => {
      if (disposed || inFlight !== null) return
      if (document.visibilityState !== 'visible') return
      const controller = new AbortController()
      inFlight = controller
      try {
        const parsed = await fetchTipWithFallback(BLOCK_CLOCK_TIMEOUT_MS, controller.signal)
        if (parsed !== null) {
          lastSuccessAtRef.current = Date.now()
          applyTip(parsed)
        }
      } catch {
        // Silent failure: aborted, offline, or invalid body — keep last known height.
      } finally {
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
 * Extracts and strictly validates a NIP-XX `blockheight` (or legacy `block_height`)
 * tag from a Nostr event, including its optional 3rd `<blockhash>` element.
 */
export function extractEventBlockTip(
  event: { tags?: readonly string[][] } | null | undefined,
): BlockTip | null {
  if (!event || !Array.isArray(event.tags)) return null
  for (const tag of event.tags) {
    if (!Array.isArray(tag) || typeof tag[0] !== 'string' || typeof tag[1] !== 'string') continue
    const key = tag[0].toLowerCase()
    if (key !== 'blockheight' && key !== 'block_height') continue
    const height = parseBlockHeight(tag[1])
    if (height !== null) {
      return { height, hash: parseBlockHash(tag[2]) }
    }
  }
  return null
}

/**
 * Extracts and strictly validates a NIP-01 `blockheight` (or `block_height`) tag
 * from a Nostr event. Returns null when absent or invalid.
 */
export function extractEventBlockHeight(
  event: { tags?: readonly string[][] } | null | undefined,
): number | null {
  return extractEventBlockTip(event)?.height ?? null
}

/**
 * Extracts a validated Bitcoin block height from a NIP-57 zap receipt (`kind: 9735`),
 * checking the embedded `description` JSON (`kind: 9734` zap request tags) first
 * and falling back to outer receipt tags. Returns null when absent or invalid.
 */
export function extractZapReceiptBlockHeight(
  event: { kind?: number; tags?: readonly string[][] } | null | undefined,
): number | null {
  if (!event || !Array.isArray(event.tags)) return null
  const descTag = event.tags.find((t) => Array.isArray(t) && t[0] === 'description' && typeof t[1] === 'string')
  if (descTag?.[1]) {
    try {
      const parsed = JSON.parse(descTag[1]) as { tags?: readonly string[][] } | null
      const embedded = extractEventBlockHeight(parsed)
      if (embedded !== null) return embedded
    } catch {
      // Ignore malformed description JSON and fall back to outer tags.
    }
  }
  return extractEventBlockHeight(event)
}

/**
 * Returns the latest Bitcoin block tip (`{ height, hash }`) for stamping published events.
 * Uses the fresh module cache when polled within 90s; otherwise performs a fast
 * 1.5s same-origin fetch to `/api/block-tip` (falling back to `/api/block-height`).
 * Fails silently with cached tip or null.
 */
export async function getBlockTipForTag(): Promise<BlockTip | null> {
  if (cachedBlockHeight !== null && Date.now() - cachedBlockHeightAt <= BLOCK_HEIGHT_TAG_STALE_MS) {
    return { height: cachedBlockHeight, hash: cachedBlockHash }
  }
  if (typeof fetch !== 'function') {
    return cachedBlockHeight !== null ? { height: cachedBlockHeight, hash: cachedBlockHash } : null
  }

  const parsed = await fetchTipWithFallback(BLOCK_HEIGHT_TAG_TIMEOUT_MS)
  if (parsed !== null) {
    return recordBlockTip(parsed.height, parsed.hash)
  }
  return cachedBlockHeight !== null ? { height: cachedBlockHeight, hash: cachedBlockHash } : null
}

/**
 * Returns the latest Bitcoin block height for stamping published events.
 */
export async function getBlockHeightForTag(): Promise<number | null> {
  return (await getBlockTipForTag())?.height ?? null
}
