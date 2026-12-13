import type { Event } from 'nostr-tools/pure'
import { isValidHex64 } from '../sanitize'
import { extractEventHashtags, parseNoteContent } from './content'
import type { LiveActivity } from './nip53'
import { resolveDirectPubkey } from './profileSearch'
import { sanitizeOutboxRelayUrl } from './relayHealth'

// `wss://relay.nostr.wine` was removed: the hostname has no DNS record at all, and
// the canonical `wss://nostr.wine` is a paid relay whose NIP-11 advertises
// `payment_required: true` plus `created_at_upper_limit: 300` — unauthenticated
// clients can only query the last five minutes, which cannot serve history search.
export const EXTRA_NIP50_SEARCH_RELAYS = [
  'wss://search.nos.today',
  'wss://antiprimal.net',
] as const

export const SEARCH_HISTORY_KEY = 'firewisp_search_history_v1'
export const MAX_SEARCH_HISTORY = 12

export type SearchDateRange = 'any' | '24h' | '7d' | '30d'
export type SearchMediaFilter = 'all' | 'media' | 'images' | 'videos'
export type SearchReplyFilter = 'all' | 'notes_only' | 'replies_only'
export type SearchSortMode = 'recent' | 'popular'

/** Returns true when an event is a NIP-10 reply (non-mention/non-quote `e` tag) or NIP-22 `kind: 1111` comment. */
export function isReplyNoteEvent(ev: Pick<Event, 'kind' | 'tags'>): boolean {
  if (ev.kind === 1111) return true
  if (ev.kind === 6 || ev.kind === 16) return false
  return (
    Array.isArray(ev.tags) &&
    ev.tags.some((t) => t[0] === 'e' && Boolean(t[1]) && t[3] !== 'mention' && t[3] !== 'quote')
  )
}

export interface HashtagSearchHit {
  tag: string
  count: number
  isFollowed: boolean
}

export interface SearchProfileSummary {
  name?: string
  display_name?: string
  nip05?: string
  picture?: string
}

export interface SearchEngagementMaps {
  zapTotalsSats: Readonly<Record<string, number>>
  reactionCounts: Readonly<Record<string, number>>
  repostCounts: Readonly<Record<string, number>>
  replyCounts: Readonly<Record<string, number>>
  quoteCounts: Readonly<Record<string, number>>
}

const DATE_RANGE_SECONDS: Record<Exclude<SearchDateRange, 'any'>, number> = {
  '24h': 86_400,
  '7d': 7 * 86_400,
  '30d': 30 * 86_400,
}

/**
 * Combines configured read relays with public NIP-50 search relays (`search.nos.today`,
 * `antiprimal.net`). Strictly returns user read relays only when `strictRelayOnly` is true.
 */
export function getSearchRelays(
  readRelays: readonly string[],
  strictRelayOnly: boolean,
  maxRelays = 12,
  includePublicNip50 = true,
): string[] {
  const out: string[] = []
  const seen = new Set<string>()

  for (const raw of readRelays) {
    const trimmed = raw.trim().replace(/\/+$/, '')
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(trimmed)
    if (out.length >= maxRelays) return out
  }

  if (strictRelayOnly || !includePublicNip50) return out

  for (const raw of EXTRA_NIP50_SEARCH_RELAYS) {
    const clean = sanitizeOutboxRelayUrl(raw)
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
    if (out.length >= maxRelays) break
  }

  return out
}

/**
 * Extracts matching hashtags from events and user's followed hashtags, ranked by exactness, count, and follow state.
 */
