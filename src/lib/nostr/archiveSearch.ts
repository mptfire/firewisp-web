import type { Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { isValidHex64, sanitizeRelayUrl } from '../sanitize'
import { nostrPool } from './pool'

export const ARCHIVE_SEARCH_KINDS = [1, 20, 1111, 6969] as const
export const DEFAULT_ARCHIVE_PAGE_LIMIT = 300
export const DEFAULT_ARCHIVE_MAX_PAGES = 60
const MAX_CACHED_ARCHIVES = 4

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

/**
 * Performs multi-word AND keyword and `#hashtag` matching across scanned archive events.
 */
export function matchArchiveNotes(events: readonly Event[], rawQuery: string): Event[] {
  const trimmed = rawQuery.trim()
  if (!trimmed) {
    return [...events].sort((a, b) => b.created_at - a.created_at)
  }

  const tokens = trimmed
    .split(/\s+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)

  if (tokens.length === 0) {
    return [...events].sort((a, b) => b.created_at - a.created_at)
  }

  const matched = events.filter((ev) => {
    const contentLower = (ev.content || '').toLowerCase()
    const contentNoUrls = (ev.content || '').replace(/https?:\/\/\S+/gi, ' ')
    const tTags = new Set<string>()
    const tList: string[] = []

    for (const tag of ev.tags) {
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
  })

  matched.sort((a, b) => b.created_at - a.created_at)
  return matched
}
