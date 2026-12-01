import type { Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import {
  ENGAGEMENT_CHUNK_SIZE,
  ENGAGEMENT_DEBOUNCE_MS,
  ENGAGEMENT_MIN_NOTES,
  FEED_AUTHOR_CHUNK_SIZE,
  FEED_AUTHOR_DEBOUNCE_MS,
  FEED_INITIAL_BATCH_MS,
  FEED_LOADING_FALLBACK_MS,
  FEED_MAX_LIVE_CHUNKS,
  MAX_PROFILE_RELAYS,
  PROFILE_CHUNK_CONCURRENCY,
  PROFILE_CHUNK_SIZE,
  PROFILE_INDEXER_RELAYS,
  PROFILE_STREAM_FLUSH_MS,
} from '../constants'
import { normalizeRelayUrls, type FireWispPool } from '../nostr/pool'

const HEX_64_RE = /^[0-9a-f]{64}$/i
const NOTE_ENGAGEMENT_KINDS = new Set([1, 6, 20, 21, 22])

/**
 * NIP-01 replaceable event winner: highest created_at, tie-broken by lexicographically smallest id.
 */
export function pickLatestReplaceable(events: readonly Event[]): Event | null {
  let best: Event | null = null
  for (const ev of events) {
    if (!best) {
      best = ev
      continue
    }
    if (ev.created_at > best.created_at) {
      best = ev
    } else if (ev.created_at === best.created_at && ev.id < best.id) {
      best = ev
    }
  }
  return best
}

/**
 * NIP-01 parameterized/d-tag replaceable grouping: keeps latest per (kind, dTag)
 * using the same created_at + smallest-id tie-break.
 */
export function pickLatestParameterizedReplaceable(events: readonly Event[]): Map<string, Event> {
  const bestByKey = new Map<string, Event>()
  for (const ev of events) {
    const dTag = ev.kind >= 30000 ? ev.tags.find((t) => t[0] === 'd')?.[1] || '' : ''
    const key = `${ev.kind}:${dTag}`
    const prev = bestByKey.get(key)
    if (
      !prev ||
      ev.created_at > prev.created_at ||
      (ev.created_at === prev.created_at && ev.id < prev.id)
    ) {
      bestByKey.set(key, ev)
    }
  }
  return bestByKey
}

/**
 * Prioritizes authors strictly as [ownPubkey, ...directFollows, ...extendedAuthors],
 * deduplicates & validates 64-hex pubkeys, caps at maxTotal, and splits into live chunks vs one-shot remainder.
 */
export function prioritizeAndChunkAuthors(params: {
  ownPubkey?: string | null
  directFollows: readonly string[]
  extendedAuthors?: readonly string[]
  chunkSize?: number
  maxLiveChunks?: number
  maxTotal?: number
}): {
  prioritized: string[]
  liveChunks: string[][]
  oneShotChunks: string[][]
} {
  const chunkSize = Math.max(1, params.chunkSize ?? FEED_AUTHOR_CHUNK_SIZE)
  const maxLiveChunks = Math.max(1, params.maxLiveChunks ?? FEED_MAX_LIVE_CHUNKS)
  const maxTotal = Math.max(chunkSize, params.maxTotal ?? 2000)

  const seen = new Set<string>()
  const prioritized: string[] = []

  const pushIfValid = (raw: string | null | undefined) => {
    if (!raw || prioritized.length >= maxTotal) return
    const clean = raw.trim().toLowerCase()
    if (!HEX_64_RE.test(clean) || seen.has(clean)) return
    seen.add(clean)
    prioritized.push(clean)
  }

  pushIfValid(params.ownPubkey)
  for (const pk of params.directFollows) pushIfValid(pk)
  if (params.extendedAuthors) {
    for (const pk of params.extendedAuthors) pushIfValid(pk)
  }

  const maxLiveAuthors = chunkSize * maxLiveChunks
  const livePart = prioritized.slice(0, maxLiveAuthors)
  const oneShotPart = prioritized.slice(maxLiveAuthors)

  const liveChunks: string[][] = []
  for (let i = 0; i < livePart.length; i += chunkSize) {
    liveChunks.push(livePart.slice(i, i + chunkSize))
  }

  const oneShotChunks: string[][] = []
  for (let i = 0; i < oneShotPart.length; i += chunkSize) {
    oneShotChunks.push(oneShotPart.slice(i, i + chunkSize))
  }

  return { prioritized, liveChunks, oneShotChunks }
}

export function normalizeHashtags(tags: readonly string[], max = 50): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of tags) {
    const clean = raw.trim().replace(/^#+/, '').toLowerCase()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= max) break
  }
  return out
}

export interface AuthorProfileBatcher {
  add: (pubkey: string) => void
  addMany: (pubkeys: readonly string[]) => void
  flushNow: () => void
  cancel: () => void
}

