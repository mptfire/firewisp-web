import { verifyEvent, type Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { extractEventBlockHeight } from '../blockClock'
import { isValidHex64, sanitizeRelayUrl } from '../sanitize'
import { parseZapReceiptInfo } from '../store/nostrStoreHelpers'
import { isBlossomHexUrl, parseNoteContent } from './content'
import { extractMentionPubkeysFromContent } from './mentions'
import { isFeedContentRelay } from './outboxRouter'
import { nostrPool } from './pool'
import { normalizeSearchText, resolveDirectPubkey } from './profileSearch'
import { sanitizeOutboxRelayUrl } from './relayHealth'
import { isReplyNoteEvent, type SearchReplyFilter } from './searchHelpers'

export const ARCHIVE_SEARCH_KINDS = [1, 6, 16, 20, 21, 22, 1068, 1111, 6969] as const
// `wss://nostr.wine` was removed from the FRONT of this list: deep archive search
// scans full note history, but that relay's NIP-11 declares `payment_required: true`
// and `created_at_upper_limit: 300`, so unauthenticated clients can only ever see
// the last five minutes. It could never return archive results.
export const ARCHIVE_HISTORY_RELAYS = [
  'wss://relay.nostr.band',
  'wss://relay.damus.io',
  'wss://relay.ditto.pub',
  'wss://relay.primal.net',
] as const
export const DEFAULT_ARCHIVE_PAGE_LIMIT = 300
export const DEFAULT_ARCHIVE_MAX_PAGES = 60
const MAX_CACHED_ARCHIVES = 4
const HEX_64_RE = /^[0-9a-f]{64}$/i
const ARCHIVE_RELAY_CONCURRENCY = 3

/**
 * Merges the target author's NIP-65 write/outbox relays (and optional historical public archive
 * relays) ahead of the user's configured relays, strictly honoring `strictRelayOnly`.
 */
export function mergeAuthorArchiveRelays(options: {
  configuredRelays: readonly string[]
  authorWriteRelays?: readonly string[]
  includePublicArchives?: boolean
  strictRelayOnly?: boolean
  maxTotal?: number
}): {
  relays: string[]
  addedAuthorRelays: string[]
  addedPublicArchives: string[]
} {
  const cleanConfigured: string[] = []
  const configuredSeen = new Set<string>()
  for (const raw of options.configuredRelays) {
    const safe = sanitizeRelayUrl(raw)
    if (!safe || configuredSeen.has(safe)) continue
    configuredSeen.add(safe)
    cleanConfigured.push(safe)
  }

  if (options.strictRelayOnly) {
    return {
      relays: cleanConfigured,
      addedAuthorRelays: [],
      addedPublicArchives: [],
    }
  }

  const maxTotal = Math.max(1, options.maxTotal ?? 18)
  const sanitizedAuthor: string[] = []
  const authorSeen = new Set<string>()
  for (const raw of options.authorWriteRelays ?? []) {
    const safe = sanitizeOutboxRelayUrl(raw)
    if (!safe || !isFeedContentRelay(safe) || authorSeen.has(safe)) continue
    authorSeen.add(safe)
    sanitizedAuthor.push(safe)
    if (sanitizedAuthor.length >= 6) break
  }

  const relays: string[] = []
  const seen = new Set<string>()
  const addedAuthorRelays: string[] = []
  const addedPublicArchives: string[] = []

  const tryAdd = (url: string): boolean => {
    if (seen.has(url) || relays.length >= maxTotal) return false
    seen.add(url)
    relays.push(url)
    return true
  }

  for (const url of sanitizedAuthor) {
    if (tryAdd(url)) {
      addedAuthorRelays.push(url)
    }
  }

  for (const url of cleanConfigured) {
    tryAdd(url)
  }

  if (options.includePublicArchives) {
    for (const raw of ARCHIVE_HISTORY_RELAYS) {
      const safe = sanitizeOutboxRelayUrl(raw)
      if (!safe) continue
      if (tryAdd(safe)) {
        addedPublicArchives.push(safe)
      }
    }
  }

  return { relays, addedAuthorRelays, addedPublicArchives }
}

export type ArchiveSortMode = 'newest' | 'oldest' | 'popular' | 'most_zapped'
export type ArchiveMediaFilter = 'all' | 'photos' | 'videos' | 'media' | 'links'
export type ArchiveReplyFilter = SearchReplyFilter
export type ArchiveRepostFilter =
  | 'all'
  | 'original'
  | 'reposts'
  | 'reposted_by_others'
  | 'not_reposted'
export type ArchiveDateRange = 'any' | '24h' | '7d' | '30d' | '1y' | 'prev_year'
export type ArchiveScanRange = 'current_year' | 'last_2_years' | 'last_3_years' | 'all_history'

export interface ArchiveBoundsInterval {
  since: number | null
  until: number | null
}

export interface ArchiveQueryBounds {
  since?: number
  until?: number
  label: string
  isHistorical: boolean
}

const MONTH_SHORT_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const

const QUERY_DAY_PAD_SEC = 86_400

/**
 * Computes targeted relay `since`/`until` bounds directly from the Archive Date Window,
 * Year, and Month filters so picking e.g. `2023` queries 2023 directly instead of scanning
 * intermediate years first.
 */
export function computeArchiveQueryBounds(options: {
  dateRange: ArchiveDateRange
  year?: number | null
  month?: number | null
  nowSec?: number
}): ArchiveQueryBounds {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000)
  const currentYear = new Date(nowSec * 1000).getUTCFullYear()
  const year = options.year ?? null
  const month = options.month ?? null

  if (year !== null && Number.isInteger(year) && year >= 2009 && year <= 2100) {
    if (month !== null && Number.isInteger(month) && month >= 1 && month <= 12) {
      const since = Math.max(
        0,
        Math.floor(Date.UTC(year, month - 1, 1, 0, 0, 0) / 1000) - QUERY_DAY_PAD_SEC,
      )
      const endTs = Math.floor(Date.UTC(year, month, 1, 0, 0, 0) / 1000) + QUERY_DAY_PAD_SEC
      const until = endTs < nowSec ? endTs : undefined
      return {
        since,
        until,
        label: `${MONTH_SHORT_LABELS[month - 1]} ${year}`,
        isHistorical: year < currentYear,
      }
    }

    const since = Math.max(
      0,
      Math.floor(Date.UTC(year, 0, 1, 0, 0, 0) / 1000) - QUERY_DAY_PAD_SEC,
    )
    const endTs = Math.floor(Date.UTC(year + 1, 0, 1, 0, 0, 0) / 1000) + QUERY_DAY_PAD_SEC
    const until = year < currentYear && endTs < nowSec ? endTs : undefined
    return {
      since,
      until,
      label: String(year),
      isHistorical: year < currentYear,
    }
  }

  if (options.dateRange !== 'any' && options.dateRange !== 'prev_year') {
    const labelMap: Record<Exclude<ArchiveDateRange, 'any' | 'prev_year'>, string> = {
      '24h': 'past 24h',
      '7d': 'past 7d',
      '30d': 'past 30d',
      '1y': 'past 12 months',
    }
    return {
      since: Math.max(0, nowSec - ARCHIVE_DATE_SECONDS[options.dateRange] - 3600),
      until: undefined,
      label: labelMap[options.dateRange],
      isHistorical: options.dateRange === '1y',
    }
  }

  return {
    since: undefined,
    until: undefined,
    label: 'all history',
    isHistorical: true,
  }
}