export function extractMatchingHashtags(
  rawQuery: string,
  events: readonly Event[],
  followedHashtags: readonly string[],
  limit = 30,
): HashtagSearchHit[] {
  const q = rawQuery.trim().toLowerCase().replace(/^#/, '')
  const counts = new Map<string, number>()
  const followedSet = new Set<string>()

  for (const raw of followedHashtags) {
    const clean = raw.trim().toLowerCase().replace(/^#/, '')
    if (!clean) continue
    followedSet.add(clean)
    if (!counts.has(clean)) counts.set(clean, 0)
  }

  for (const ev of events) {
    const tags = extractEventHashtags(ev)
    for (const tag of tags) {
      if (!tag) continue
      counts.set(tag, (counts.get(tag) || 0) + 1)
    }
  }

  const hits: HashtagSearchHit[] = []
  for (const [tag, count] of counts.entries()) {
    if (q && !tag.includes(q)) continue
    hits.push({
      tag,
      count,
      isFollowed: followedSet.has(tag),
    })
  }

  hits.sort((a, b) => {
    if (q) {
      const aExact = a.tag === q ? 1 : 0
      const bExact = b.tag === q ? 1 : 0
      if (aExact !== bExact) return bExact - aExact

      const aPrefix = a.tag.startsWith(q) ? 1 : 0
      const bPrefix = b.tag.startsWith(q) ? 1 : 0
      if (aPrefix !== bPrefix) return bPrefix - aPrefix
    }
    if (a.count !== b.count) return b.count - a.count
    if (a.isFollowed !== b.isFollowed) return a.isFollowed ? -1 : 1
    return a.tag.localeCompare(b.tag)
  })

  return hits.slice(0, limit)
}

/** Filters search note results by author/date/media and sorts by recent or engagement score. */
export function filterAndSortSearchNotes(options: {
  events: readonly Event[]
  authorFilter?: string
  dateRange?: SearchDateRange
  mediaFilter?: SearchMediaFilter
  replyFilter?: SearchReplyFilter
  sortMode?: SearchSortMode
  profiles: Readonly<Record<string, SearchProfileSummary>>
  engagement?: SearchEngagementMaps
  nowSec?: number
}): Event[] {
  const {
    events,
    authorFilter = '',
    dateRange = 'any',
    mediaFilter = 'all',
    replyFilter = 'all',
    sortMode = 'recent',
    profiles,
    engagement,
    nowSec = Math.floor(Date.now() / 1000),
  } = options

  const trimmedAuthor = authorFilter.trim()
  const directAuthorPk = trimmedAuthor ? resolveDirectPubkey(trimmedAuthor) : null
  const lowerAuthor = trimmedAuthor.toLowerCase()
  const minCreatedAt =
    dateRange !== 'any' ? nowSec - DATE_RANGE_SECONDS[dateRange] : 0

  const filtered = events.filter((ev) => {
    if (minCreatedAt > 0 && ev.created_at < minCreatedAt) return false

    if (trimmedAuthor) {
      const pk = ev.pubkey.toLowerCase()
      if (directAuthorPk) {
        if (pk !== directAuthorPk) return false
      } else {
        const prof = profiles[pk] || profiles[ev.pubkey]
        const haystack = `${prof?.display_name || ''} ${prof?.name || ''} ${prof?.nip05 || ''} ${pk}`.toLowerCase()
        if (!haystack.includes(lowerAuthor)) return false
      }
    }

    if (mediaFilter !== 'all') {
      const parsed = parseNoteContent(ev)
      if (mediaFilter === 'media') {
        if (
          parsed.media.length === 0 &&
          parsed.youtube.length === 0 &&
          parsed.songLinks.length === 0
        ) {
          return false
        }
      } else if (mediaFilter === 'images') {
        if (!parsed.media.some((m) => m.kind === 'image')) return false
      } else if (mediaFilter === 'videos') {
        if (!parsed.media.some((m) => m.kind === 'video') && parsed.youtube.length === 0) {
          return false
        }
      }
    }

    if (replyFilter !== 'all') {
      const isReply = isReplyNoteEvent(ev)
      if (replyFilter === 'notes_only' && isReply) return false
      if (replyFilter === 'replies_only' && !isReply) return false
    }

    return true
  })

  const scoreOf = (id: string): number => {
    if (!engagement) return 0
    const sats = engagement.zapTotalsSats[id] || 0
    const reactions = engagement.reactionCounts[id] || 0
    const reposts = engagement.repostCounts[id] || 0
    const replies = engagement.replyCounts[id] || 0
    const quotes = engagement.quoteCounts[id] || 0
    return sats * 2 + reactions * 5 + reposts * 8 + replies * 6 + quotes * 8
  }

  return [...filtered].sort((a, b) => {
    if (sortMode === 'popular') {
      const diff = scoreOf(b.id) - scoreOf(a.id)
      if (diff !== 0) return diff
    }
    return b.created_at - a.created_at
  })
}

/** Matches and deduplicates live stream activities by query, ranking live streams first. */
export function searchLiveStreams(
  rawQuery: string,
  entries: readonly LiveActivity[],
  profiles: Readonly<Record<string, SearchProfileSummary>>,
): LiveActivity[] {
  const q = rawQuery.trim().toLowerCase()
  const qNoHash = q.replace(/^#/, '')
  const deduped = new Map<string, LiveActivity>()

  for (const act of entries) {
    if (!act || !act.dTag || !act.hostPubkey) continue
    const key = `${act.hostPubkey.toLowerCase()}:${act.dTag}`
    const prev = deduped.get(key)
    if (!prev || act.createdAt > prev.createdAt) {
      deduped.set(key, act)
    }
  }

  const matched: LiveActivity[] = []
  for (const act of deduped.values()) {
    if (q) {
      const hostPk = (act.streamerPubkey || act.hostPubkey).toLowerCase()
      const prof = profiles[hostPk] || profiles[act.hostPubkey.toLowerCase()]
      const haystack = [
        act.title || '',
        act.summary || '',
        act.dTag,
        ...(act.hashtags || []),
        prof?.display_name || '',
        prof?.name || '',
        prof?.nip05 || '',
      ]
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(q) && (!qNoHash || !haystack.includes(qNoHash))) {
        continue
      }
    }
    matched.push(act)
  }

  matched.sort((a, b) => {
    const aLive = a.status === 'live' ? 1 : 0
    const bLive = b.status === 'live' ? 1 : 0
    if (aLive !== bLive) return bLive - aLive
    const viewersDiff = (b.currentParticipants ?? 0) - (a.currentParticipants ?? 0)
    if (viewersDiff !== 0) return viewersDiff
    return b.createdAt - a.createdAt
  })

  return matched
}

function searchHistoryStorageKey(pubkey?: string | null): string {
  const clean = pubkey?.trim().toLowerCase() ?? ''
  return clean && isValidHex64(clean) ? `${SEARCH_HISTORY_KEY}:${clean}` : SEARCH_HISTORY_KEY
}

export function loadSearchHistory(pubkey?: string | null): string[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(searchHistoryStorageKey(pubkey))
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((x): x is string => typeof x === 'string')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, MAX_SEARCH_HISTORY)
  } catch {
    return []
  }
}

