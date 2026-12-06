import { verifyEvent, type Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { isValidHex64, sanitizeRelayUrl } from '../sanitize'
import { parseZapReceiptInfo } from '../store/nostrStoreHelpers'
import { parseNoteContent } from './content'
import { nostrPool } from './pool'

export const ARCHIVE_SEARCH_KINDS = [1, 6, 16, 20, 1111, 6969] as const
export const DEFAULT_ARCHIVE_PAGE_LIMIT = 300
export const DEFAULT_ARCHIVE_MAX_PAGES = 60
const MAX_CACHED_ARCHIVES = 4
const HEX_64_RE = /^[0-9a-f]{64}$/i

export type ArchiveSortMode = 'newest' | 'oldest' | 'popular' | 'most_zapped'
export type ArchiveMediaFilter = 'all' | 'photos' | 'videos' | 'media' | 'links'
export type ArchiveRepostFilter =
  | 'all'
  | 'original'
  | 'reposts'
  | 'reposted_by_others'
  | 'not_reposted'
export type ArchiveDateRange = 'any' | '24h' | '7d' | '30d' | '1y'

export interface ArchiveEngagementStats {
  zapSatsById: Record<string, number>
  reactionsById: Record<string, number>
  repostsById: Record<string, number>
  repliesById: Record<string, number>
}

export interface ResolvedArchiveItem {
  rawEvent: Event
  displayEvent: Event | null
  targetEventId: string
  isRepost: boolean
  repostedBy?: string
  sortCreatedAt: number
}

export interface FilteredArchiveItem extends ResolvedArchiveItem {
  zapSats: number
  reactions: number
  reposts: number
  replies: number
  popularityScore: number
}

export interface ArchiveScanProgress {
  phase: 'scanning' | 'done' | 'cancelled'
  pages: number
  scanned: number
  oldestCreatedAt: number | null
  relaysUsed: string[]
}

export interface ArchiveScanResult {
  events: Event[]
  pages: number
  oldestCreatedAt: number | null
  reachedEnd: boolean
  cancelled: boolean
  relaysUsed: string[]
}

export interface CachedArchiveSnapshot {
  authorPubkey: string
  relayKey: string
  events: Event[]
  oldestCreatedAt: number | null
  reachedEnd: boolean
  scannedAt: number
  engagement?: ArchiveEngagementStats | null
}

export function createEmptyArchiveEngagement(): ArchiveEngagementStats {
  return {
    zapSatsById: {},
    reactionsById: {},
    repostsById: {},
    repliesById: {},
  }
}

const ARCHIVE_DATE_SECONDS: Record<Exclude<ArchiveDateRange, 'any'>, number> = {
  '24h': 86_400,
  '7d': 7 * 86_400,
  '30d': 30 * 86_400,
  '1y': 365 * 86_400,
}

const archiveCache = new Map<string, CachedArchiveSnapshot>()

export function makeArchiveCacheKey(authorPubkey: string, relayKey: string): string {
  return `${authorPubkey.trim().toLowerCase()}|${relayKey.trim().toLowerCase()}`
}

export function getCachedArchive(
  authorPubkey: string,
  relayKey: string,
): CachedArchiveSnapshot | null {
  const key = makeArchiveCacheKey(authorPubkey, relayKey)
  const hit = archiveCache.get(key)
  if (!hit) return null
  archiveCache.delete(key)
  archiveCache.set(key, hit)
  return hit
}

export function setCachedArchive(snapshot: CachedArchiveSnapshot): void {
  const key = makeArchiveCacheKey(snapshot.authorPubkey, snapshot.relayKey)
  if (archiveCache.has(key)) archiveCache.delete(key)
  archiveCache.set(key, snapshot)
  if (archiveCache.size > MAX_CACHED_ARCHIVES) {
    const oldest = archiveCache.keys().next().value
    if (oldest !== undefined) archiveCache.delete(oldest)
  }
}

export function clearArchiveCache(): void {
  archiveCache.clear()
}

/**
 * Unwraps embedded `kind: 6` / `kind: 16` reposts fail-closed via signature verification,
 * falling back to `storeEvents` when the repost content is empty.
 */
export function resolveArchiveDisplayEvent(
  ev: Event,
  storeEvents: Readonly<Record<string, Event>> = {},
): ResolvedArchiveItem {
  if (ev.kind !== 6 && ev.kind !== 16) {
    return {
      rawEvent: ev,
      displayEvent: ev,
      targetEventId: ev.id,
      isRepost: false,
      sortCreatedAt: ev.created_at,
    }
  }

  let displayEvent: Event | null = null
  const targetIdTag = ev.tags.find((t) => t[0] === 'e' && t[1])?.[1]
  const rawContent = (ev.content || '').trim()

  if (rawContent.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawContent) as Partial<Event>
      if (
        parsed &&
        typeof parsed.id === 'string' &&
        typeof parsed.pubkey === 'string' &&
        typeof parsed.created_at === 'number' &&
        typeof parsed.kind === 'number' &&
        Array.isArray(parsed.tags) &&
        typeof parsed.content === 'string' &&
        typeof parsed.sig === 'string' &&
        verifyEvent(parsed as Event)
      ) {
        displayEvent = parsed as Event
      }
    } catch {
      // ignore invalid JSON in repost content
    }
  }

  if (!displayEvent && targetIdTag && storeEvents[targetIdTag]) {
    displayEvent = storeEvents[targetIdTag]
  }

  return {
    rawEvent: ev,
    displayEvent,
    targetEventId: displayEvent?.id || targetIdTag || ev.id,
    isRepost: true,
    repostedBy: ev.pubkey,
    sortCreatedAt: ev.created_at,
  }
}