export function isBoundsCovered(
  covered: readonly ArchiveBoundsInterval[],
  target: { since?: number; until?: number },
): boolean {
  const tSince = target.since ?? null
  const tUntil = target.until ?? null
  return covered.some((c) => {
    const sinceOk = c.since === null || (tSince !== null && c.since <= tSince)
    const untilOk = c.until === null || (tUntil !== null && c.until >= tUntil)
    return sinceOk && untilOk
  })
}

/**
 * Computes the Unix `since` horizon for an archive scan range, widening automatically
 * when an explicit older calendar `selectedYear` is chosen.
 */
export function computeArchiveScanSince(
  range: ArchiveScanRange,
  selectedYear?: number | null,
  nowSec = Math.floor(Date.now() / 1000),
): number | undefined {
  if (range === 'all_history') return undefined
  const currentYear = new Date(nowSec * 1000).getUTCFullYear()
  const rangeStartYear =
    range === 'current_year'
      ? currentYear
      : range === 'last_2_years'
        ? currentYear - 1
        : currentYear - 2
  const effectiveStartYear =
    selectedYear != null &&
    Number.isInteger(selectedYear) &&
    selectedYear >= 2009 &&
    selectedYear <= currentYear &&
    selectedYear < rangeStartYear
      ? selectedYear
      : rangeStartYear
  return Math.floor(Date.UTC(effectiveStartYear, 0, 1, 0, 0, 0) / 1000)
}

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
  activeRelays?: string[]
  completedRelays?: number
  totalRelays?: number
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
  coveredBounds?: ArchiveBoundsInterval[]
  authorOutboxRelays?: string[]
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

