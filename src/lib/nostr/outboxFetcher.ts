import type { Event } from 'nostr-tools/pure'
import {
  MAX_PROFILE_RELAYS,
  PROFILE_CHUNK_CONCURRENCY,
  PROFILE_CHUNK_SIZE,
  PROFILE_INDEXER_RELAYS,
  PROFILE_STREAM_FLUSH_MS,
  RELAY_LIST_TTL_MS,
} from '../constants'
import { nostrPool, normalizeRelayUrls, type FireWispPool } from './pool'
import { parseNip65RelayListEvent, type CachedRelayList } from './relayHealth'

const HEX_64_RE = /^[0-9a-f]{64}$/i

export function isRelayListFresh(
  list: CachedRelayList | undefined,
  now = Date.now(),
): boolean {
  return Boolean(list && now - list.fetchedAt < RELAY_LIST_TTL_MS)
}

/**
 * Piggybacks kind: 10002 onto profile batches when any pubkey in the chunk lacks
 * a fresh cached relay list (zero extra REQs on PROFILE_INDEXER_RELAYS).
 */
export async function fetchProfilesAndRelayListsStreamed(options: {
  pubkeys: readonly string[]
  userReadRelays: readonly string[]
  readRelays?: readonly string[]
  existingProfiles: Record<string, unknown>
  existingRelayLists: Record<string, CachedRelayList>
  inFlightPubkeys: Set<string>
  requestedAt?: Map<string, number>
  force?: boolean
  onProfileBatch: (profileEvents: Event[]) => void
  onRelayListsUpdated: (lists: CachedRelayList[]) => void
  pool?: FireWispPool
  signal?: AbortSignal
}): Promise<void> {
  const {
    pubkeys,
    userReadRelays,
    readRelays = [],
    existingProfiles,
    existingRelayLists,
    inFlightPubkeys,
    requestedAt,
    force = false,
    onProfileBatch,
    onRelayListsUpdated,
    pool = nostrPool,
    signal,
  } = options

  if (signal?.aborted) return

  const now = Date.now()
  const cooldownMs = force ? 30_000 : 60_000
  const needed: string[] = []
  const seen = new Set<string>()

  for (const raw of pubkeys) {
    const pk = raw.trim().toLowerCase()
    if (!HEX_64_RE.test(pk) || seen.has(pk)) continue
    seen.add(pk)
    if (!force && existingProfiles[pk]) continue
    if (inFlightPubkeys.has(pk)) continue
    if (requestedAt) {
      const lastTry = requestedAt.get(pk)
      if (lastTry && now - lastTry <= cooldownMs) continue
    }
    needed.push(pk)
  }
  if (needed.length === 0) return

  const relays = normalizeRelayUrls(
    [...PROFILE_INDEXER_RELAYS, ...readRelays, ...userReadRelays],
    MAX_PROFILE_RELAYS,
  )
  if (relays.length === 0) return

  const chunks: string[][] = []
  for (let i = 0; i < needed.length; i += PROFILE_CHUNK_SIZE) {
    chunks.push(needed.slice(i, i + PROFILE_CHUNK_SIZE))
  }

  let cursor = 0

  const runWorker = async () => {
    while (cursor < chunks.length && !signal?.aborted) {
      const chunk = chunks[cursor++]
      const stamp = Date.now()
      for (const pk of chunk) {
        inFlightPubkeys.add(pk)
        requestedAt?.set(pk, stamp)
      }

      const needsRelayLists = chunk.some((pk) => !isRelayListFresh(existingRelayLists[pk], stamp))
      const kinds = needsRelayLists ? [0, 10002] : [0]

      const foundProfiles = new Set<string>()
      const foundRelayLists = new Set<string>()
      const profileBuffer: Event[] = []
      const latestRelayListByPk = new Map<string, CachedRelayList>()
      let flushTimer: ReturnType<typeof setTimeout> | null = null

      const flush = () => {
        if (flushTimer !== null) {
          clearTimeout(flushTimer)
          flushTimer = null
        }
        if (signal?.aborted) {
          profileBuffer.length = 0
          latestRelayListByPk.clear()
          return
        }
        if (profileBuffer.length > 0) {
          onProfileBatch(profileBuffer.splice(0, profileBuffer.length))
        }
        if (latestRelayListByPk.size > 0) {
          onRelayListsUpdated(Array.from(latestRelayListByPk.values()))
          latestRelayListByPk.clear()
        }
      }

      try {
        await pool.queryFast(
          relays,
          [{ kinds, authors: chunk, limit: chunk.length * (needsRelayLists ? 3 : 2) }],
          {
            maxWaitMs: 3_000,
            eoseGraceMs: 450,
            minEoseRelays: 1,
            signal,
            onEvent: (ev) => {
              const pk = ev.pubkey.toLowerCase()
              if (ev.kind === 0) {
                foundProfiles.add(pk)
                profileBuffer.push(ev as Event)
              } else if (ev.kind === 10002) {
                const parsed = parseNip65RelayListEvent(ev as Event, Date.now())
                if (parsed) {
                  foundRelayLists.add(pk)
                  const prev = latestRelayListByPk.get(pk)
                  if (!prev || parsed.created_at > prev.created_at) {
                    latestRelayListByPk.set(pk, parsed)
                  }
                }
              }
              if (flushTimer === null) {
                flushTimer = setTimeout(flush, PROFILE_STREAM_FLUSH_MS)
              }
            },
            shouldStop: () =>
              foundProfiles.size >= chunk.length &&
              (!needsRelayLists || foundRelayLists.size >= chunk.length),
          },
        )
      } catch {
        // ignore chunk failure; finally cleans inFlightPubkeys
      } finally {
        flush()
        for (const pk of chunk) inFlightPubkeys.delete(pk)
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(PROFILE_CHUNK_CONCURRENCY, chunks.length) }, () => runWorker()),
  )
}