/**
 * Paginates an author's full note history backward via `until` on one or more relays
 * (including local archival relays without NIP-50 full-text search support).
 */
export async function scanAuthorArchive(options: {
  authorPubkey: string
  relays: readonly string[]
  pageLimit?: number
  maxPages?: number
  pageTimeoutMs?: number
  signal?: AbortSignal
  queryFn?: (relays: string[], filter: Filter, timeoutMs?: number) => Promise<Event[]>
  onProgress?: (progress: ArchiveScanProgress) => void
  onBatch?: (eventsSoFar: Event[], progress: ArchiveScanProgress) => void
}): Promise<ArchiveScanResult> {
  if (!isValidHex64(options.authorPubkey)) {
    throw new Error('Invalid author public key')
  }
  const cleanPk = options.authorPubkey.trim().toLowerCase()

  const cleanRelays: string[] = []
  const relaySeen = new Set<string>()
  for (const raw of options.relays) {
    const safe = sanitizeRelayUrl(raw)
    if (!safe || relaySeen.has(safe)) continue
    relaySeen.add(safe)
    cleanRelays.push(safe)
  }
  if (cleanRelays.length === 0) {
    throw new Error('No valid relay selected for archive scan')
  }

  const pageLimit = Math.max(50, Math.min(500, options.pageLimit ?? DEFAULT_ARCHIVE_PAGE_LIMIT))
  const maxPages = Math.max(1, options.maxPages ?? DEFAULT_ARCHIVE_MAX_PAGES)
  const pageTimeoutMs = options.pageTimeoutMs ?? 6_500
  const queryFn =
    options.queryFn ?? ((relays, filter, timeoutMs) => nostrPool.query(relays, filter, timeoutMs))

  const byId = new Map<string, Event>()
  let until: number | undefined
  let oldestCreatedAt: number | null = null
  let pages = 0
  let reachedEnd = false
  let cancelled = false

  for (let page = 1; page <= maxPages; page++) {
    if (options.signal?.aborted) {
      cancelled = true
      break
    }

    const filter: Filter = {
      authors: [cleanPk],
      kinds: [...ARCHIVE_SEARCH_KINDS],
      limit: pageLimit,
      ...(until !== undefined ? { until } : {}),
    }

    const batch = await queryFn(cleanRelays, filter, pageTimeoutMs)
    if (options.signal?.aborted) {
      cancelled = true
      break
    }

    pages = page
    let addedThisPage = 0
    let minBatchCreatedAt = Infinity

    for (const ev of batch) {
      if (!ev || ev.pubkey.toLowerCase() !== cleanPk) continue
      if (ev.created_at < minBatchCreatedAt) {
        minBatchCreatedAt = ev.created_at
      }
      if (!byId.has(ev.id)) {
        byId.set(ev.id, ev)
        addedThisPage++
      }
    }

    if (Number.isFinite(minBatchCreatedAt)) {
      oldestCreatedAt =
        oldestCreatedAt === null ? minBatchCreatedAt : Math.min(oldestCreatedAt, minBatchCreatedAt)
    }

    const sortedSoFar = [...byId.values()].sort((a, b) => b.created_at - a.created_at)
    const progress: ArchiveScanProgress = {
      phase: 'scanning',
      pages,
      scanned: sortedSoFar.length,
      oldestCreatedAt,
      relaysUsed: cleanRelays,
    }
    options.onProgress?.(progress)
    options.onBatch?.(sortedSoFar, progress)

    if (batch.length === 0) {
      reachedEnd = true
      break
    }
    if (
      addedThisPage === 0 &&
      (minBatchCreatedAt === Infinity || (until !== undefined && minBatchCreatedAt >= until))
    ) {
      reachedEnd = true
      break
    }
    if (!Number.isFinite(minBatchCreatedAt) || minBatchCreatedAt <= 1) {
      reachedEnd = true
      break
    }

    until = minBatchCreatedAt - 1
  }

  const sortedEvents = [...byId.values()].sort((a, b) => b.created_at - a.created_at)
  options.onProgress?.({
    phase: cancelled ? 'cancelled' : 'done',
    pages,
    scanned: sortedEvents.length,
    oldestCreatedAt,
    relaysUsed: cleanRelays,
  })

  return {
    events: sortedEvents,
    pages,
    oldestCreatedAt,
    reachedEnd,
    cancelled,
    relaysUsed: cleanRelays,
  }
}