const ARCHIVE_DATE_SECONDS: Record<
  Exclude<ArchiveDateRange, 'any' | 'prev_year'>,
  number
> = {
  '24h': 86_400,
  '7d': 7 * 86_400,
  '30d': 30 * 86_400,
  '1y': 365 * 86_400,
}

export interface BlockHeightRange {
  min: number | null
  max: number | null
}

const MAX_VALID_BLOCK_HEIGHT = 99_999_999

function parseSingleBlockHeight(raw: string): number | null {
  const cleaned = raw.replace(/[\s,]+/g, '')
  if (!/^\d{1,8}$/.test(cleaned)) return null
  const n = Number.parseInt(cleaned, 10)
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_VALID_BLOCK_HEIGHT) return null
  return n
}

/**
 * Parses an exact Bitcoin block height (`840000`, `840,000`), inclusive range (`840000-880000` /
 * `840000..880000`), or open bound (`840000+`, `>=840000`, `<=880000`, `-880000`).
 */
export function parseBlockHeightFilter(raw: string): BlockHeightRange | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const exact = parseSingleBlockHeight(trimmed)
  if (exact !== null) {
    return { min: exact, max: exact }
  }

  const gteMatch = /^(?:>=|>)\s*(.+)$/.exec(trimmed)
  if (gteMatch) {
    const val = parseSingleBlockHeight(gteMatch[1])
    if (val === null) return null
    return { min: trimmed.startsWith('>=') ? val : val + 1, max: null }
  }

  const plusMatch = /^(.+?)\s*\+$/.exec(trimmed)
  if (plusMatch) {
    const val = parseSingleBlockHeight(plusMatch[1])
    return val === null ? null : { min: val, max: null }
  }

  const lteMatch = /^(?:<=|<)\s*(.+)$/.exec(trimmed)
  if (lteMatch) {
    const val = parseSingleBlockHeight(lteMatch[1])
    if (val === null) return null
    return { min: null, max: trimmed.startsWith('<=') ? val : Math.max(0, val - 1) }
  }

  const rangeMatch = /^([^.\-]*?)\s*(?:\.\.|-)\s*([^.\-]*?)$/.exec(trimmed)
  if (rangeMatch) {
    const leftRaw = rangeMatch[1].trim()
    const rightRaw = rangeMatch[2].trim()
    if (!leftRaw && !rightRaw) return null
    const min = leftRaw ? parseSingleBlockHeight(leftRaw) : null
    const max = rightRaw ? parseSingleBlockHeight(rightRaw) : null
    if (leftRaw && min === null) return null
    if (rightRaw && max === null) return null
    if (min !== null && max !== null && min > max) {
      return { min: max, max: min }
    }
    return { min, max }
  }

  return null
}

// Known mainnet Bitcoin anchor points [height, unixTimestampSec]
const BITCOIN_BLOCK_ANCHORS: ReadonlyArray<readonly [number, number]> = [
  [0, 1_231_006_505],       // 2009-01-03
  [630_000, 1_589_225_023], // 2020-05-11 halving
  [700_000, 1_631_328_916], // 2021-09-11
  [770_000, 1_672_580_000], // 2023-01-01
  [800_000, 1_690_177_200], // 2023-07-24
  [840_000, 1_713_571_767], // 2024-04-20 halving
  [880_000, 1_737_313_200], // 2025-01-19
  [900_000, 1_749_132_000], // 2025-06-05
]

/** Estimates approximate Bitcoin mainnet block height for a Unix timestamp when an event lacks a `blockheight` tag. */
export function estimateBlockHeightFromTimestamp(createdAtSec: number): number {
  if (!Number.isFinite(createdAtSec)) return 0
  if (createdAtSec <= BITCOIN_BLOCK_ANCHORS[0][1]) return 0

  for (let i = 1; i < BITCOIN_BLOCK_ANCHORS.length; i++) {
    const [h0, t0] = BITCOIN_BLOCK_ANCHORS[i - 1]
    const [h1, t1] = BITCOIN_BLOCK_ANCHORS[i]
    if (createdAtSec <= t1) {
      const ratio = (createdAtSec - t0) / (t1 - t0)
      return Math.max(0, Math.round(h0 + ratio * (h1 - h0)))
    }
  }

  const [lastH, lastT] = BITCOIN_BLOCK_ANCHORS[BITCOIN_BLOCK_ANCHORS.length - 1]
  return Math.max(0, Math.round(lastH + (createdAtSec - lastT) / 600))
}