/**
 * Background backfill for follows missing or expired past RELAY_LIST_TTL_MS.
 * Never blocks initial feed startup.
 */
export async function fetchRelayListsBackfill(options: {
  pubkeys: readonly string[]
  existingRelayLists: Record<string, CachedRelayList>
  userReadRelays?: readonly string[]
  defaultRelays?: readonly string[]
  onRelayListsUpdated: (lists: CachedRelayList[]) => void
  pool?: FireWispPool
  signal?: AbortSignal
}): Promise<CachedRelayList[]> {
  const {
    pubkeys,
    existingRelayLists,
    userReadRelays = [],
    defaultRelays = [],
    onRelayListsUpdated,
    pool = nostrPool,
    signal,
  } = options

  if (signal?.aborted) return []

  const now = Date.now()
  const needed: string[] = []
  const seen = new Set<string>()

  for (const raw of pubkeys) {
    const pk = raw.trim().toLowerCase()
    if (!HEX_64_RE.test(pk) || seen.has(pk) || isRelayListFresh(existingRelayLists[pk], now)) continue
    seen.add(pk)
    needed.push(pk)
  }
  if (needed.length === 0) return []

  // Q4: Include user read relays + defaults behind indexers (capped at MAX_PROFILE_RELAYS = 6)
  const relays = normalizeRelayUrls(
    [...PROFILE_INDEXER_RELAYS, ...userReadRelays, ...defaultRelays],
    MAX_PROFILE_RELAYS,
  )
  if (relays.length === 0) return []

  const chunks: string[][] = []
  for (let i = 0; i < needed.length; i += PROFILE_CHUNK_SIZE) {
    chunks.push(needed.slice(i, i + PROFILE_CHUNK_SIZE))
  }

  let cursor = 0
  const allUpdated: CachedRelayList[] = []

  const runWorker = async () => {
    while (cursor < chunks.length && !signal?.aborted) {
      const chunk = chunks[cursor++]
      const bestByPk = new Map<string, CachedRelayList>()

      try {
        await pool.queryFast(
          relays,
          [{ kinds: [10002], authors: chunk, limit: chunk.length * 2 }],
          {
            maxWaitMs: 2_500,
            eoseGraceMs: 400,
            minEoseRelays: 1,
            signal,
            onEvent: (ev) => {
              if (ev.kind !== 10002) return
              const parsed = parseNip65RelayListEvent(ev as Event, Date.now())
              if (!parsed) return
              const prev = bestByPk.get(parsed.pubkey)
              if (!prev || parsed.created_at > prev.created_at) {
                bestByPk.set(parsed.pubkey, parsed)
              }
            },
            shouldStop: () => bestByPk.size >= chunk.length,
          },
        )
      } catch {
        // ignore failed chunk
      }

      if (!signal?.aborted && bestByPk.size > 0) {
        const batch = Array.from(bestByPk.values())
        allUpdated.push(...batch)
        onRelayListsUpdated(batch)
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(PROFILE_CHUNK_CONCURRENCY, chunks.length) }, () => runWorker()),
  )

  return allUpdated
}