export function matchArchiveItem(item: ResolvedArchiveItem, rawQuery: string): boolean {
  const trimmed = rawQuery.trim()
  if (!trimmed) return true

  const tokens = trimmed
    .split(/\s+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)

  if (tokens.length === 0) return true

  const target = item.displayEvent ?? item.rawEvent
  const contentLower = (target.content || '').toLowerCase()
  const contentNoUrls = (target.content || '').replace(/https?:\/\/\S+/gi, ' ')
  const tTags = new Set<string>()
  const tList: string[] = []

  for (const tag of target.tags) {
    if (tag[0] === 't' && tag[1]) {
      const clean = tag[1].trim().toLowerCase().replace(/^#/, '')
      if (clean) {
        tTags.add(clean)
        tList.push(clean)
      }
    }
  }

  for (const token of tokens) {
    if (token.startsWith('#') && token.length > 1) {
      const tag = token.slice(1)
      const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const inlineRe = new RegExp(`(^|[^a-z0-9_])#${escaped}(?![a-z0-9_])`, 'i')
      if (!tTags.has(tag) && !inlineRe.test(contentNoUrls)) {
        return false
      }
    } else {
      const matchesContent = contentLower.includes(token)
      const matchesTag = tList.some((t) => t.includes(token))
      if (!matchesContent && !matchesTag) {
        return false
      }
    }
  }

  return true
}

/**
 * Performs multi-word AND keyword and `#hashtag` matching across scanned archive events.
 */
export function matchArchiveNotes(events: readonly Event[], rawQuery: string): Event[] {
  const matched = events.filter((ev) =>
    matchArchiveItem(
      {
        rawEvent: ev,
        displayEvent: ev,
        targetEventId: ev.id,
        isRepost: ev.kind === 6 || ev.kind === 16,
        sortCreatedAt: ev.created_at,
      },
      rawQuery,
    ),
  )
  matched.sort((a, b) => b.created_at - a.created_at)
  return matched
}

/**
 * Filters and sorts scanned archive items by keyword, date window, photo/video/web links,
 * repost mode, and chronological or engagement/zap ranking.
 */
export function filterAndSortArchiveItems(options: {
  events: readonly Event[]
  query: string
  sortMode: ArchiveSortMode
  mediaFilter: ArchiveMediaFilter
  repostFilter: ArchiveRepostFilter
  dateRange: ArchiveDateRange
  storeEvents?: Readonly<Record<string, Event>>
  engagement?: ArchiveEngagementStats | null
  storeEngagement?: {
    zapTotalsSats: Readonly<Record<string, number>>
    reactionCounts: Readonly<Record<string, number>>
    repostCounts: Readonly<Record<string, number>>
    replyCounts: Readonly<Record<string, number>>
    quoteCounts: Readonly<Record<string, number>>
  }
  nowSec?: number
}): FilteredArchiveItem[] {
  const {
    events,
    query,
    sortMode,
    mediaFilter,
    repostFilter,
    dateRange,
    storeEvents = {},
    engagement,
    storeEngagement,
    nowSec = Math.floor(Date.now() / 1000),
  } = options

  const minCreatedAt =
    dateRange !== 'any' ? nowSec - ARCHIVE_DATE_SECONDS[dateRange] : 0

  const filtered: FilteredArchiveItem[] = []

  for (const rawEv of events) {
    const resolved = resolveArchiveDisplayEvent(rawEv, storeEvents)
    if (minCreatedAt > 0 && resolved.sortCreatedAt < minCreatedAt) continue
    if (!matchArchiveItem(resolved, query)) continue

    const target = resolved.displayEvent ?? resolved.rawEvent
    if (mediaFilter !== 'all') {
      const parsed = parseNoteContent(target)
      if (mediaFilter === 'photos') {
        if (!parsed.media.some((m) => m.kind === 'image')) continue
      } else if (mediaFilter === 'videos') {
        if (!parsed.media.some((m) => m.kind === 'video') && parsed.youtube.length === 0) {
          continue
        }
      } else if (mediaFilter === 'media') {
        if (
          parsed.media.length === 0 &&
          parsed.youtube.length === 0 &&
          parsed.songLinks.length === 0
        ) {
          continue
        }
      } else if (mediaFilter === 'links') {
        if (!parsed.segments.some((s) => s.type === 'link')) continue
      }
    }

    const statsId = resolved.displayEvent?.id || resolved.targetEventId
    const zapSats = Math.max(
      engagement?.zapSatsById[statsId] || 0,
      storeEngagement?.zapTotalsSats[statsId] || 0,
    )
    const reactions = Math.max(
      engagement?.reactionsById[statsId] || 0,
      storeEngagement?.reactionCounts[statsId] || 0,
    )
    const reposts = Math.max(
      engagement?.repostsById[statsId] || 0,
      storeEngagement?.repostCounts[statsId] || 0,
    )
    const replies = Math.max(
      engagement?.repliesById[statsId] || 0,
      storeEngagement?.replyCounts[statsId] || 0,
    )
    const quotes = storeEngagement?.quoteCounts[statsId] || 0
    const popularityScore =
      zapSats * 2 + reactions * 5 + reposts * 8 + replies * 6 + quotes * 8

    if (repostFilter === 'original' && resolved.isRepost) continue
    if (repostFilter === 'reposts' && !resolved.isRepost) continue
    if (repostFilter === 'reposted_by_others' && (resolved.isRepost || reposts === 0)) continue
    if (repostFilter === 'not_reposted' && (resolved.isRepost || reposts > 0)) continue

    filtered.push({
      ...resolved,
      zapSats,
      reactions,
      reposts,
      replies,
      popularityScore,
    })
  }

  filtered.sort((a, b) => {
    if (sortMode === 'oldest') {
      return a.sortCreatedAt - b.sortCreatedAt
    }
    if (sortMode === 'most_zapped') {
      return b.zapSats - a.zapSats || b.sortCreatedAt - a.sortCreatedAt
    }
    if (sortMode === 'popular') {
      return b.popularityScore - a.popularityScore || b.sortCreatedAt - a.sortCreatedAt
    }
    return b.sortCreatedAt - a.sortCreatedAt
  })

  return filtered
}

/**
 * Fetches deduplicated zaps, reactions, reposts, and replies for scanned archive note IDs
 * in bounded chunks across the user's selected/configured relays.
 */
export async function fetchArchiveEngagement(options: {
  eventIds: readonly string[]
  relays: readonly string[]
  chunkSize?: number
  maxEvents?: number
  timeoutMs?: number
  signal?: AbortSignal
  queryFn?: (relays: string[], filter: Filter, timeoutMs?: number) => Promise<Event[]>
  onProgress?: (checked: number, total: number) => void
}): Promise<ArchiveEngagementStats> {
  const stats = createEmptyArchiveEngagement()

  const cleanRelays: string[] = []
  const relaySeen = new Set<string>()
  for (const raw of options.relays) {
    const safe = sanitizeRelayUrl(raw)
    if (!safe || relaySeen.has(safe)) continue
    relaySeen.add(safe)
    cleanRelays.push(safe)
  }
  if (cleanRelays.length === 0) return stats

  const maxEvents = Math.max(1, options.maxEvents ?? 800)
  const chunkSize = Math.max(10, Math.min(200, options.chunkSize ?? 80))
  const timeoutMs = options.timeoutMs ?? 5_000
  const queryFn =
    options.queryFn ?? ((relays, filter, t) => nostrPool.query(relays, filter, t))

  const cleanIds: string[] = []
  const idSeen = new Set<string>()
  for (const rawId of options.eventIds) {
    const clean = rawId.trim().toLowerCase()
    if (!HEX_64_RE.test(clean) || idSeen.has(clean)) continue
    idSeen.add(clean)
    cleanIds.push(clean)
    if (cleanIds.length >= maxEvents) break
  }

  if (cleanIds.length === 0) return stats

  const seenZapIds = new Set<string>()
  const seenReactionPairs = new Set<string>()
  const seenRepostPairs = new Set<string>()
  const seenReplyIds = new Set<string>()
  let checked = 0

  for (let i = 0; i < cleanIds.length; i += chunkSize) {
    if (options.signal?.aborted) break
    const chunk = cleanIds.slice(i, i + chunkSize)
    const chunkSet = new Set(chunk)

    const events = await queryFn(
      cleanRelays,
      {
        kinds: [1, 6, 7, 1111, 9735],
        '#e': chunk,
        limit: 500,
      },
      timeoutMs,
    )
    if (options.signal?.aborted) break

    for (const ev of events) {
      if (!ev || !Array.isArray(ev.tags)) continue
      const targets = [
        ...new Set(
          ev.tags
            .filter((t) => t[0] === 'e' && t[1] && chunkSet.has(t[1].toLowerCase()))
            .map((t) => t[1].toLowerCase()),
        ),
      ]
      if (targets.length === 0) continue

      const primaryTarget = targets[targets.length - 1]
      const actor = ev.pubkey.toLowerCase()

      if (ev.kind === 9735) {
        if (seenZapIds.has(ev.id)) continue
        seenZapIds.add(ev.id)
        const info = parseZapReceiptInfo(ev)
        if (info.sats > 0) {
          stats.zapSatsById[primaryTarget] = (stats.zapSatsById[primaryTarget] || 0) + info.sats
        }
      } else if (ev.kind === 7) {
        const pairKey = `${primaryTarget}:${actor}`
        if (seenReactionPairs.has(pairKey)) continue
        seenReactionPairs.add(pairKey)
        stats.reactionsById[primaryTarget] = (stats.reactionsById[primaryTarget] || 0) + 1
      } else if (ev.kind === 6 || ev.kind === 16) {
        const pairKey = `${primaryTarget}:${actor}`
        if (seenRepostPairs.has(pairKey)) continue
        seenRepostPairs.add(pairKey)
        stats.repostsById[primaryTarget] = (stats.repostsById[primaryTarget] || 0) + 1
      } else if (ev.kind === 1 || ev.kind === 1111) {
        if (seenReplyIds.has(ev.id)) continue
        seenReplyIds.add(ev.id)
        stats.repliesById[primaryTarget] = (stats.repliesById[primaryTarget] || 0) + 1
      }
    }

    checked = Math.min(cleanIds.length, i + chunk.length)
    options.onProgress?.(checked, cleanIds.length)
  }

  return stats
}
