import type { Event } from 'nostr-tools/pure'
import { create } from 'zustand'
import { FIREWISP_RELAY } from '../constants'
import { FAVORITES_LIST_DTAG } from '../nostr/followSets'
import { negentropySyncIds } from '../nostr/negentropy'
import { nostrPool } from '../nostr/pool'
import {
  buildCollectiveMuteCounts,
  buildWotGraphFromContactLists,
  countWotAuthorsForThreshold,
  deleteAllNip85CacheFromDb,
  deleteWotHistoryFromDb,
  deleteWotSnapshotFromDb,
  formatUtcDayKey,
  getWotAuthorsForThreshold,
  KIND_NIP85_USER_ASSERTION,
  loadNip85CacheFromDb,
  loadWotHistoryFromDb,
  loadWotSnapshotFromDb,
  parseNip85AssertionEvent,
  parseWotSnapshotJson,
  sanitizeWotStatsHistory,
  saveNip85CacheToDb,
  saveWotHistoryToDb,
  saveWotSnapshotToDb,
  serializeWotSnapshot,
  upsertWotStatsPoint,
  type Nip85TrustScore,
  type WotEntry,
  type WotGraphSnapshot,
  type WotStatsPoint,
} from '../nostr/wot'
import { computeHop3InWorker } from '../nostr/wotWorker'
import { isValidHex64 } from '../sanitize'
import { useAuthStore } from './useAuthStore'
import { useListsStore } from './useListsStore'
import { useSettingsStore } from './useSettingsStore'

const MAX_FOLLOWS_CRAWLED = 800
const CHUNK_SIZE = 80
const WAVE_CONCURRENCY = 2
const WAVE_PAUSE_MS = 140

const attemptedNip85Keys = new Set<string>()
const inflightNip85Keys = new Set<string>()
let nip85BatchQueue = new Set<string>()
let nip85BatchTimer: ReturnType<typeof setTimeout> | null = null
let activeRefreshPromise: Promise<string[]> | null = null
let activeRefreshOwner: string | null = null
let refreshSessionToken = 0

export interface WotState {
  ownerPubkey: string | null
  entries: Record<string, WotEntry>
  hop3Entries: Record<string, WotEntry>
  muteCounts: Record<string, number>
  mutesCrawled: number
  crawlMethod: 'req' | 'negentropy'
  updatedAt: number
  followsCrawled: number
  totalFollows: number
  hydrated: boolean
  crawling: boolean
  crawlProgress: number
  history: WotStatsPoint[]
  nip85Scores: Record<string, Nip85TrustScore>
  nip85CacheKey: string
  nip85Loading: boolean

  hydrateForUser: (ownerPubkey: string) => Promise<void>
  recordDailySnapshot: (ownerPubkey: string, followsCount: number) => Promise<void>
  clearHistory: (ownerPubkey: string) => Promise<void>
  refreshWotGraph: (params: {
    ownerPubkey: string
    follows: readonly string[]
    relays: readonly string[]
    force?: boolean
  }) => Promise<string[]>
  importSnapshotJson: (
    ownerPubkey: string,
    rawJson: string,
  ) => Promise<{ ok: boolean; count: number; error?: string }>
  exportSnapshotJson: () => string | null
  clearLocalCache: (ownerPubkey: string) => Promise<void>
  fetchNip85Scores: (pubkeys: readonly string[]) => void
  resetSession: () => void
}

function getCurrentNip85Config() {
  const s = useSettingsStore.getState()
  if (!s.nip85Enabled || !isValidHex64(s.nip85ProviderPubkey) || !s.nip85RelayUrl) {
    return null
  }
  const providerPubkey = s.nip85ProviderPubkey.toLowerCase()
  return {
    providerPubkey,
    relayUrl: s.nip85RelayUrl,
    cacheKey: `${providerPubkey}@${s.nip85RelayUrl}`,
  }
}

