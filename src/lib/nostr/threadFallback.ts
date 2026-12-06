import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import { isFeedContentRelay } from './outboxRouter'
import { relayHealth, sanitizeOutboxRelayUrl, type CachedRelayList } from './relayHealth'

const HEX_64_RE = /^[0-9a-f]{64}$/i
const NEVENT_INLINE_RE = /nostr:(nevent1[0-9a-z]+)/gi

export const MAX_THREAD_FALLBACK_RELAYS = 3
export const MAX_THREAD_SWEEP_RELAYS = 6

export const THREAD_SWEEP_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.snort.social',
  'wss://nostr.wine',
  'wss://relay.nostr.band',
  'wss://offchain.pub',
  'wss://nostr.mom',
] as const

export interface ParsedThreadParam {
  eventId: string
  neventRelays: string[]
  neventAuthor: string | null
}

/** Parses raw 64-hex event IDs as well as note1/nevent1 (or nostr:-prefixed) thread params. */
export function parseThreadRouteParam(rawParam: string | undefined): ParsedThreadParam {
  const trimmed = (rawParam ?? '').trim()
  if (!trimmed) {
    return { eventId: '', neventRelays: [], neventAuthor: null }
  }
  if (HEX_64_RE.test(trimmed)) {
    return { eventId: trimmed.toLowerCase(), neventRelays: [], neventAuthor: null }
  }

  const clean = trimmed.replace(/^nostr:/i, '')
  try {
    const decoded = nip19.decode(clean)
    if (decoded.type === 'note') {
      return {
        eventId: decoded.data.toLowerCase(),
        neventRelays: [],
        neventAuthor: null,
      }
    }
    if (decoded.type === 'nevent') {
      return {
        eventId: decoded.data.id.toLowerCase(),
        neventRelays: Array.isArray(decoded.data.relays) ? decoded.data.relays : [],
        neventAuthor:
          decoded.data.author && HEX_64_RE.test(decoded.data.author)
            ? decoded.data.author.toLowerCase()
            : null,
      }
    }
  } catch {
    // Fall back to raw trimmed param below
  }
  return { eventId: trimmed, neventRelays: [], neventAuthor: null }
}

/** Extracts raw relay and author hints from an `nevent1...` bech32 string if valid. */
export function extractNeventHintsFromBech32(bech32: string): {
  relays: string[]
  author: string | null
} {
  const clean = (bech32 ?? '').trim().replace(/^nostr:/i, '')
  if (!clean.toLowerCase().startsWith('nevent1')) {
    return { relays: [], author: null }
  }
  try {
    const decoded = nip19.decode(clean)
    if (decoded.type === 'nevent') {
      return {
        relays: Array.isArray(decoded.data.relays) ? decoded.data.relays : [],
        author:
          decoded.data.author && HEX_64_RE.test(decoded.data.author)
            ? decoded.data.author.toLowerCase()
            : null,
      }
    }
  } catch {
    // ignore malformed bech32
  }
  return { relays: [], author: null }
}

/**
 * Extracts raw relay and author hints from NIP-10 `e`/`q` tags, `p` tags, and inline `nostr:nevent1...` references.
 */
export function extractEventTagHints(
  targetIds: readonly string[],
  sourceEvents: readonly Event[],
): { hintRelays: string[]; hintAuthors: string[] } {
  const targetSet = new Set(
    targetIds
      .map((id) => id.trim().toLowerCase())
      .filter((id) => HEX_64_RE.test(id)),
  )
  const hintRelays: string[] = []
  const relaySeen = new Set<string>()
  const primaryAuthors: string[] = []
  const secondaryAuthors: string[] = []
  const authorSeen = new Set<string>()

  const pushRelay = (raw: unknown) => {
    if (typeof raw !== 'string') return
    const trimmed = raw.trim()
    if (!trimmed || relaySeen.has(trimmed)) return
    relaySeen.add(trimmed)
    hintRelays.push(trimmed)
  }

  const pushAuthor = (raw: unknown, bucket: string[]) => {
    if (typeof raw !== 'string') return
    const pk = raw.trim().toLowerCase()
    if (!HEX_64_RE.test(pk) || authorSeen.has(pk)) return
    authorSeen.add(pk)
    bucket.push(pk)
  }

  for (const ev of sourceEvents) {
    let referencesTarget = false
    for (const tag of ev.tags) {
      if ((tag[0] === 'e' || tag[0] === 'q') && tag[1]) {
        const refId = tag[1].trim().toLowerCase()
        if (targetSet.has(refId)) {
          referencesTarget = true
          if (tag[2]) pushRelay(tag[2])
          if (tag[4]) pushAuthor(tag[4], primaryAuthors)
        }
      } else if (tag[0] === 'p' && tag[1]) {
        pushAuthor(tag[1], primaryAuthors)
      }
    }

    if (ev.content) {
      NEVENT_INLINE_RE.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = NEVENT_INLINE_RE.exec(ev.content)) !== null) {
        try {
          const decoded = nip19.decode(m[1])
          if (decoded.type === 'nevent' && targetSet.has(decoded.data.id.toLowerCase())) {
            referencesTarget = true
            if (Array.isArray(decoded.data.relays)) {
              for (const r of decoded.data.relays) pushRelay(r)
            }
            if (decoded.data.author) {
              pushAuthor(decoded.data.author, primaryAuthors)
            }
          }
        } catch {
          // ignore invalid inline nevent
        }
      }
    }

    if (referencesTarget && HEX_64_RE.test(ev.pubkey)) {
      pushAuthor(ev.pubkey, secondaryAuthors)
    }
  }

  return {
    hintRelays,
    hintAuthors: [...primaryAuthors, ...secondaryAuthors],
  }
}