export function saveSearchHistory(items: readonly string[], pubkey?: string | null): void {
  if (typeof localStorage === 'undefined') return
  const key = searchHistoryStorageKey(pubkey)
  try {
    const clean = items.map((s) => s.trim()).filter(Boolean).slice(0, MAX_SEARCH_HISTORY)
    if (clean.length === 0) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, JSON.stringify(clean))
    }
  } catch {
    // ignore storage quota errors
  }
}

export function addSearchHistoryItem(query: string, pubkey?: string | null): string[] {
  const clean = query.trim()
  if (!clean) return loadSearchHistory(pubkey)
  const lower = clean.toLowerCase()
  const current = loadSearchHistory(pubkey)
  const next = [clean, ...current.filter((item) => item.toLowerCase() !== lower)].slice(
    0,
    MAX_SEARCH_HISTORY,
  )
  saveSearchHistory(next, pubkey)
  return next
}

export function removeSearchHistoryItem(query: string, pubkey?: string | null): string[] {
  const lower = query.trim().toLowerCase()
  const next = loadSearchHistory(pubkey).filter((item) => item.toLowerCase() !== lower)
  saveSearchHistory(next, pubkey)
  return next
}

export function clearSearchHistory(pubkey?: string | null): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(searchHistoryStorageKey(pubkey))
  } catch {
    // ignore storage errors
  }
}

export function clearAllSearchHistory(): void {
  if (typeof localStorage === 'undefined') return
  const prefix = `${SEARCH_HISTORY_KEY}:`
  try {
    localStorage.removeItem(SEARCH_HISTORY_KEY)
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i)
      if (k && k.startsWith(prefix)) localStorage.removeItem(k)
    }
  } catch {
    // ignore storage errors
  }
}