export function createAuthorProfileBatcher(
  onFlush: (pubkeys: string[]) => void,
  delayMs = FEED_AUTHOR_DEBOUNCE_MS,
): AuthorProfileBatcher {
  const queue = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | null = null

  const flushNow = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (queue.size === 0) return
    const batch = [...queue]
    queue.clear()
    onFlush(batch)
  }

  const schedule = () => {
    if (!timer && queue.size > 0) {
      timer = setTimeout(flushNow, delayMs)
    }
  }

  return {
    add(pubkey: string) {
      if (!pubkey) return
      queue.add(pubkey.toLowerCase())
      schedule()
    },
    addMany(pubkeys: readonly string[]) {
      for (const pk of pubkeys) {
        if (pk) queue.add(pk.toLowerCase())
      }
      schedule()
    },
    flushNow,
    cancel() {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      queue.clear()
    },
  }
}

export async function fetchProfilesStreamed(params: {
  pubkeys: readonly string[]
  existingProfiles: Record<string, unknown>
  inFlight: Set<string>
  requestedAt: Map<string, number>
  readRelays: readonly string[]
  userReadRelays: readonly string[]
  pool: FireWispPool
  force?: boolean
  signal?: AbortSignal
  onBatch: (events: Event[]) => void
}): Promise<void> {
  if (params.signal?.aborted) return

  const now = Date.now()
  const force = Boolean(params.force)
  const cooldownMs = force ? 30_000 : 60_000

  const needed: string[] = []
  const seen = new Set<string>()
  for (const raw of params.pubkeys) {
    const pk = raw.trim().toLowerCase()
    if (!HEX_64_RE.test(pk) || seen.has(pk)) continue
    seen.add(pk)
    if (!force && params.existingProfiles[pk]) continue
    if (params.inFlight.has(pk)) continue
    const lastTry = params.requestedAt.get(pk)
    if (lastTry && now - lastTry <= cooldownMs) continue
    needed.push(pk)
  }

  if (needed.length === 0) return

  const relays = normalizeRelayUrls(
    [...PROFILE_INDEXER_RELAYS, ...params.readRelays, ...params.userReadRelays],
    MAX_PROFILE_RELAYS,
  )
  if (relays.length === 0) return

  const chunks: string[][] = []
  for (let i = 0; i < needed.length; i += PROFILE_CHUNK_SIZE) {
    chunks.push(needed.slice(i, i + PROFILE_CHUNK_SIZE))
  }

  const buffer: Event[] = []
  let flushTimer: ReturnType<typeof setTimeout> | null = null

  const flushBuffer = () => {
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    if (buffer.length === 0 || params.signal?.aborted) {
      buffer.length = 0
      return
    }
    const batch = buffer.splice(0, buffer.length)
    params.onBatch(batch)
  }

  const scheduleFlush = () => {
    if (!flushTimer) {
      flushTimer = setTimeout(flushBuffer, PROFILE_STREAM_FLUSH_MS)
    }
  }

  let nextIdx = 0
  const runWorker = async () => {
    while (!params.signal?.aborted) {
      const idx = nextIdx++
      if (idx >= chunks.length) break
      const chunk = chunks[idx]
      const stamp = Date.now()
      for (const pk of chunk) {
        params.inFlight.add(pk)
        params.requestedAt.set(pk, stamp)
      }

      const receivedAuthors = new Set<string>()
      try {
        await params.pool.queryFast(
          relays,
          [{ kinds: [0], authors: chunk }],
          {
            maxWaitMs: 3000,
            eoseGraceMs: 250,
            minEoseRelays: 1,
            minEmptyEoseRelays: 2,
            signal: params.signal,
            onEvent: (ev) => {
              if (ev.kind !== 0) return
              receivedAuthors.add(ev.pubkey.toLowerCase())
              buffer.push(ev as Event)
              scheduleFlush()
            },
            shouldStop: () => receivedAuthors.size >= chunk.length,
          },
        )
      } catch {
        // ignore chunk failure; finally cleans inFlight
      } finally {
        for (const pk of chunk) {
          params.inFlight.delete(pk)
        }
      }
    }
  }

  const workerCount = Math.min(PROFILE_CHUNK_CONCURRENCY, chunks.length)
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()))
  flushBuffer()
}

export interface StartFeedSubscriptionParams {
  pool: FireWispPool
  relays: readonly string[]
  liveFilters: Filter[]
  oneShotFilters?: Filter[]
  signal?: AbortSignal
  onEventsBatch: (events: Event[], meta: { isPostEoseLive: boolean }) => void
  onInitialSettled: () => void
  onHydrateEngagement?: (noteIds: string[], signal: AbortSignal) => void
}

/**
 * Manages live feed subscriptions + optional one-shot overflow filters, micro-batches
 * incoming events (50ms), and triggers early engagement hydration after >= 15 notes.
 */