export interface ThreadFallbackPlan {
  relays: string[]
  missingRelayListAuthors: string[]
}

/**
 * Computes up to `MAX_THREAD_FALLBACK_RELAYS` SSRF-safe public `wss://` hint relays
 * for recovering a missing thread note or ancestor. Returns empty when `strictRelayOnly` is enabled.
 */
export function collectThreadFallbackRelays(options: {
  targetIds: readonly string[]
  alreadyQueriedRelays: readonly string[]
  strictRelayOnly: boolean
  neventRelays?: readonly string[]
  neventAuthor?: string | null
  navHintRelays?: readonly string[]
  navHintAuthors?: readonly string[]
  sourceEvents?: readonly Event[]
  relayLists: Readonly<Record<string, CachedRelayList>>
  maxRelays?: number
  getHealthWeight?: (url: string) => number
}): ThreadFallbackPlan {
  if (options.strictRelayOnly) {
    return { relays: [], missingRelayListAuthors: [] }
  }

  const excluded = new Set<string>()
  for (const raw of options.alreadyQueriedRelays) {
    const clean = sanitizeOutboxRelayUrl(raw)
    if (clean) excluded.add(clean)
    const normalized = raw.trim().toLowerCase().replace(/\/+$/, '')
    if (normalized) excluded.add(normalized)
  }

  const cap = Math.max(
    0,
    Math.min(options.maxRelays ?? MAX_THREAD_FALLBACK_RELAYS, MAX_THREAD_FALLBACK_RELAYS),
  )
  const healthFn = options.getHealthWeight ?? ((u: string) => relayHealth.getHealthWeight(u))
  const picked: string[] = []
  const pickedSet = new Set<string>()

  const tryAdd = (rawUrl: unknown) => {
    if (picked.length >= cap) return
    const clean = sanitizeOutboxRelayUrl(rawUrl)
    if (!clean || !isFeedContentRelay(clean) || excluded.has(clean) || pickedSet.has(clean)) {
      return
    }
    if (healthFn(clean) <= 0) return
    pickedSet.add(clean)
    picked.push(clean)
  }

  // 1. Direct nevent1 / navigation relay hints
  for (const r of options.neventRelays ?? []) tryAdd(r)
  for (const r of options.navHintRelays ?? []) tryAdd(r)

  // 2. NIP-10 e/q-tag and inline nevent hints from source events
  const extracted = extractEventTagHints(options.targetIds, options.sourceEvents ?? [])
  for (const r of extracted.hintRelays) tryAdd(r)

  // 3. Author NIP-65 kind: 10002 write relays
  const orderedAuthors: string[] = []
  const authorSeen = new Set<string>()
  const pushAuthor = (raw: unknown) => {
    if (typeof raw !== 'string') return
    const pk = raw.trim().toLowerCase()
    if (!HEX_64_RE.test(pk) || authorSeen.has(pk)) return
    authorSeen.add(pk)
    orderedAuthors.push(pk)
  }

  pushAuthor(options.neventAuthor)
  for (const pk of options.navHintAuthors ?? []) pushAuthor(pk)
  for (const pk of extracted.hintAuthors) pushAuthor(pk)

  const missingRelayListAuthors: string[] = []
  for (const pk of orderedAuthors) {
    const list = options.relayLists[pk]
    if (!list || list.write.length === 0) {
      missingRelayListAuthors.push(pk)
      continue
    }
    for (const writeUrl of list.write) {
      tryAdd(writeUrl)
    }
  }

  return {
    relays: picked,
    missingRelayListAuthors: picked.length < cap ? missingRelayListAuthors.slice(0, 4) : [],
  }
}

/**
 * Returns sanitized public archive/broadcast relays excluding already queried ones
 * for manual "Search across more relays" sweeps.
 */
export function getBroadSweepRelays(
  alreadyQueriedRelays: readonly string[],
  maxRelays = MAX_THREAD_SWEEP_RELAYS,
): string[] {
  const excluded = new Set<string>()
  for (const raw of alreadyQueriedRelays) {
    const clean = sanitizeOutboxRelayUrl(raw)
    if (clean) excluded.add(clean)
  }

  const result: string[] = []
  const seen = new Set<string>()
  for (const raw of THREAD_SWEEP_RELAYS) {
    const clean = sanitizeOutboxRelayUrl(raw)
    if (!clean || !isFeedContentRelay(clean) || excluded.has(clean) || seen.has(clean)) {
      continue
    }
    seen.add(clean)
    result.push(clean)
    if (result.length >= maxRelays) break
  }
  return result
}
