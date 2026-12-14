import type { Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { create } from 'zustand'
import { FIREWISP_RELAY } from '../constants'
import { FAVORITES_LIST_DTAG } from '../nostr/followSets'
import {
  buildUserStatusEventTemplate,
  KIND_USER_STATUS,
  parseUserStatusEvent,
  type UserStatusRecord,
  type UserStatusType,
} from '../nostr/nip38'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../nostr/nsecGuard'
import { nostrPool } from '../nostr/pool'
import { isValidHex64 } from '../sanitize'
import { useAuthStore } from './useAuthStore'
import { useListsStore } from './useListsStore'
import { useNostrStore } from './useNostrStore'
import { useSettingsStore } from './useSettingsStore'
import { useWotStore } from './useWotStore'

const STATUS_COOLDOWN_MS = 60_000
const MAX_STATUS_CACHE = 2_000
export const STATUS_SUB_CHUNK_SIZE = 200
export const STATUS_SUB_MAX_AUTHORS = 1_200
const lastFetchedAt = new Map<string, number>()

export interface StatusAuthorPriorityOptions {
  favoritePubkeys?: Iterable<string>
  lastActivityByPubkey?: ReadonlyMap<string, number>
  wotScoreByPubkey?: ReadonlyMap<string, number>
}

export function buildStatusSubscriptionFilters(
  myPubkey: string,
  followPubkeys: readonly string[],
  chunkSize = STATUS_SUB_CHUNK_SIZE,
  maxAuthors = STATUS_SUB_MAX_AUTHORS,
  priority?: StatusAuthorPriorityOptions,
): Filter[] {
  const cleanMe = myPubkey.trim().toLowerCase()
  const authors: string[] = []
  const seen = new Set<string>()
  if (isValidHex64(cleanMe)) {
    seen.add(cleanMe)
    authors.push(cleanMe)
  }

  if (priority) {
    const candidates: string[] = []
    const pushCandidate = (raw: string) => {
      const pk = raw.trim().toLowerCase()
      if (!isValidHex64(pk) || seen.has(pk)) return
      seen.add(pk)
      candidates.push(pk)
    }
    if (priority.favoritePubkeys) {
      for (const raw of priority.favoritePubkeys) pushCandidate(raw)
    }
    for (const raw of followPubkeys) pushCandidate(raw)

    const favSet = new Set<string>()
    if (priority.favoritePubkeys) {
      for (const raw of priority.favoritePubkeys) {
        const pk = raw.trim().toLowerCase()
        if (isValidHex64(pk)) favSet.add(pk)
      }
    }

    const ranked = candidates.map((pk, index) => ({
      pk,
      isFav: favSet.has(pk),
      lastAt: priority.lastActivityByPubkey?.get(pk) ?? 0,
      wot: priority.wotScoreByPubkey?.get(pk) ?? 0,
      index,
    }))
    ranked.sort(
      (a, b) =>
        (b.isFav ? 1 : 0) - (a.isFav ? 1 : 0) ||
        b.lastAt - a.lastAt ||
        b.wot - a.wot ||
        a.index - b.index,
    )

    const remaining = Math.max(0, maxAuthors - authors.length)
    for (const item of ranked.slice(0, remaining)) {
      authors.push(item.pk)
    }
  } else {
    for (const raw of followPubkeys) {
      if (authors.length >= maxAuthors) break
      const pk = raw.trim().toLowerCase()
      if (!isValidHex64(pk) || seen.has(pk)) continue
      seen.add(pk)
      authors.push(pk)
    }
  }

  if (authors.length === 0) return []

  const step = Math.max(1, chunkSize)
  const filters: Filter[] = []
  for (let i = 0; i < authors.length; i += step) {
    const chunk = authors.slice(i, i + step)
    filters.push({
      kinds: [KIND_USER_STATUS],
      authors: chunk,
      '#d': ['general', 'music'],
      limit: Math.min(250, chunk.length * 2),
    })
  }
  return filters
}

function collectStatusPrioritySignals(statuses: Record<string, UserStatusRecord>): StatusAuthorPriorityOptions {
  const favoritePubkeys = useListsStore.getState().lists[FAVORITES_LIST_DTAG]?.members ?? []
  const lastActivityByPubkey = new Map<string, number>()
  const bump = (rawPk: string | undefined, tsSec: number | undefined) => {
    if (!rawPk || typeof tsSec !== 'number' || !Number.isFinite(tsSec) || tsSec <= 0) return
    const pk = rawPk.toLowerCase()
    const normalizedSec = tsSec > 1e12 ? Math.floor(tsSec / 1000) : Math.floor(tsSec)
    const prev = lastActivityByPubkey.get(pk) ?? 0
    if (normalizedSec > prev) lastActivityByPubkey.set(pk, normalizedSec)
  }

  const nostrState = useNostrStore.getState()
  for (const ev of Object.values(nostrState.events)) {
    bump(ev.pubkey, ev.created_at)
  }
  for (const dm of nostrState.dms) {
    bump(dm.peerPubkey, dm.createdAt)
  }
  for (const [pk, profile] of Object.entries(nostrState.profiles)) {
    bump(pk, profile?.updatedAt)
  }
  for (const [pk, rec] of Object.entries(statuses)) {
    bump(pk, rec?.music?.createdAt)
    bump(pk, rec?.general?.createdAt)
  }

  const wotScoreByPubkey = new Map<string, number>()
  for (const [pk, entry] of Object.entries(useWotStore.getState().entries)) {
    if (entry && typeof entry.vouches === 'number' && entry.vouches > 0) {
      wotScoreByPubkey.set(pk.toLowerCase(), entry.vouches)
    }
  }

  return {
    favoritePubkeys,
    lastActivityByPubkey,
    wotScoreByPubkey,
  }
}

export interface StatusState {
  statuses: Record<string, UserStatusRecord>
  publishing: boolean

  ingestStatusEvents: (events: readonly Event[]) => void
  fetchStatusesForPubkeys: (pubkeys: readonly string[]) => Promise<void>
  subscribeStatuses: (myPubkey: string, followPubkeys: readonly string[]) => () => void
  publishStatus: (params: {
    type: UserStatusType
    content: string
    url?: string
    ttlMinutes?: number | null
  }) => Promise<void>
  clearStatus: (type: UserStatusType) => Promise<void>
  resetStatuses: () => void
}

function getStatusRelays(): { readRelays: string[]; writeRelays: string[] } {
  const settings = useSettingsStore.getState()
  const nostr = useNostrStore.getState()
  const readRelays = [
    ...new Set([
      ...settings.getReadRelays(),
      ...nostr.userReadRelays,
      ...(settings.strictRelayOnly ? [] : [FIREWISP_RELAY]),
    ]),
  ].slice(0, 10)
  const writeRelays = [
    ...new Set([
      ...settings.getWriteRelays(),
      ...nostr.userWriteRelays,
      ...(settings.strictRelayOnly ? [] : [FIREWISP_RELAY]),
    ]),
  ].slice(0, 10)
  return { readRelays, writeRelays }
}

export const useStatusStore = create<StatusState>((set, get) => ({
  statuses: {},
  publishing: false,

  ingestStatusEvents: (events) => {
    if (!events || events.length === 0) return
    let nextStatuses: Record<string, UserStatusRecord> | null = null

    for (const ev of events) {
      const parsed = parseUserStatusEvent(ev)
      if (!parsed) continue
      const currentMap = nextStatuses ?? get().statuses
      const prevRec = currentMap[parsed.pubkey]
      const prevEntry = prevRec?.[parsed.type]
      if (
        prevEntry &&
        (prevEntry.createdAt > parsed.createdAt ||
          (prevEntry.createdAt === parsed.createdAt && prevEntry.eventId >= parsed.eventId))
      ) {
        continue
      }
      if (!nextStatuses) nextStatuses = { ...get().statuses }
      nextStatuses[parsed.pubkey] = {
        ...prevRec,
        [parsed.type]: parsed,
      }
    }

    if (nextStatuses) {
      const keys = Object.keys(nextStatuses)
      if (keys.length > MAX_STATUS_CACHE) {
        for (const oldKey of keys.slice(0, keys.length - MAX_STATUS_CACHE)) {
          delete nextStatuses[oldKey]
        }
      }
      set({ statuses: nextStatuses })
    }
  },

  fetchStatusesForPubkeys: async (pubkeys) => {
    const { readRelays } = getStatusRelays()
    if (readRelays.length === 0) return

    const now = Date.now()
    const needed: string[] = []
    const seen = new Set<string>()
    for (const raw of pubkeys) {
      const pk = raw.trim().toLowerCase()
      if (!isValidHex64(pk) || seen.has(pk)) continue
      seen.add(pk)
      const prevFetch = lastFetchedAt.get(pk) ?? 0
      if (now - prevFetch < STATUS_COOLDOWN_MS) continue
      if (lastFetchedAt.has(pk)) lastFetchedAt.delete(pk)
      lastFetchedAt.set(pk, now)
      if (lastFetchedAt.size > MAX_STATUS_CACHE) {
        const oldest = lastFetchedAt.keys().next().value
        if (oldest !== undefined) lastFetchedAt.delete(oldest)
      }
      needed.push(pk)
    }
    if (needed.length === 0) return

    const batches: string[][] = []
    for (let i = 0; i < needed.length; i += 80) {
      batches.push(needed.slice(i, i + 80))
    }

    try {
      const results = await Promise.all(
        batches.map((authors) =>
          nostrPool
            .query(
              readRelays,
              {
                kinds: [KIND_USER_STATUS],
                authors,
                '#d': ['general', 'music'],
                limit: authors.length * 2,
              },
              3500,
            )
            .catch(() => [] as Event[]),
        ),
      )
      const merged: Event[] = []
      for (const evs of results) merged.push(...evs)
      if (merged.length > 0) {
        get().ingestStatusEvents(merged)
      }
    } catch {
      // Ignore best-effort status fetch errors
    }
  },

  subscribeStatuses: (myPubkey, followPubkeys) => {
    const filters = buildStatusSubscriptionFilters(
      myPubkey,
      followPubkeys,
      STATUS_SUB_CHUNK_SIZE,
      STATUS_SUB_MAX_AUTHORS,
      collectStatusPrioritySignals(get().statuses),
    )
    if (filters.length === 0) return () => {}

    const { readRelays } = getStatusRelays()
    if (readRelays.length === 0) return () => {}

    let active = true
    const sub = nostrPool.subscribeVerified(readRelays, filters, {
      onevent: (ev) => {
        if (!active) return
        get().ingestStatusEvents([ev as Event])
      },
    })

    return () => {
      active = false
      sub.close()
    }
  },

  publishStatus: async ({ type, content, url, ttlMinutes }) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      throw new Error('Sign in with a signing method (NIP-07, Bunker, or key) to set status')
    }
    if (containsNsecSecret(content) || (url && containsNsecSecret(url))) {
      throw new Error(NSEC_BLOCK_MESSAGE)
    }
    const nowSec = Math.floor(Date.now() / 1000)
    const expirationSec =
      typeof ttlMinutes === 'number' && Number.isFinite(ttlMinutes) && ttlMinutes > 0
        ? nowSec + Math.round(ttlMinutes * 60)
        : undefined
    const template = buildUserStatusEventTemplate({
      type,
      content,
      url,
      expirationSec,
      createdAt: nowSec,
    })

    set({ publishing: true })
    try {
      const signed = await signer.signEvent(template)
      const { writeRelays } = getStatusRelays()
      if (writeRelays.length === 0) {
        throw new Error('No write relays configured')
      }
      const results = await nostrPool.publish(writeRelays, signed, {
        fast: true,
        timeoutMs: 4500,
      })
      if (!results.some((r) => r.ok)) {
        throw new Error('Relays did not accept user status update')
      }
      get().ingestStatusEvents([signed])
    } finally {
      set({ publishing: false })
    }
  },

  clearStatus: async (type) => {
    await get().publishStatus({ type, content: '' })
  },

  resetStatuses: () => {
    lastFetchedAt.clear()
    set({ statuses: {}, publishing: false })
  },
}))