export const useWotStore = create<WotState>((set, get) => ({
  ownerPubkey: null,
  entries: {},
  hop3Entries: {},
  muteCounts: {},
  mutesCrawled: 0,
  crawlMethod: 'req',
  updatedAt: 0,
  followsCrawled: 0,
  totalFollows: 0,
  hydrated: false,
  crawling: false,
  crawlProgress: 0,
  history: [],
  nip85Scores: {},
  nip85CacheKey: '',
  nip85Loading: false,

  hydrateForUser: async (ownerPubkey) => {
    const cleanPk = ownerPubkey.trim().toLowerCase()
    if (!isValidHex64(cleanPk)) return
    const [snap, loadedHistory] = await Promise.all([
      loadWotSnapshotFromDb(cleanPk),
      loadWotHistoryFromDb(cleanPk),
    ])
    if (useAuthStore.getState().pubkey?.toLowerCase() !== cleanPk) return

    let nextHistory = loadedHistory
    if (snap) {
      const nowSec = Math.floor(Date.now() / 1000)
      const todayKey = formatUtcDayKey(nowSec)
      const hasToday = nextHistory.some((p) => p.day === todayKey)
      if (!hasToday) {
        const minVouches = useSettingsStore.getState().wotMinVouches
        nextHistory = upsertWotStatsPoint(nextHistory, {
          day: todayKey,
          recordedAt: nowSec,
          follows: snap.totalFollows,
          trusted2Hop: countWotAuthorsForThreshold(snap.entries, minVouches),
          total2Hop: Object.keys(snap.entries).length,
          followsCrawled: snap.followsCrawled,
        })
        await saveWotHistoryToDb(cleanPk, nextHistory)
        if (useAuthStore.getState().pubkey?.toLowerCase() !== cleanPk) return
      }

      set({
        ownerPubkey: cleanPk,
        entries: snap.entries,
        hop3Entries: snap.hop3Entries ?? {},
        muteCounts: snap.muteCounts ?? {},
        mutesCrawled: snap.mutesCrawled ?? 0,
        crawlMethod: snap.crawlMethod ?? 'req',
        updatedAt: snap.updatedAt,
        followsCrawled: snap.followsCrawled,
        totalFollows: snap.totalFollows,
        history: nextHistory,
        hydrated: true,
      })
    } else {
      set({
        ownerPubkey: cleanPk,
        entries: {},
        hop3Entries: {},
        muteCounts: {},
        mutesCrawled: 0,
        crawlMethod: 'req',
        updatedAt: 0,
        followsCrawled: 0,
        totalFollows: 0,
        history: nextHistory,
        hydrated: true,
      })
    }

    const nip85Cfg = getCurrentNip85Config()
    if (nip85Cfg && get().nip85CacheKey !== nip85Cfg.cacheKey) {
      const scores = await loadNip85CacheFromDb(nip85Cfg.cacheKey)
      if (useAuthStore.getState().pubkey?.toLowerCase() !== cleanPk) return
      set({ nip85Scores: scores, nip85CacheKey: nip85Cfg.cacheKey })
    }
  },

  refreshWotGraph: async ({ ownerPubkey, follows, relays, force = false }) => {
    const cleanOwner = ownerPubkey.trim().toLowerCase()
    if (!isValidHex64(cleanOwner) || follows.length === 0) return []

    const settings = useSettingsStore.getState()
    const state = get()

    if (!force) {
      if (settings.mobileDataSaving) {
        return getWotAuthorsForThreshold(state.entries, settings.wotMinVouches, 250)
      }
      if (settings.wotAutoRefreshHours === 0) {
        return getWotAuthorsForThreshold(state.entries, settings.wotMinVouches, 250)
      }
      const maxAgeSec = settings.wotAutoRefreshHours * 3600
      const nowSec = Math.floor(Date.now() / 1000)
      if (
        state.ownerPubkey === cleanOwner &&
        state.updatedAt > 0 &&
        Object.keys(state.entries).length > 0 &&
        nowSec - state.updatedAt < maxAgeSec
      ) {
        return getWotAuthorsForThreshold(state.entries, settings.wotMinVouches, 250)
      }
    }

    if (activeRefreshPromise && activeRefreshOwner === cleanOwner) {
      return activeRefreshPromise
    }

    const myToken = refreshSessionToken
    const isStaleSession = () =>
      refreshSessionToken !== myToken || useAuthStore.getState().pubkey?.toLowerCase() !== cleanOwner

    const run = (async (): Promise<string[]> => {
      set({ crawling: true, crawlProgress: 0 })
      try {
        const favorites = useListsStore.getState().lists[FAVORITES_LIST_DTAG]?.members ?? []
        const favSet = new Set(
          favorites.map((p) => p.trim().toLowerCase()).filter((p) => isValidHex64(p)),
        )
        const targetFollows: string[] = []
        const seenFollow = new Set<string>()
        for (const p of favorites) {
          const clean = p.trim().toLowerCase()
          if (isValidHex64(clean) && !seenFollow.has(clean)) {
            seenFollow.add(clean)
            targetFollows.push(clean)
          }
        }
        for (const p of follows) {
          const clean = p.trim().toLowerCase()
          if (isValidHex64(clean) && !seenFollow.has(clean)) {
            seenFollow.add(clean)
            targetFollows.push(clean)
          }
          if (targetFollows.length >= MAX_FOLLOWS_CRAWLED) break
        }
        const boundedTargets = targetFollows.slice(0, MAX_FOLLOWS_CRAWLED)

        if (boundedTargets.length === 0) return []

        const relayList = [...new Set(relays)].slice(0, 10)
        const contactById = new Map<string, Event>()
        let crawlMethod: 'req' | 'negentropy' = 'req'
        const coveredByNegentropy = new Set<string>()

        // NIP-77 Negentropy delta sync against relay.firewisp.de when enabled
        if (settings.wotUseNegentropy && !settings.strictRelayOnly) {
          const negSlice = boundedTargets.slice(0, 250)
          const negRes = await negentropySyncIds({
            relayUrl: FIREWISP_RELAY,
            filter: { kinds: [3], authors: negSlice },
            timeoutMs: 4500,
          }).catch(() => ({ ok: false, needIds: [] as string[] }))
          if (negRes.ok && negRes.needIds.length > 0) {
            const idChunks: string[][] = []
            for (let i = 0; i < Math.min(negRes.needIds.length, 400); i += 100) {
              idChunks.push(negRes.needIds.slice(i, i + 100))
            }
            const fetchedNeg = await Promise.all(
              idChunks.map((ids) =>
                nostrPool.query([FIREWISP_RELAY], { kinds: [3], ids }, 4000).catch(() => [] as Event[]),
              ),
            )
            let negHits = 0
            for (const evs of fetchedNeg) {
              for (const ev of evs) {
                contactById.set(ev.id, ev)
                coveredByNegentropy.add(ev.pubkey.toLowerCase())
                negHits += 1
              }
            }
            if (negHits > 0) {
              crawlMethod = 'negentropy'
            }
          }
        }

        const remainingForReq = boundedTargets.filter((pk) => !coveredByNegentropy.has(pk))
        const chunks: string[][] = []
        for (let i = 0; i < remainingForReq.length; i += CHUNK_SIZE) {
          chunks.push(remainingForReq.slice(i, i + CHUNK_SIZE))
        }

        for (let i = 0; i < chunks.length; i += WAVE_CONCURRENCY) {
          if (isStaleSession()) {
            return []
          }
          const wave = chunks.slice(i, i + WAVE_CONCURRENCY)
          const waveResults = await Promise.all(
            wave.map((chunk) =>
              nostrPool
                .query(relayList, { kinds: [3], authors: chunk, limit: chunk.length * 2 }, 4500)
                .catch(() => [] as Event[]),
            ),
          )
          for (const evs of waveResults) {
            for (const ev of evs) {
              contactById.set(ev.id, ev)
            }
          }
          if (isStaleSession()) {
            return []
          }
          const completed = Math.min(chunks.length, i + wave.length)
          set({ crawlProgress: Math.round((completed / Math.max(1, chunks.length)) * 80) })

          if (i + WAVE_CONCURRENCY < chunks.length) {
            await new Promise((r) => setTimeout(r, WAVE_PAUSE_MS))
          }
        }

        if (isStaleSession()) {
          return []
        }

        const allContactEvents = [...contactById.values()]

        // Stale-while-revalidate: never wipe an existing cached graph if relays were offline
        const existingCount = Object.keys(get().entries).length
        if (allContactEvents.length === 0 && existingCount > 0) {
          return getWotAuthorsForThreshold(get().entries, useSettingsStore.getState().wotMinVouches, 250)
        }

        // Crawl collective follow mute lists (kind: 10000) for top 240 prioritized follows
        const muteTargets = boundedTargets.slice(0, 240)
        const muteChunks: string[][] = []
        for (let i = 0; i < muteTargets.length; i += CHUNK_SIZE) {
          muteChunks.push(muteTargets.slice(i, i + CHUNK_SIZE))
        }
        const muteResults = await Promise.all(
          muteChunks.map((chunk) =>
            nostrPool
              .query(relayList, { kinds: [10000], authors: chunk, limit: chunk.length * 2 }, 4000)
              .catch(() => [] as Event[]),
          ),
        )
        const allMuteEvents: Event[] = []
        for (const evs of muteResults) allMuteEvents.push(...evs)
        if (isStaleSession()) {
          return []
        }
        set({ crawlProgress: 90 })

        const snapshot = buildWotGraphFromContactLists({
          ownerPubkey: cleanOwner,
          follows,
          favorites: [...favSet],
          contactEvents: allContactEvents,
        })
        const { muteCounts, mutesCrawled } = buildCollectiveMuteCounts({
          ownerPubkey: cleanOwner,
          follows,
          favorites: [...favSet],
          muteEvents: allMuteEvents,
        })

        // Optional 3rd-hop crawl via Web Worker
        let hop3Entries: Record<string, WotEntry> = get().hop3Entries
        if (settings.wotEnable3rdHop && (!settings.mobileDataSaving || force)) {
          const hop2Seeds = getWotAuthorsForThreshold(snapshot.entries, settings.wotMinVouches, 100)
          if (hop2Seeds.length > 0) {
            const hop2Chunks: string[][] = []
            for (let i = 0; i < hop2Seeds.length; i += 50) {
              hop2Chunks.push(hop2Seeds.slice(i, i + 50))
            }
            const hop2ContactResults = await Promise.all(
              hop2Chunks.map((chunk) =>
                nostrPool
                  .query(relayList, { kinds: [3], authors: chunk, limit: chunk.length * 2 }, 4000)
                  .catch(() => [] as Event[]),
              ),
            )
            const hop2ContactEvents: Event[] = []
            for (const evs of hop2ContactResults) hop2ContactEvents.push(...evs)
            hop3Entries = await computeHop3InWorker({
              ownerPubkey: cleanOwner,
              follows,
              favorites: [...favSet],
              hop2Entries: snapshot.entries,
              hop2ContactEvents,
            })
          } else {
            hop3Entries = {}
          }
        } else if (!settings.wotEnable3rdHop) {
          hop3Entries = {}
        }

        if (isStaleSession()) {
          return []
        }

        const enrichedSnapshot: WotGraphSnapshot = {
          ...snapshot,
          crawlMethod,
          muteCounts,
          mutesCrawled,
          ...(Object.keys(hop3Entries).length > 0 ? { hop3Entries } : {}),
        }
        await saveWotSnapshotToDb(enrichedSnapshot)

        if (isStaleSession()) {
          return []
        }

        const minVouches = useSettingsStore.getState().wotMinVouches
        const nextHistory = upsertWotStatsPoint(get().history, {
          day: formatUtcDayKey(enrichedSnapshot.updatedAt),
          recordedAt: enrichedSnapshot.updatedAt,
          follows: enrichedSnapshot.totalFollows,
          trusted2Hop: countWotAuthorsForThreshold(enrichedSnapshot.entries, minVouches),
          total2Hop: Object.keys(enrichedSnapshot.entries).length,
          followsCrawled: enrichedSnapshot.followsCrawled,
        })
        await saveWotHistoryToDb(cleanOwner, nextHistory)

        if (isStaleSession()) {
          return []
        }

        set({
          ownerPubkey: cleanOwner,
          entries: enrichedSnapshot.entries,
          hop3Entries,
          muteCounts,
          mutesCrawled,
          crawlMethod,
          updatedAt: enrichedSnapshot.updatedAt,
          followsCrawled: enrichedSnapshot.followsCrawled,
          totalFollows: enrichedSnapshot.totalFollows,
          history: nextHistory,
          hydrated: true,
        })

        return getWotAuthorsForThreshold(enrichedSnapshot.entries, minVouches, 250)
      } finally {
        if (refreshSessionToken === myToken) {
          activeRefreshPromise = null
          activeRefreshOwner = null
          set({ crawling: false, crawlProgress: 0 })
        }
      }
    })()

    activeRefreshOwner = cleanOwner
    activeRefreshPromise = run
    return run
  },

  importSnapshotJson: async (ownerPubkey, rawJson) => {
    const cleanOwner = ownerPubkey.trim().toLowerCase()
    const parsed = parseWotSnapshotJson(rawJson, cleanOwner)
    if (!parsed) {
      return {
        ok: false,
        count: 0,
        error: 'Invalid WoT backup file or pubkey does not match signed-in account.',
      }
    }
    await saveWotSnapshotToDb(parsed)
    const minVouches = useSettingsStore.getState().wotMinVouches
    let nextHistory = sanitizeWotStatsHistory([...get().history, ...(parsed.history ?? [])])
    const snapTs = parsed.updatedAt > 0 ? parsed.updatedAt : Math.floor(Date.now() / 1000)
    nextHistory = upsertWotStatsPoint(nextHistory, {
      day: formatUtcDayKey(snapTs),
      recordedAt: snapTs,
      follows: parsed.totalFollows,
      trusted2Hop: countWotAuthorsForThreshold(parsed.entries, minVouches),
      total2Hop: Object.keys(parsed.entries).length,
      followsCrawled: parsed.followsCrawled,
    })
    await saveWotHistoryToDb(cleanOwner, nextHistory)

    set({
      ownerPubkey: cleanOwner,
      entries: parsed.entries,
      hop3Entries: parsed.hop3Entries ?? {},
      muteCounts: parsed.muteCounts ?? {},
      mutesCrawled: parsed.mutesCrawled ?? 0,
      crawlMethod: parsed.crawlMethod ?? 'req',
      updatedAt: parsed.updatedAt,
      followsCrawled: parsed.followsCrawled,
      totalFollows: parsed.totalFollows,
      history: nextHistory,
      hydrated: true,
    })
    return { ok: true, count: Object.keys(parsed.entries).length }
  },

  exportSnapshotJson: () => {
    const s = get()
    if (!s.ownerPubkey) return null
    const snap: WotGraphSnapshot = {
      version: 1,
      ownerPubkey: s.ownerPubkey,
      updatedAt: s.updatedAt,
      followsCrawled: s.followsCrawled,
      totalFollows: s.totalFollows,
      entries: s.entries,
      crawlMethod: s.crawlMethod,
      ...(Object.keys(s.hop3Entries).length > 0 ? { hop3Entries: s.hop3Entries } : {}),
      ...(Object.keys(s.muteCounts).length > 0 ? { muteCounts: s.muteCounts } : {}),
      ...(s.mutesCrawled > 0 ? { mutesCrawled: s.mutesCrawled } : {}),
      ...(s.history.length > 0 ? { history: s.history } : {}),
    }
    return serializeWotSnapshot(snap)
  },

  recordDailySnapshot: async (ownerPubkey, followsCount) => {
    const cleanPk = ownerPubkey.trim().toLowerCase()
    if (!isValidHex64(cleanPk)) return
    const state = get()
    if (!state.hydrated || (state.ownerPubkey && state.ownerPubkey !== cleanPk)) return
    const activePk = useAuthStore.getState().pubkey?.toLowerCase()
    if (activePk && activePk !== cleanPk) return

    const nowSec = Math.floor(Date.now() / 1000)
    const dayKey = formatUtcDayKey(nowSec)
    const minVouches = useSettingsStore.getState().wotMinVouches
    const nextPoint: WotStatsPoint = {
      day: dayKey,
      recordedAt: nowSec,
      follows: Math.max(0, Math.floor(followsCount)),
      trusted2Hop: countWotAuthorsForThreshold(state.entries, minVouches),
      total2Hop: Object.keys(state.entries).length,
      followsCrawled: state.followsCrawled,
    }

    const existingToday = state.history.find((p) => p.day === dayKey)
    if (
      existingToday &&
      existingToday.follows === nextPoint.follows &&
      existingToday.trusted2Hop === nextPoint.trusted2Hop &&
      existingToday.total2Hop === nextPoint.total2Hop &&
      existingToday.followsCrawled === nextPoint.followsCrawled
    ) {
      return
    }

    const nextHistory = upsertWotStatsPoint(state.history, nextPoint)
    set({ history: nextHistory })
    await saveWotHistoryToDb(cleanPk, nextHistory)
  },

  clearHistory: async (ownerPubkey) => {
    const cleanPk = ownerPubkey.trim().toLowerCase()
    if (!isValidHex64(cleanPk)) return
    await deleteWotHistoryFromDb(cleanPk)
    set({ history: [] })
  },

  clearLocalCache: async (ownerPubkey) => {
    const cleanPk = ownerPubkey.trim().toLowerCase()
    if (!isValidHex64(cleanPk)) return
    await Promise.all([deleteWotSnapshotFromDb(cleanPk), deleteWotHistoryFromDb(cleanPk)])
    if (get().ownerPubkey === cleanPk) {
      set({
        entries: {},
        hop3Entries: {},
        muteCounts: {},
        mutesCrawled: 0,
        crawlMethod: 'req',
        updatedAt: 0,
        followsCrawled: 0,
        totalFollows: 0,
        history: [],
      })
    }
  },

  fetchNip85Scores: (pubkeys) => {
    const cfg = getCurrentNip85Config()
    if (!cfg) return
    const existingScores = get().nip85CacheKey === cfg.cacheKey ? get().nip85Scores : {}

    for (const raw of pubkeys) {
      const pk = raw.trim().toLowerCase()
      if (!isValidHex64(pk)) continue
      const key = `${cfg.cacheKey}:${pk}`
      if (existingScores[pk] || attemptedNip85Keys.has(key) || inflightNip85Keys.has(key)) {
        continue
      }
      nip85BatchQueue.add(pk)
    }

    const scheduleNip85Drain = () => {
      if (nip85BatchQueue.size === 0 || nip85BatchTimer) return
      nip85BatchTimer = setTimeout(() => {
        nip85BatchTimer = null
        const activeCfg = getCurrentNip85Config()
        if (!activeCfg || nip85BatchQueue.size === 0) {
          nip85BatchQueue.clear()
          return
        }
        const batch = [...nip85BatchQueue].slice(0, 40)
        nip85BatchQueue = new Set([...nip85BatchQueue].slice(40))
        if (nip85BatchQueue.size > 0) {
          scheduleNip85Drain()
        }
        for (const pk of batch) {
          const key = `${activeCfg.cacheKey}:${pk}`
          inflightNip85Keys.add(key)
          attemptedNip85Keys.add(key)
        }

        set({ nip85Loading: true })
        void nostrPool
          .query(
            [activeCfg.relayUrl],
            {
              kinds: [KIND_NIP85_USER_ASSERTION],
              authors: [activeCfg.providerPubkey],
              '#d': batch,
              limit: batch.length * 2,
            },
            4000,
          )
          .then((evs) => {
            const stillCfg = getCurrentNip85Config()
            if (!stillCfg || stillCfg.cacheKey !== activeCfg.cacheKey) return
            const updates: Record<string, Nip85TrustScore> = {}
            for (const ev of evs) {
              const parsed = parseNip85AssertionEvent(ev, activeCfg.providerPubkey)
              if (!parsed) continue
              const prev = updates[parsed.targetPubkey] ?? get().nip85Scores[parsed.targetPubkey]
              if (!prev || parsed.score.updatedAt >= prev.updatedAt) {
                updates[parsed.targetPubkey] = parsed.score
              }
            }
            if (Object.keys(updates).length > 0) {
              const nextScores = {
                ...(get().nip85CacheKey === activeCfg.cacheKey ? get().nip85Scores : {}),
                ...updates,
              }
              set({ nip85Scores: nextScores, nip85CacheKey: activeCfg.cacheKey })
              void saveNip85CacheToDb(activeCfg.cacheKey, nextScores)
            }
          })
          .catch(() => {})
          .finally(() => {
            for (const pk of batch) {
              inflightNip85Keys.delete(`${activeCfg.cacheKey}:${pk}`)
            }
            set({ nip85Loading: inflightNip85Keys.size > 0 })
          })
      }, 120)
    }

    scheduleNip85Drain()
  },

  resetSession: () => {
    refreshSessionToken += 1
    activeRefreshPromise = null
    activeRefreshOwner = null
    attemptedNip85Keys.clear()
    inflightNip85Keys.clear()
    nip85BatchQueue.clear()
    if (nip85BatchTimer) {
      clearTimeout(nip85BatchTimer)
      nip85BatchTimer = null
    }
    void deleteAllNip85CacheFromDb()
    set({
      ownerPubkey: null,
      entries: {},
      hop3Entries: {},
      muteCounts: {},
      mutesCrawled: 0,
      crawlMethod: 'req',
      updatedAt: 0,
      followsCrawled: 0,
      totalFollows: 0,
      history: [],
      hydrated: false,
      crawling: false,
      crawlProgress: 0,
      nip85Scores: {},
      nip85CacheKey: '',
      nip85Loading: false,
    })
  },
}))
