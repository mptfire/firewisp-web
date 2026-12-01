import type { Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import {
  ENGAGEMENT_CHUNK_SIZE,
  ENGAGEMENT_DEBOUNCE_MS,
  ENGAGEMENT_MIN_NOTES,
  FEED_AUTHOR_CHUNK_SIZE,
  FEED_INITIAL_BATCH_MS,
  FEED_LOADING_FALLBACK_MS,
  FEED_MAX_LIVE_CHUNKS,
  MAX_DELTA_OUTBOX_RELAYS,
  MAX_ENGAGEMENT_RELAYS,
  MAX_OUTBOX_SOCKETS,
} from '../constants'
import { nostrPool, normalizeRelayUrls, type FireWispPool, type SubHandle } from './pool'
import {
  relayHealth,
  sanitizeOutboxRelayUrl,
  type CachedRelayList,
  type RelayHealthTracker,
} from './relayHealth'

export const MAX_LIVE_REQS_PER_RELAY = FEED_MAX_LIVE_CHUNKS // <= 3 REQs/socket
export const DIRECT_FOLLOW_COVERAGE = 2
export const WOT_AUTHOR_COVERAGE = 1
export const STICKY_RELAY_BONUS = 0.15
const OUTBOX_EOSE_GRACE_MS = 450
const HEX_64_RE = /^[0-9a-f]{64}$/i

export interface OutboxPlanInput {
  ownPubkey?: string | null
  directFollows: readonly string[]
  extendedAuthors: readonly string[]
  mutedPubkeys: ReadonlySet<string>
  relayLists: Readonly<Record<string, CachedRelayList>>
  fallbackReadRelays: readonly string[]
  connectedRelays?: ReadonlySet<string>
  getHealthWeight: (relayUrl: string) => number
  kinds?: number[]
  since?: number
  limitPerRelay?: number
  maxSockets?: number
}

export interface OutboxFeedPlan {
  livePlanByRelay: Map<string, Filter[]>
  oneShotPlanByRelay: Map<string, Filter[]>
  coveredAuthorsByRelay: Map<string, Set<string>>
  fallbackAuthors: string[]
  allowedAuthors: Set<string>
  stats: {
    totalLiveAuthors: number
    coveredByOutbox: number
    fellBackToReadRelays: number
    selectedSockets: number
    maxReqsOnAnySocket: number
  }
}

export function planOutboxFeedRouting(input: OutboxPlanInput): OutboxFeedPlan {
  const {
    ownPubkey,
    directFollows,
    extendedAuthors,
    mutedPubkeys,
    relayLists,
    fallbackReadRelays,
    connectedRelays = new Set<string>(),
    getHealthWeight,
    kinds = [1, 6],
    since,
    limitPerRelay = 40,
    maxSockets = MAX_OUTBOX_SOCKETS,
  } = input

  // 1. Prioritize direct follows ahead of WoT and strip muted pubkeys
  const seen = new Set<string>()
  const directSet = new Set<string>()
  const orderedAuthors: string[] = []

  const pushAuthor = (raw: string | null | undefined, isDirect: boolean) => {
    if (!raw) return
    const pk = raw.trim().toLowerCase()
    if (!HEX_64_RE.test(pk) || seen.has(pk) || mutedPubkeys.has(pk)) return
    seen.add(pk)
    if (isDirect) directSet.add(pk)
    orderedAuthors.push(pk)
  }

  pushAuthor(ownPubkey, true)
  for (const pk of directFollows) pushAuthor(pk, true)
  for (const pk of extendedAuthors) pushAuthor(pk, false)

  const liveLimit = FEED_AUTHOR_CHUNK_SIZE * FEED_MAX_LIVE_CHUNKS // 1,200
  const liveAuthors = orderedAuthors.slice(0, liveLimit)
  const overflowAuthors = orderedAuthors.slice(liveLimit)

  // 2. Build inverted index (healthy write relay -> Set<author>)
  const remainingNeed = new Map<string, number>()
  const authorWeight = new Map<string, number>()
  const relayToAuthors = new Map<string, Set<string>>()
  let authorsWithoutHealthyWriteRelay = 0

  for (const pk of liveAuthors) {
    const isDirect = directSet.has(pk)
    remainingNeed.set(pk, isDirect ? DIRECT_FOLLOW_COVERAGE : WOT_AUTHOR_COVERAGE)
    authorWeight.set(pk, isDirect ? 3 : 1)

    const list = relayLists[pk]
    let addedForAuthor = 0
    if (list && list.write.length > 0) {
      for (const rawRelay of list.write) {
        const relay = sanitizeOutboxRelayUrl(rawRelay)
        if (!relay || getHealthWeight(relay) <= 0) continue
        let set = relayToAuthors.get(relay)
        if (!set) {
          set = new Set<string>()
          relayToAuthors.set(relay, set)
        }
        set.add(pk)
        addedForAuthor++
      }
    }
    if (addedForAuthor === 0) {
      authorsWithoutHealthyWriteRelay++
    }
  }

  const healthyFallbacks = normalizeRelayUrls(fallbackReadRelays)
    .map((u) => sanitizeOutboxRelayUrl(u))
    .filter((u): u is string => u !== null && getHealthWeight(u) > 0)
    .slice(0, 2)

  // Reserve fallback slots upfront if any live authors lack healthy write relays
  const fallbackReserve =
    authorsWithoutHealthyWriteRelay > 0 ? Math.min(healthyFallbacks.length, maxSockets) : 0
  const greedyBudget = Math.max(0, maxSockets - fallbackReserve)

  const selectedRelayAuthors = new Map<string, string[]>()
  const selectedRelays = new Set<string>()

  // 3. Weighted greedy set-cover
  const pickNextRelay = (): string | null => {
    let bestRelay: string | null = null
    let bestScore = 0

    for (const [relay, authors] of relayToAuthors) {
      if (selectedRelays.has(relay)) continue
      const health = getHealthWeight(relay)
      if (health <= 0) continue

      let rawGain = 0
      for (const pk of authors) {
        if ((remainingNeed.get(pk) ?? 0) > 0) {
          rawGain += authorWeight.get(pk) ?? 1
        }
      }
      if (rawGain === 0) continue

      const sticky = connectedRelays.has(relay) ? 1 + STICKY_RELAY_BONUS : 1
      const score = rawGain * health * sticky
      if (score > bestScore) {
        bestScore = score
        bestRelay = relay
      }
    }
    return bestRelay
  }

  const commitRelay = (relay: string) => {
    selectedRelays.add(relay)
    const assigned: string[] = []
    for (const pk of relayToAuthors.get(relay) ?? []) {
      const need = remainingNeed.get(pk) ?? 0
      if (need > 0) {
        assigned.push(pk)
        remainingNeed.set(pk, need - 1)
      }
    }
    if (assigned.length > 0) {
      selectedRelayAuthors.set(relay, assigned)
    }
  }

  while (selectedRelays.size < greedyBudget) {
    const next = pickNextRelay()
    if (!next) break
    commitRelay(next)
  }

  // Reclaim reserved fallback slots if greedy already covered fallback relays
  while (selectedRelays.size < maxSockets) {
    const missingFallbacks = healthyFallbacks.filter((fb) => !selectedRelays.has(fb)).length
    const neededReserve = authorsWithoutHealthyWriteRelay > 0 ? missingFallbacks : 0
    if (selectedRelays.size + neededReserve >= maxSockets) break
    const next = pickNextRelay()
    if (!next) break
    commitRelay(next)
  }

  // 4. Route uncovered authors to fallback read relays within remaining socket budget
  let coveredByOutbox = 0
  const fallbackAuthors: string[] = []

  for (const pk of liveAuthors) {
    const initial = directSet.has(pk) ? DIRECT_FOLLOW_COVERAGE : WOT_AUTHOR_COVERAGE
    const rem = remainingNeed.get(pk) ?? initial
    if (rem < initial) {
      coveredByOutbox++
    } else {
      fallbackAuthors.push(pk)
    }
  }

  if (fallbackAuthors.length > 0 && healthyFallbacks.length > 0) {
    for (const fbRelay of healthyFallbacks) {
      if (!selectedRelayAuthors.has(fbRelay) && selectedRelayAuthors.size >= maxSockets) {
        continue
      }
      const existing = selectedRelayAuthors.get(fbRelay) ?? []
      selectedRelayAuthors.set(fbRelay, Array.from(new Set([...existing, ...fallbackAuthors])))
    }
  }

  // 5. Build per-relay filters strictly enforcing MAX_LIVE_REQS_PER_RELAY
  const buildFilter = (authors: string[]): Filter =>
    typeof since === 'number'
      ? { kinds, authors, since, limit: limitPerRelay }
      : { kinds, authors, limit: limitPerRelay }

  const livePlanByRelay = new Map<string, Filter[]>()
  const oneShotPlanByRelay = new Map<string, Filter[]>()
  const coveredAuthorsByRelay = new Map<string, Set<string>>()
  let maxReqsOnAnySocket = 0

  for (const [relay, authors] of selectedRelayAuthors) {
    const liveFilters: Filter[] = []
    const oneShotFilters: Filter[] = []

    for (let i = 0; i < authors.length; i += FEED_AUTHOR_CHUNK_SIZE) {
      const chunk = authors.slice(i, i + FEED_AUTHOR_CHUNK_SIZE)
      const filter = buildFilter(chunk)
      if (liveFilters.length < MAX_LIVE_REQS_PER_RELAY) {
        liveFilters.push(filter)
      } else {
        oneShotFilters.push(filter)
      }
    }

    if (liveFilters.length > 0) {
      livePlanByRelay.set(relay, liveFilters)
      coveredAuthorsByRelay.set(relay, new Set(authors))
      maxReqsOnAnySocket = Math.max(maxReqsOnAnySocket, liveFilters.length)
    }
    if (oneShotFilters.length > 0) {
      oneShotPlanByRelay.set(relay, oneShotFilters)
    }
  }

  // Overflow authors (> 1,200) go one-shot to primary fallback relay
  if (overflowAuthors.length > 0 && healthyFallbacks.length > 0) {
    const primaryFallback = healthyFallbacks[0]
    const existingOneShot = oneShotPlanByRelay.get(primaryFallback) ?? []
    for (let i = 0; i < overflowAuthors.length; i += FEED_AUTHOR_CHUNK_SIZE) {
      existingOneShot.push(buildFilter(overflowAuthors.slice(i, i + FEED_AUTHOR_CHUNK_SIZE)))
    }
    oneShotPlanByRelay.set(primaryFallback, existingOneShot)
  }

  return {
    livePlanByRelay,
    oneShotPlanByRelay,
    coveredAuthorsByRelay,
    fallbackAuthors,
    allowedAuthors: seen,
    stats: {
      totalLiveAuthors: liveAuthors.length,
      coveredByOutbox,
      fellBackToReadRelays: fallbackAuthors.length,
      selectedSockets: livePlanByRelay.size,
      maxReqsOnAnySocket,
    },
  }
}

/**
 * D5 Option A: Computes a bounded one-shot catch-up plan (max 4 delta relays)
 * for previously-fallback authors whose newly discovered kind: 10002 lists point
 * to niche write relays not currently subscribed.
 */
export function computeDeltaOutboxPlan(params: {
  previouslyFallbackAuthors: readonly string[]
  activeRelays: ReadonlySet<string>
  updatedRelayLists: Readonly<Record<string, CachedRelayList>>
  getHealthWeight: (relayUrl: string) => number
  kinds?: number[]
  since?: number
  limitPerRelay?: number
  maxDeltaRelays?: number
}): Map<string, Filter[]> {
  const {
    previouslyFallbackAuthors,
    activeRelays,
    updatedRelayLists,
    getHealthWeight,
    kinds = [1, 6],
    since,
    limitPerRelay = 30,
    maxDeltaRelays = MAX_DELTA_OUTBOX_RELAYS,
  } = params

  const candidateRelayToAuthors = new Map<string, Set<string>>()

  for (const rawPk of previouslyFallbackAuthors) {
    const pk = rawPk.toLowerCase()
    const list = updatedRelayLists[pk]
    if (!list || list.write.length === 0) continue
    if (list.write.some((r) => activeRelays.has(r))) continue

    for (const rawRelay of list.write) {
      const relay = sanitizeOutboxRelayUrl(rawRelay)
      if (!relay || activeRelays.has(relay) || getHealthWeight(relay) <= 0) continue
      let set = candidateRelayToAuthors.get(relay)
      if (!set) {
        set = new Set<string>()
        candidateRelayToAuthors.set(relay, set)
      }
      set.add(pk)
    }
  }

  const remaining = new Set(previouslyFallbackAuthors.map((p) => p.toLowerCase()))
  const deltaPlan = new Map<string, Filter[]>()

  while (deltaPlan.size < maxDeltaRelays) {
    let bestRelay: string | null = null
    let bestScore = 0

    for (const [relay, authors] of candidateRelayToAuthors) {
      if (deltaPlan.has(relay)) continue
      let count = 0
      for (const pk of authors) {
        if (remaining.has(pk)) count++
      }
      const score = count * getHealthWeight(relay)
      if (score > bestScore) {
        bestScore = score
        bestRelay = relay
      }
    }

    if (!bestRelay) break

    const assigned: string[] = []
    for (const pk of candidateRelayToAuthors.get(bestRelay)!) {
      if (remaining.has(pk)) {
        assigned.push(pk)
        remaining.delete(pk)
      }
    }

    if (assigned.length > 0) {
      const filters: Filter[] = []
      for (let i = 0; i < assigned.length; i += FEED_AUTHOR_CHUNK_SIZE) {
        const chunk = assigned.slice(i, i + FEED_AUTHOR_CHUNK_SIZE)
        filters.push(
          typeof since === 'number'
            ? { kinds, authors: chunk, since, limit: limitPerRelay }
            : { kinds, authors: chunk, limit: limitPerRelay },
        )
      }
      deltaPlan.set(bestRelay, filters)
    }
  }

  return deltaPlan
}

/**
 * D6 Option A: Select up to 6 relays for `#e` / `#q` engagement hydration
 * (top 3 healthy user read relays + top 3 outbox relays where visible notes originated).
 */
export function selectEngagementRelays(params: {
  userReadRelays: readonly string[]
  noteOriginRelays: readonly string[]
  getHealthWeight: (relayUrl: string) => number
  maxRelays?: number
}): string[] {
  const {
    userReadRelays,
    noteOriginRelays,
    getHealthWeight,
    maxRelays = MAX_ENGAGEMENT_RELAYS,
  } = params

  const selected: string[] = []
  const seen = new Set<string>()

  const addIfHealthy = (raw: string, limit: number): boolean => {
    if (selected.length >= limit) return false
    const clean = sanitizeOutboxRelayUrl(raw)
    if (!clean || seen.has(clean) || getHealthWeight(clean) <= 0) return false
    seen.add(clean)
    selected.push(clean)
    return true
  }

  let readAdded = 0
  for (const r of userReadRelays) {
    if (readAdded >= 3) break
    if (addIfHealthy(r, maxRelays)) readAdded++
  }

  const freq = new Map<string, number>()
  for (const r of noteOriginRelays) {
    const clean = sanitizeOutboxRelayUrl(r)
    if (!clean || seen.has(clean) || getHealthWeight(clean) <= 0) continue
    freq.set(clean, (freq.get(clean) ?? 0) + 1)
  }

  const rankedOrigins = Array.from(freq.entries()).sort((a, b) => b[1] - a[1])
  for (const [relay] of rankedOrigins) {
    if (selected.length >= maxRelays) break
    addIfHealthy(relay, maxRelays)
  }

  return selected
}

export interface OutboxFeedSubConfig {
  livePlanByRelay: Map<string, Filter[]>
  oneShotPlanByRelay: Map<string, Filter[]>
  engagementMinNotes?: number
  isAllowedEvent: (ev: Event) => boolean
  onInitialBatchFlush: (events: Event[], clearLoading: boolean) => void
  onLivePostEoseEvent: (ev: Event) => void
  onHydrateEngagements: (noteIds: string[], originRelays: string[], signal: AbortSignal) => void
  onLoadingCleared: () => void
  pool?: FireWispPool
  health?: RelayHealthTracker
  signal?: AbortSignal
}

/**
 * Per-relay feed subscription engine supporting NIP-65 outbox plans.
 * Preserves 50ms initial micro-batching, early engagement hydration, and EOSE quorum
 * so 1 slow niche outbox relay never stalls initial feed paint.
 */
export function startOutboxFeedSubscription(config: OutboxFeedSubConfig): SubHandle {
  const {
    livePlanByRelay,
    oneShotPlanByRelay,
    engagementMinNotes = ENGAGEMENT_MIN_NOTES,
    isAllowedEvent,
    onInitialBatchFlush,
    onLivePostEoseEvent,
    onHydrateEngagements,
    onLoadingCleared,
    pool = nostrPool,
    health = relayHealth,
    signal: parentSignal,
  } = config

  const abortController = new AbortController()
  const onParentAbort = () => close()
  if (parentSignal) {
    if (parentSignal.aborted) {
      abortController.abort()
      return { close: () => {} }
    }
    parentSignal.addEventListener('abort', onParentAbort, { once: true })
  }

  const handles: SubHandle[] = []
  let closed = false
  let initialEoseDone = false
  let loadingCleared = false
  let completedRelays = 0

  const totalLiveRelays = livePlanByRelay.size
  const eoseQuorum = Math.min(3, totalLiveRelays)

  const seenFeedIds = new Set<string>()
  const batchBuffer: Event[] = []
  const hydratedNoteIds = new Set<string>()
  const pendingHydrateIds = new Set<string>()
  const noteOriginRelays: string[] = []

  let batchFlushTimer: ReturnType<typeof setTimeout> | null = null
  let eoseGraceTimer: ReturnType<typeof setTimeout> | null = null
  let engagementTimer: ReturnType<typeof setTimeout> | null = null
  let fallbackLoadingTimer: ReturnType<typeof setTimeout> | null = null

  const scheduleEngagementHydration = (noteIds: string[]) => {
    for (const id of noteIds) {
      if (!hydratedNoteIds.has(id)) pendingHydrateIds.add(id)
    }
    if (pendingHydrateIds.size === 0) return

    if (!initialEoseDone && hydratedNoteIds.size + pendingHydrateIds.size < engagementMinNotes) {
      return
    }

    if (engagementTimer !== null) clearTimeout(engagementTimer)
    engagementTimer = setTimeout(() => {
      engagementTimer = null
      if (closed || abortController.signal.aborted || pendingHydrateIds.size === 0) return
      const toHydrate = Array.from(pendingHydrateIds)
      pendingHydrateIds.clear()
      for (const id of toHydrate) hydratedNoteIds.add(id)

      const originsSnapshot = [...noteOriginRelays]
      for (let i = 0; i < toHydrate.length; i += ENGAGEMENT_CHUNK_SIZE) {
        onHydrateEngagements(
          toHydrate.slice(i, i + ENGAGEMENT_CHUNK_SIZE),
          originsSnapshot,
          abortController.signal,
        )
      }
    }, ENGAGEMENT_DEBOUNCE_MS)
  }

  const flushBatchBuffer = (forceClearLoading = false) => {
    if (batchFlushTimer !== null) {
      clearTimeout(batchFlushTimer)
      batchFlushTimer = null
    }
    if (closed || abortController.signal.aborted) {
      batchBuffer.length = 0
      return
    }
    if (batchBuffer.length === 0) {
      if (forceClearLoading && !loadingCleared) {
        loadingCleared = true
        onLoadingCleared()
      }
      return
    }

    const batch = batchBuffer.splice(0, batchBuffer.length)
    const shouldClearLoading = !loadingCleared
    if (shouldClearLoading) loadingCleared = true

    onInitialBatchFlush(batch, shouldClearLoading)
    scheduleEngagementHydration(batch.map((e) => e.id))
  }

  const finishInitialLoad = () => {
    if (closed || initialEoseDone || abortController.signal.aborted) return
    initialEoseDone = true
    if (fallbackLoadingTimer !== null) {
      clearTimeout(fallbackLoadingTimer)
      fallbackLoadingTimer = null
    }
    if (eoseGraceTimer !== null) {
      clearTimeout(eoseGraceTimer)
      eoseGraceTimer = null
    }
    flushBatchBuffer(true)
    scheduleEngagementHydration([])
  }

  const handleIncoming = (ev: Event, relayUrl: string, source: 'live' | 'oneshot') => {
    if (closed || abortController.signal.aborted || seenFeedIds.has(ev.id)) return
    if (!isAllowedEvent(ev)) return
    seenFeedIds.add(ev.id)
    noteOriginRelays.push(relayUrl)

    if (!initialEoseDone || source === 'oneshot') {
      batchBuffer.push(ev)
      if (batchFlushTimer === null) {
        batchFlushTimer = setTimeout(() => flushBatchBuffer(false), FEED_INITIAL_BATCH_MS)
      }
      return
    }

    onLivePostEoseEvent(ev)
  }

  function close() {
    if (closed) return
    closed = true
    if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort)
    abortController.abort()
    if (batchFlushTimer !== null) clearTimeout(batchFlushTimer)
    if (eoseGraceTimer !== null) clearTimeout(eoseGraceTimer)
    if (engagementTimer !== null) clearTimeout(engagementTimer)
    if (fallbackLoadingTimer !== null) clearTimeout(fallbackLoadingTimer)
    batchBuffer.length = 0
    pendingHydrateIds.clear()
    for (const h of handles) {
      try {
        h.close()
      } catch {
        // ignore handle close error
      }
    }
    handles.length = 0
  }

  if (totalLiveRelays === 0 && oneShotPlanByRelay.size === 0) {
    finishInitialLoad()
    return { close }
  }

  fallbackLoadingTimer = setTimeout(finishInitialLoad, FEED_LOADING_FALLBACK_MS)

  // 1. Open per-relay live subscriptions (each relay gets ONLY its assigned author filters)
  for (const [relayUrl, filters] of livePlanByRelay) {
    const startedAt = Date.now()
    let relayFiltersDone = 0

    for (const filter of filters) {
      const handle = pool.subscribeVerified([relayUrl], filter, {
        onevent: (ev) => handleIncoming(ev as Event, relayUrl, 'live'),
        oneose: () => {
          if (closed) return
          relayFiltersDone++
          if (relayFiltersDone === filters.length) {
            health.recordSuccess(relayUrl, Date.now() - startedAt)
            completedRelays++
            if (completedRelays >= totalLiveRelays) {
              finishInitialLoad()
            } else if (completedRelays >= eoseQuorum && eoseGraceTimer === null) {
              eoseGraceTimer = setTimeout(finishInitialLoad, OUTBOX_EOSE_GRACE_MS)
            }
          }
        },
      })
      handles.push(handle)
    }
  }

  // 2. Run per-relay one-shot tasks (overflow chunks or delta catch-up), concurrency 2
  const oneShotEntries = Array.from(oneShotPlanByRelay.entries())
  if (oneShotEntries.length > 0) {
    let idx = 0
    const runWorker = async () => {
      while (idx < oneShotEntries.length && !closed) {
        const [relayUrl, filters] = oneShotEntries[idx++]
        const startedAt = Date.now()
        try {
          await pool.queryFast([relayUrl], filters, {
            maxWaitMs: 3_000,
            eoseGraceMs: 400,
            signal: abortController.signal,
            onEvent: (ev) => handleIncoming(ev as Event, relayUrl, 'oneshot'),
          })
          health.recordSuccess(relayUrl, Date.now() - startedAt)
        } catch {
          health.recordFailure(relayUrl)
        }
      }
    }

    const oneShotPromise = Promise.all(
      Array.from({ length: Math.min(2, oneShotEntries.length) }, () => runWorker()),
    )

    if (totalLiveRelays === 0) {
      void oneShotPromise.then(() => finishInitialLoad())
    }
  }

  return { close }
}