export function startFeedSubscription(params: StartFeedSubscriptionParams): { close: () => void } {
  const internalAbort = new AbortController()
  const onParentAbort = () => internalAbort.abort()
  if (params.signal) {
    if (params.signal.aborted) {
      internalAbort.abort()
      return { close: () => {} }
    }
    params.signal.addEventListener('abort', onParentAbort, { once: true })
  }

  const signal = internalAbort.signal
  const urls = normalizeRelayUrls(params.relays)
  const oneShotFilters = params.oneShotFilters ?? []

  if (urls.length === 0 || (params.liveFilters.length === 0 && oneShotFilters.length === 0)) {
    params.onInitialSettled()
    return {
      close: () => {
        if (params.signal) params.signal.removeEventListener('abort', onParentAbort)
        internalAbort.abort()
      },
    }
  }

  let closed = false
  let initialSettled = false
  let initialEoseDone = false

  const liveBuffer: Event[] = []
  let liveBatchTimer: ReturnType<typeof setTimeout> | null = null
  let loadingFallbackTimer: ReturnType<typeof setTimeout> | null = null
  let engagementTimer: ReturnType<typeof setTimeout> | null = null

  const seenEngagementIds = new Set<string>()
  const pendingEngagementQueue: string[] = []

  const flushEngagement = () => {
    if (engagementTimer) {
      clearTimeout(engagementTimer)
      engagementTimer = null
    }
    if (closed || signal.aborted || !params.onHydrateEngagement) {
      pendingEngagementQueue.length = 0
      return
    }
    if (pendingEngagementQueue.length === 0) return
    const batch = pendingEngagementQueue.splice(0, ENGAGEMENT_CHUNK_SIZE)
    params.onHydrateEngagement(batch, signal)
  }

  const queueEngagementNotes = (events: readonly Event[]) => {
    if (!params.onHydrateEngagement || closed || signal.aborted) return
    for (const ev of events) {
      if (!NOTE_ENGAGEMENT_KINDS.has(ev.kind) || seenEngagementIds.has(ev.id)) continue
      seenEngagementIds.add(ev.id)
      pendingEngagementQueue.push(ev.id)
    }
    if (pendingEngagementQueue.length >= ENGAGEMENT_MIN_NOTES && !engagementTimer) {
      engagementTimer = setTimeout(flushEngagement, ENGAGEMENT_DEBOUNCE_MS)
    }
  }

  const flushLiveBuffer = (isPostEose: boolean) => {
    if (liveBatchTimer) {
      clearTimeout(liveBatchTimer)
      liveBatchTimer = null
    }
    if (closed || signal.aborted || liveBuffer.length === 0) {
      liveBuffer.length = 0
      return
    }
    const batch = liveBuffer.splice(0, liveBuffer.length)
    params.onEventsBatch(batch, { isPostEoseLive: isPostEose })
    queueEngagementNotes(batch)
  }

  const settleInitial = () => {
    if (closed || initialSettled) return
    initialSettled = true
    if (loadingFallbackTimer) {
      clearTimeout(loadingFallbackTimer)
      loadingFallbackTimer = null
    }
    flushLiveBuffer(false)
    initialEoseDone = true
    params.onInitialSettled()
    flushEngagement()
  }

  let liveSubHandle: { close: () => void } | null = null

  if (params.liveFilters.length > 0) {
    loadingFallbackTimer = setTimeout(settleInitial, FEED_LOADING_FALLBACK_MS)
    liveSubHandle = params.pool.subscribeVerified(urls, params.liveFilters, {
      onevent: (ev) => {
        if (closed || signal.aborted) return
        liveBuffer.push(ev as Event)
        if (!liveBatchTimer) {
          liveBatchTimer = setTimeout(() => flushLiveBuffer(initialEoseDone), FEED_INITIAL_BATCH_MS)
        }
      },
      oneose: () => {
        settleInitial()
      },
    })
  }

  if (oneShotFilters.length > 0) {
    void params.pool
      .queryFast(urls, oneShotFilters, {
        maxWaitMs: 2500,
        eoseGraceMs: 300,
        minEoseRelays: 1,
        minEmptyEoseRelays: 2,
        signal,
      })
      .then((evs) => {
        if (closed || signal.aborted) return
        if (evs.length > 0) {
          const mutable = evs.map((e) => e as Event)
          params.onEventsBatch(mutable, { isPostEoseLive: false })
          queueEngagementNotes(mutable)
        }
        if (params.liveFilters.length === 0) {
          settleInitial()
        } else {
          flushEngagement()
        }
      })
      .catch(() => {
        if (params.liveFilters.length === 0) settleInitial()
      })
  }

  return {
    close: () => {
      if (closed) return
      closed = true
      if (params.signal) params.signal.removeEventListener('abort', onParentAbort)
      internalAbort.abort()
      if (liveBatchTimer) clearTimeout(liveBatchTimer)
      if (loadingFallbackTimer) clearTimeout(loadingFallbackTimer)
      if (engagementTimer) clearTimeout(engagementTimer)
      liveBuffer.length = 0
      pendingEngagementQueue.length = 0
      try {
        liveSubHandle?.close()
      } catch {
        // ignore close error
      }
    },
  }
}