/** Returns unique calendar years present in scanned archive events, sorted newest first. */
export function extractArchiveYears(events: readonly Event[]): number[] {
  const years = new Set<number>()
  for (const ev of events) {
    if (!ev || !Number.isFinite(ev.created_at)) continue
    const y = new Date(ev.created_at * 1000).getFullYear()
    if (y >= 2009 && y <= 2100) years.add(y)
  }
  return [...years].sort((a, b) => b - a)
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
  initialEvents?: readonly Event[]
  mergeWithExisting?: boolean
  since?: number
  startUntil?: number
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
  let until: number | undefined = options.startUntil
  let oldestCreatedAt: number | null = null
  if (options.initialEvents && options.initialEvents.length > 0) {
    for (const ev of options.initialEvents) {
      if (!ev || ev.pubkey.toLowerCase() !== cleanPk) continue
      byId.set(ev.id, ev)
      if (oldestCreatedAt === null || ev.created_at < oldestCreatedAt) {
        oldestCreatedAt = ev.created_at
      }
    }
    if (!options.mergeWithExisting && until === undefined && oldestCreatedAt !== null) {
      until = Math.max(0, oldestCreatedAt - 1)
    }
  }
  let totalPages = 0
  let hitMaxPages = false
  let cancelled = false
  let relayCursor = 0
  const activeRelaySet = new Set<string>()
  let completedRelays = 0

  const runRelayWorker = async () => {
    while (relayCursor < cleanRelays.length) {
      if (options.signal?.aborted) {
        cancelled = true
        return
      }
      const relayUrl = cleanRelays[relayCursor++]
      const relaySeenIds = new Set<string>()
      let relayUntil: number | undefined = until
      let relayReachedEnd = false
      let relayErrored = false

      activeRelaySet.add(relayUrl)
      try {
        for (let page = 1; page <= maxPages; page++) {
          if (options.signal?.aborted) {
            cancelled = true
            return
          }

          const filter: Filter = {
            authors: [cleanPk],
            kinds: [...ARCHIVE_SEARCH_KINDS],
            limit: pageLimit,
            ...(options.since !== undefined ? { since: options.since } : {}),
            ...(relayUntil !== undefined ? { until: relayUntil } : {}),
          }

          let batch: Event[]
          try {
            batch = await queryFn([relayUrl], filter, pageTimeoutMs)
          } catch {
            relayErrored = true
            break
          }
          if (options.signal?.aborted) {
            cancelled = true
            return
          }

          totalPages++
          let relayNewCount = 0
          let minBatchCreatedAt = Infinity

          for (const ev of batch) {
            if (!ev || ev.pubkey.toLowerCase() !== cleanPk) continue
            if (ev.created_at < minBatchCreatedAt) {
              minBatchCreatedAt = ev.created_at
            }
            if (!relaySeenIds.has(ev.id)) {
              relaySeenIds.add(ev.id)
              relayNewCount++
            }
            if (!byId.has(ev.id)) {
              byId.set(ev.id, ev)
            }
          }

          if (Number.isFinite(minBatchCreatedAt)) {
            oldestCreatedAt =
              oldestCreatedAt === null
                ? minBatchCreatedAt
                : Math.min(oldestCreatedAt, minBatchCreatedAt)
          }

          const sortedSoFar = [...byId.values()].sort((a, b) => b.created_at - a.created_at)
          const progress: ArchiveScanProgress = {
            phase: 'scanning',
            pages: totalPages,
            scanned: sortedSoFar.length,
            oldestCreatedAt,
            relaysUsed: cleanRelays,
            activeRelays: [...activeRelaySet],
            completedRelays,
            totalRelays: cleanRelays.length,
          }
          options.onProgress?.(progress)
          options.onBatch?.(sortedSoFar, progress)

          if (batch.length === 0) {
            relayReachedEnd = true
            break
          }
          if (
            relayNewCount === 0 &&
            (!Number.isFinite(minBatchCreatedAt) ||
              (relayUntil !== undefined && minBatchCreatedAt >= relayUntil))
          ) {
            relayReachedEnd = true
            break
          }
          if (options.since !== undefined && minBatchCreatedAt <= options.since) {
            relayReachedEnd = true
            break
          }
          if (!Number.isFinite(minBatchCreatedAt) || minBatchCreatedAt <= 1) {
            relayReachedEnd = true
            break
          }

          relayUntil = minBatchCreatedAt - 1
        }
      } finally {
        activeRelaySet.delete(relayUrl)
        completedRelays++
      }

      if (!relayReachedEnd && !relayErrored && !options.signal?.aborted) {
        hitMaxPages = true
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(ARCHIVE_RELAY_CONCURRENCY, cleanRelays.length) },
      () => runRelayWorker(),
    ),
  )

  if (options.signal?.aborted) {
    cancelled = true
  }
  const reachedEnd = options.since === undefined && !cancelled && !hitMaxPages

  const sortedEvents = [...byId.values()].sort((a, b) => b.created_at - a.created_at)
  options.onProgress?.({
    phase: cancelled ? 'cancelled' : 'done',
    pages: totalPages,
    scanned: sortedEvents.length,
    oldestCreatedAt,
    relaysUsed: cleanRelays,
    activeRelays: [],
    completedRelays,
    totalRelays: cleanRelays.length,
  })

  return {
    events: sortedEvents,
    pages: totalPages,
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
  replyFilter?: ArchiveReplyFilter
  dateRange: ArchiveDateRange
  year?: number | null
  month?: number | null
  blockHeightFilter?: string
  estimateUntaggedBlocks?: boolean
  personFilter?: string
  profiles?: Readonly<Record<string, { name?: string; display_name?: string; nip05?: string }>>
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
    replyFilter = 'all',
    dateRange,
    year = null,
    month = null,
    blockHeightFilter = '',
    estimateUntaggedBlocks = false,
    personFilter = '',
    profiles = {},
    storeEvents = {},
    engagement,
    storeEngagement,
    nowSec = Math.floor(Date.now() / 1000),
  } = options

  const rollingDateRange = dateRange !== 'any' && dateRange !== 'prev_year' ? dateRange : null
  const minCreatedAt = rollingDateRange ? nowSec - ARCHIVE_DATE_SECONDS[rollingDateRange] : 0
  const prevCalendarYear =
    dateRange === 'prev_year' ? new Date(nowSec * 1000).getFullYear() - 1 : null
  const parsedBlockRange = blockHeightFilter.trim()
    ? parseBlockHeightFilter(blockHeightFilter)
    : null

  const trimmedPerson = personFilter.trim().replace(/^nostr:/i, '')
  const directPersonPk = trimmedPerson ? resolveDirectPubkey(trimmedPerson) : null
  const personNeedle = normalizeSearchText(trimmedPerson.replace(/^@+/, ''))

  const filtered: FilteredArchiveItem[] = []

  for (const rawEv of events) {
    const resolved = resolveArchiveDisplayEvent(rawEv, storeEvents)
    if (minCreatedAt > 0 && resolved.sortCreatedAt < minCreatedAt) continue
    if (prevCalendarYear !== null) {
      if (new Date(resolved.sortCreatedAt * 1000).getFullYear() !== prevCalendarYear) continue
    }
    if (year !== null || month !== null) {
      const dt = new Date(resolved.sortCreatedAt * 1000)
      if (year !== null && dt.getFullYear() !== year) continue
      if (month !== null && dt.getMonth() + 1 !== month) continue
    }
    if (parsedBlockRange) {
      const targetForBlock = resolved.displayEvent ?? resolved.rawEvent
      const taggedHeight =
        extractEventBlockHeight(resolved.rawEvent) ?? extractEventBlockHeight(targetForBlock)
      const effectiveHeight =
        taggedHeight !== null
          ? taggedHeight
          : estimateUntaggedBlocks
            ? estimateBlockHeightFromTimestamp(resolved.sortCreatedAt)
            : null
      if (effectiveHeight === null) continue
      if (parsedBlockRange.min !== null && effectiveHeight < parsedBlockRange.min) continue
      if (parsedBlockRange.max !== null && effectiveHeight > parsedBlockRange.max) continue
    }
    if (personNeedle) {
      const involved = new Set<string>()
      const addInvolved = (rawPk: string | undefined) => {
        if (!rawPk) return
        const clean = rawPk.trim().toLowerCase()
        if (HEX_64_RE.test(clean)) involved.add(clean)
      }
      addInvolved(resolved.rawEvent.pubkey)
      if (resolved.displayEvent) addInvolved(resolved.displayEvent.pubkey)
      for (const tag of resolved.rawEvent.tags) {
        if (tag[0] === 'p' && tag[1]) addInvolved(tag[1])
      }
      if (resolved.displayEvent) {
        for (const tag of resolved.displayEvent.tags) {
          if (tag[0] === 'p' && tag[1]) addInvolved(tag[1])
        }
      }
      const targetContent = (resolved.displayEvent ?? resolved.rawEvent).content || ''
      for (const pk of extractMentionPubkeysFromContent(targetContent)) {
        addInvolved(pk)
      }

      if (directPersonPk) {
        if (!involved.has(directPersonPk)) continue
      } else {
        let matchedNameOrHandle = false
        for (const pk of involved) {
          const prof = profiles[pk]
          const haystack = normalizeSearchText(
            `${prof?.display_name || ''} ${prof?.name || ''} ${prof?.nip05 || ''} ${pk}`,
          )
          if (haystack.includes(personNeedle)) {
            matchedNameOrHandle = true
            break
          }
        }
        if (!matchedNameOrHandle) continue
      }
    }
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
        const hasBlossomMediaLink = parsed.segments.some(
          (s) => s.type === 'link' && isBlossomHexUrl(s.url),
        )
        if (
          parsed.media.length === 0 &&
          parsed.youtube.length === 0 &&
          parsed.songLinks.length === 0 &&
          !hasBlossomMediaLink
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

    if (replyFilter !== 'all') {
      const isReply = !resolved.isRepost && isReplyNoteEvent(resolved.rawEvent)
      if (replyFilter === 'notes_only' && isReply) continue
      if (replyFilter === 'replies_only' && !isReply) continue
    }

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

/** Exports filtered archive items as raw signed Nostr events in JSON Lines format (`.jsonl`). */
export function exportArchiveAsJsonl(items: readonly FilteredArchiveItem[]): string {
  return items.map((item) => JSON.stringify(item.rawEvent)).join('\n')
}

/** Exports filtered archive items as human-readable UTF-8 text (`.txt`). */
export function exportArchiveAsText(items: readonly FilteredArchiveItem[]): string {
  return items
    .map((item) => {
      const target = item.displayEvent ?? item.rawEvent
      const iso = new Date(item.sortCreatedAt * 1000).toISOString()
      const blockHeight =
        extractEventBlockHeight(item.rawEvent) ?? extractEventBlockHeight(target)
      const headerParts = [iso]
      if (blockHeight !== null) headerParts.push(`Block #${blockHeight}`)
      if (item.isRepost) headerParts.push('[Repost]')
      const statsParts: string[] = []
      if (item.zapSats > 0) statsParts.push(`${item.zapSats.toLocaleString()} sats`)
      if (item.reactions > 0) statsParts.push(`${item.reactions} reactions`)
      if (item.reposts > 0) statsParts.push(`${item.reposts} reposts`)
      if (statsParts.length > 0) headerParts.push(`(${statsParts.join(', ')})`)
      return `${headerParts.join(' · ')}\n${(target.content || '').trim()}\n---`
    })
    .join('\n')
}

/** Builds a clean download filename incorporating active archive filters. */
export function buildArchiveExportFilename(
  ext: 'jsonl' | 'txt',
  opts?: {
    query?: string
    year?: string
    month?: string
    blockHeight?: string
    person?: string
  },
): string {
  const parts = ['firewisp-archive']
  if (opts?.year) {
    parts.push(opts.year)
    if (opts.month) parts.push(opts.month.padStart(2, '0'))
  } else if (opts?.month) {
    parts.push(`m${opts.month.padStart(2, '0')}`)
  }
  const blockSlug = opts?.blockHeight?.trim().replace(/[^0-9a-z+-]+/gi, '_')
  if (blockSlug) parts.push(`blk-${blockSlug}`)
  const personSlug = opts?.person
    ?.trim()
    .replace(/^nostr:/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 16)
  if (personSlug) parts.push(personSlug)
  const querySlug = opts?.query
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
  if (querySlug) parts.push(querySlug)
  return `${parts.join('-')}.${ext}`
}
