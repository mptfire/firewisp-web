import { create } from 'zustand'
import { verifyEvent, type Event } from 'nostr-tools/pure'
import { FIREWISP_RELAY } from '../constants'
import { nostrPool } from '../nostr/pool'
import { getLnurlPubkeyResolution } from '../nostr/nip57'
import { isValidHex64, sanitizePublicRelayUrl } from '../sanitize'
import {
  MAX_LIVE_CHAT_RELAYS,
  mergeLiveChatRelays,
  startLiveStreamSubscription,
} from '../nostr/liveStreamSub'
import { appendNip30EmojiTags } from '../nostr/customEmotes'
import { extractMentionPubkeysFromContent } from '../nostr/mentions'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../nostr/nsecGuard'
import {
  buildLiveATag,
  getChatActivityRef,
  isListeningPartyActivity,
  isPlayableStreamUrl,
  KIND_AUDIO_SPACE,
  KIND_LIVE_ACTIVITY,
  KIND_LIVE_CHAT_MESSAGE,
  LIVE_DISCOVERY_RELAYS,
  liveActivityToAudioSpace,
  parseAudioSpace,
  parseLiveActivity,
  shouldAcceptLiveActivityUpdate,
  type AudioSpace,
  type LiveActivity,
  type StreamZapperSummary,
  type StreamScrapZapperSummary,
} from '../nostr/nip53'
import { useAuthStore } from './useAuthStore'
import { parseZapReceiptInfo, useNostrStore } from './useNostrStore'
import { useSettingsStore } from './useSettingsStore'
import { stripTrackingParamsInText } from '../nostr/urlClean'
import {
  buildBlockHeightTag,
  extractEventBlockHeight,
  extractZapReceiptBlockHeight,
  getBlockTipForTag,
} from '../blockClock'

export const MAX_FOCUSED_CHAT_MESSAGES = 1500

/**
 * Persistent seen-zap-id set for stream zap TOTALS (audit run-2 lab8.ingest-dedupe-window-capped-chat,
 * needs_validation → fixture-validated 2026-12-19). Freshness must NOT be derived from the capped
 * 1500-message chat array: the #e kind:9735 subscription has no `since`, so on reconnect replay an
 * old zap whose message fell out of the cap would be double-counted into streamZapTotal/streamZappers.
 * Bounded FIFO (5000 entries) keyed `${aTag}:${eventId}`.
 */
const STREAM_ZAP_SEEN_MAX = 5000
const streamZapTotalsSeen = new Set<string>()
export function clearStreamZapTotalsSeenForTests(): void {
  streamZapTotalsSeen.clear()
}
/**
 * Expected zap-recipient pubkey for a live stream (NIP-53). Some services publish the kind:30311
 * activity under a service account with the real host in a `p … host` tag (`streamerPubkey`) —
 * e.g. streamstr.net (zap.stream) authors the activity as `streamstr` while zaps pay the host.
 * Receipts must be bound to the host (`streamerPubkey`), falling back to the activity author
 * (`hostPubkey`) and finally the aTag author. (Live bug 2026-12-20: every zap receipt on a
 * streamstr-hosted stream was dropped because the verifier expected the service author.)
 */
function expectedStreamZapRecipient(
  activity: Pick<LiveActivity, 'hostPubkey' | 'streamerPubkey'> | null | undefined,
  fallbackAuthor?: string | null,
): string | undefined {
  const candidate = (activity?.streamerPubkey || activity?.hostPubkey || fallbackAuthor || '')
    .trim()
    .toLowerCase()
  return candidate && isValidHex64(candidate) ? candidate : undefined
}

function zapRecipientOptionsForStream(
  state: {
    liveStreams: Record<string, LiveStreamEntry>
    activeATag?: string | null
    activeActivity?: LiveActivity | null
  },
  aTag: string | undefined,
  fallbackAuthor?: string | null,
): { expectedRecipientPubkey: string } | undefined {
  const activity = aTag
    ? (state.liveStreams[aTag]?.activity ??
      (state.activeATag === aTag ? state.activeActivity ?? null : null))
    : null
  const expected = expectedStreamZapRecipient(activity, fallbackAuthor)
  return expected ? { expectedRecipientPubkey: expected } : undefined
}

function markStreamZapTotalSeen(aTag: string, eventId: string): boolean {
  const key = `${aTag}:${eventId}`
  if (streamZapTotalsSeen.has(key)) return false
  streamZapTotalsSeen.add(key)
  if (streamZapTotalsSeen.size > STREAM_ZAP_SEEN_MAX) {
    const first = streamZapTotalsSeen.values().next().value
    if (first !== undefined) streamZapTotalsSeen.delete(first)
  }
  return true
}
export const MAX_MINI_CHAT_MESSAGES = 250
export const MAX_MINI_PLAYERS = 2
export type LiveAudioOwner = 'main' | string

export interface LiveChatMessage {
  id: string
  senderPubkey: string
  content: string
  tags: string[][]
  createdAt: number
  blockHeight?: number | null
  replyToId?: string
  isZapAnnouncement?: boolean
  zapAmountSats?: number
  /** kind:9323 Scruple Layer 1 Scrap receipt announcement for this stream (a-tagged). */
  isScrapAnnouncement?: boolean
  /** Scrap amount in grains (base-10 string, BigInt-safe). */
  scrapAmountGrains?: string
  /** Scrap transaction id (64-char hex) for the explorer link. */
  scrapTxid?: string
  /** Output index of the Scrap (paired with scrapTxid for (txid, vout) deduplication). */
  scrapVout?: number
}

interface ScrapAnnouncementInfo {
  senderPubkey: string
  amountGrains: string
  txid: string
  vout: number
}

/** Time window (seconds) within which a tagged kind:1311 cross-post is matched to its author's kind:9323 receipt. */
const SCRAP_CROSS_POST_WINDOW_SEC = 300
const MAX_SCRAP_VOUT = 999_999

export function scrapOutpointKey(txid: string, vout: number): string {
  return `${txid.toLowerCase()}:${vout}`
}

function scrapOutpointsFromMessages(messages: ReadonlyArray<LiveChatMessage>): Set<string> {
  const out = new Set<string>()
  for (const m of messages) {
    if (m.isScrapAnnouncement && m.scrapTxid && typeof m.scrapVout === 'number') {
      out.add(scrapOutpointKey(m.scrapTxid, m.scrapVout))
    }
  }
  return out
}

function addScrapReceiptTime(map: Map<string, number[]>, pubkey: string, createdAt: number): void {
  const pk = pubkey.trim().toLowerCase()
  if (!pk) return
  const times = map.get(pk)
  if (times) times.push(createdAt)
  else map.set(pk, [createdAt])
}

function scrapReceiptTimesFromMessages(messages: ReadonlyArray<LiveChatMessage>): Map<string, number[]> {
  const map = new Map<string, number[]>()
  for (const m of messages) {
    if (m.isScrapAnnouncement) addScrapReceiptTime(map, m.senderPubkey, m.createdAt)
  }
  return map
}

function addScrapReceiptTimesFromEvents(map: Map<string, number[]>, events: ReadonlyArray<Event>): void {
  for (const ev of events) {
    if (!ev || ev.kind !== 9323) continue
    const info = parseScrapAnnouncement(ev)
    if (info) addScrapReceiptTime(map, info.senderPubkey, ev.created_at)
  }
}

/**
 * Cross-posted kind:1311 chat line for a Scrap memo (tagged by Fire Wisp's own Scrap send).
 * Fire Wisp hides it in chat because the native kind:9323 Scrap alert already carries the memo;
 * other NIP-53 clients ignore the tag and show this as the text they can read.
 * Only hidden when the SAME author has a verified kind:9323 receipt nearby for this stream, so a
 * third party cannot use the tag to hide unrelated chat messages.
 */
function isScrapCrossPostChat(ev: Event, receiptTimes: Map<string, number[]>): boolean {
  if (!Array.isArray(ev.tags) || !ev.tags.some((t) => t[0] === 'scrap-alert' && t[1] === '1')) {
    return false
  }
  const pk = String(ev.pubkey || '').toLowerCase()
  const times = receiptTimes.get(pk)
  if (!times || times.length === 0) return false
  const ts = Number(ev.created_at)
  if (!Number.isFinite(ts)) return false
  return times.some((t) => Math.abs(t - ts) <= SCRAP_CROSS_POST_WINDOW_SEC)
}

/** Parse and bounds-check a kind:9323 Scrap receipt (signed events are verified by the pool). */
export function parseScrapAnnouncement(ev: Event): ScrapAnnouncementInfo | null {
  if (!ev || ev.kind !== 9323 || !Array.isArray(ev.tags)) return null
  const get = (name: string): string | undefined => ev.tags.find((t) => t[0] === name)?.[1]
  const txid = (get('txid') ?? '').toLowerCase()
  const voutRaw = get('vout') ?? ''
  const amount = get('amount') ?? ''
  if (!/^[0-9a-f]{64}$/.test(txid)) return null
  if (!/^\d{1,6}$/.test(voutRaw)) return null
  if (!/^[1-9]\d{0,18}$/.test(amount)) return null
  const hasPayto = ev.tags.some(
    (t) => t[0] === 'payto' && t[1] === 'scruple' && typeof t[2] === 'string' && t[2].trim().length > 0,
  )
  if (!hasPayto) return null
  const vout = Number(voutRaw)
  if (!Number.isInteger(vout) || vout < 0 || vout > MAX_SCRAP_VOUT) return null
  return {
    senderPubkey: String(ev.pubkey || '').toLowerCase(),
    amountGrains: amount,
    txid,
    vout,
  }
}

function scrapAnnouncementMessage(ev: Event, info: ScrapAnnouncementInfo): LiveChatMessage {
  return {
    id: `scrap-${ev.id}`,
    senderPubkey: info.senderPubkey,
    content: ev.content || '',
    tags: ev.tags || [],
    createdAt: ev.created_at,
    blockHeight: extractEventBlockHeight(ev),
    isScrapAnnouncement: true,
    scrapAmountGrains: info.amountGrains,
    scrapTxid: info.txid,
    scrapVout: info.vout,
  }
}

interface ScrapAggregateEvent {
  id: string
  senderPubkey: string
  grains: string
  createdAt: number
}

/** Merge fresh Scrap receipts into the stream's BigInt grain totals + per-sender leaderboard. */
export function mergeScrapAggregates(
  prevTotalGrains: string,
  prevZappers: Record<string, StreamScrapZapperSummary>,
  freshScraps: ReadonlyArray<ScrapAggregateEvent>,
): { totalGrains: string; zappers: Record<string, StreamScrapZapperSummary> } {
  if (freshScraps.length === 0) return { totalGrains: prevTotalGrains, zappers: prevZappers }
  const zappers = { ...prevZappers }
  let totalBig: bigint
  try {
    totalBig = BigInt(prevTotalGrains || '0')
  } catch {
    totalBig = 0n
  }
  for (const sc of freshScraps) {
    let g: bigint
    try {
      g = BigInt(sc.grains || '0')
    } catch {
      continue
    }
    if (g <= 0n) continue
    totalBig += g
    const prev = zappers[sc.senderPubkey]
    let prevGrains = 0n
    try {
      prevGrains = BigInt(prev?.totalGrains || '0')
    } catch {
      prevGrains = 0n
    }
    zappers[sc.senderPubkey] = {
      pubkey: sc.senderPubkey,
      totalGrains: (prevGrains + g).toString(10),
      scrapCount: (prev?.scrapCount || 0) + 1,
      lastScrapAt: Math.max(prev?.lastScrapAt || 0, sc.createdAt),
    }
  }
  return { totalGrains: totalBig.toString(10), zappers }
}

export interface LiveStreamEntry {
  activity: LiveActivity
  aTagValue: string
  chatters: string[]
  lastChatAt: number
}

export interface MiniPlayerStream {
  aTag: string
  naddr: string
  streamUrl: string
  whepUrl?: string
  posterUrl?: string
  title: string
  hostName: string
  isLive: boolean
  kind?: 'stream' | 'video' | 'youtube'
  initialTimeSec?: number
  notePath?: string
}

export interface DockResumeState {
  aTag: string
  wasPlaying: boolean
  wasAudible: boolean
  atMs: number
}

export type LiveVideoSize = 's' | 'm' | 'l' | 'xl'

const LIVE_VIDEO_SIZE_KEY = 'firewisp_live_video_size_v1'

function loadSavedLiveVideoSize(): LiveVideoSize {
  if (typeof localStorage === 'undefined') return 's'
  try {
    const raw = localStorage.getItem(LIVE_VIDEO_SIZE_KEY)
    if (raw === 's' || raw === 'm' || raw === 'l' || raw === 'xl') return raw
  } catch {
    // ignore
  }
  return 's'
}

interface LiveState {
  liveStreams: Record<string, LiveStreamEntry>
  audioSpaces: Record<string, AudioSpace>
  streamerFollowerCounts: Record<string, number>
  activeATag: string | null
  activeActivity: LiveActivity | null
  focusedChatATag: string | null
  focusedChatTitle: string | null
  activeChatRelays: string[]
  currentChatMessages: LiveChatMessage[]
  loadingOlderChat: boolean
  noMoreOlderChat: boolean
  streamZapTotal: number
  streamZappers: Record<string, StreamZapperSummary>
  /** Scruple Scrap zaps for the focused stream: total grains + per-Scrapper leaderboard. */
  streamScrapTotalGrains: string
  streamScrapZappers: Record<string, StreamScrapZapperSummary>
  loadingStream: boolean
  miniPlayers: MiniPlayerStream[]
  dockResumeState: DockResumeState | null
  miniChatByATag: Record<string, LiveChatMessage[]>
  miniChatRelaysByATag: Record<string, string[]>
  activeInlineStreamKey: string | null
  audioOwner: LiveAudioOwner
  lastMiniAudioATag: string | null
  mainPlayerActive: boolean
  liveVideoSize: LiveVideoSize

  setLiveVideoSize: (size: LiveVideoSize) => void
  cycleLiveVideoSize: () => void
  subscribeLiveDiscovery: () => () => void
  fetchStreamerFollowerCounts: (pubkeys: string[]) => Promise<void>
  fetchLiveActivityOnce: (
    hostPubkey: string,
    dTag: string,
    naddrRelays?: string[],
  ) => Promise<LiveActivity | null>
  markStreamOffline: (aTag: string) => void
  markStreamOnline: (aTag: string) => void
  openMiniPlayer: (stream: MiniPlayerStream) => void
  closeMiniPlayer: (aTag?: string) => void
  setDockResumeState: (state: Omit<DockResumeState, 'atMs'> | null) => void
  setActiveInlineStream: (key: string | null) => void
  setAudioOwner: (owner: LiveAudioOwner) => void
  restoreMiniAudio: () => void
  swapAudioFromMini: (currentATag: string) => void
  setMainPlayerActive: (active: boolean) => void
  subscribeMiniChat: (
    hostPubkey: string,
    dTag: string,
    naddrRelays?: string[],
  ) => () => void
  subscribeActiveStream: (
    hostPubkey: string,
    dTag: string,
    naddrRelays?: string[],
  ) => () => void
  subscribeFocusedChat: (
    hostPubkey: string,
    dTag: string,
    naddrRelays?: string[],
    streamTitle?: string,
  ) => () => void
  loadOlderChatMessages: () => Promise<void>
  sendChatMessage: (
    hostPubkey: string,
    dTag: string,
    content: string,
    replyToId?: string,
    extraTags?: string[][],
  ) => Promise<void>
  ingestLiveZapEvents: (aTag: string, events: readonly Event[]) => void
}

const MAX_HELPER_MAP_ENTRIES = 500
const pendingChatters = new Map<string, Set<string>>()
const pendingChatAt = new Map<string, number>()
const latestActivitySeen = new Map<string, { createdAt: number; status: string }>()
const offlineStreamBackup = new Map<string, LiveStreamEntry>()
const fetchedFollowerPubkeys = new Set<string>()
const NIP45_COUNT_RELAYS = ['wss://relay.primal.net', 'wss://relay.damus.io']

function setBoundedMapEntry<K, V>(map: Map<K, V>, key: K, val: V): void {
  if (map.has(key)) map.delete(key)
  map.set(key, val)
  while (map.size > MAX_HELPER_MAP_ENTRIES) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

function addBoundedSetEntry<T>(set: Set<T>, val: T): void {
  if (set.has(val)) set.delete(val)
  set.add(val)
  while (set.size > MAX_HELPER_MAP_ENTRIES) {
    const oldest = set.values().next().value
    if (oldest === undefined) break
    set.delete(oldest)
  }
}

export function selectNip45CountRelays(strictRelayOnly: boolean): string[] {
  return strictRelayOnly
    ? NIP45_COUNT_RELAYS.filter((r) => !r.includes('primal.net'))
    : [...NIP45_COUNT_RELAYS]
}

export function filterUnmutedStreamScraps(
  scrapZappers: Record<string, StreamScrapZapperSummary>,
  mutedPubkeys: readonly string[],
): { zappers: Record<string, StreamScrapZapperSummary>; totalGrains: string } {
  const mutedSet = new Set(mutedPubkeys.map((pk) => pk.trim().toLowerCase()).filter(Boolean))
  const out: Record<string, StreamScrapZapperSummary> = {}
  let total = 0n
  for (const [key, summary] of Object.entries(scrapZappers)) {
    const cleanPk = (summary.pubkey || key).trim().toLowerCase()
    if (mutedSet.has(cleanPk)) continue
    out[key] = summary
    try {
      total += BigInt(summary.totalGrains || '0')
    } catch {
      /* ignore malformed */
    }
  }
  return { zappers: out, totalGrains: total.toString(10) }
}

export function filterUnmutedStreamZappers(
  zappers: Record<string, StreamZapperSummary>,
  mutedPubkeys: readonly string[],
): { zappers: Record<string, StreamZapperSummary>; totalSats: number } {
  const mutedSet = new Set(mutedPubkeys.map((pk) => pk.trim().toLowerCase()).filter(Boolean))
  const out: Record<string, StreamZapperSummary> = {}
  let totalSats = 0
  for (const [key, summary] of Object.entries(zappers)) {
    const cleanPk = (summary.pubkey || key).trim().toLowerCase()
    if (mutedSet.has(cleanPk)) continue
    out[key] = summary
    totalSats += summary.totalSats
  }
  return { zappers: out, totalSats }
}

function isClientOnline(): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  const statuses = Object.values(useNostrStore.getState().relayStatuses)
  // Once relays are initialized, require at least one connected relay so a local outage never wipes LIVE NOW
  if (statuses.length > 0 && !statuses.some((st) => st === 'connected')) return false
  return true
}

/**
 * Queries NIP-45 `COUNT` (`kind: 3`, `#p`) over a single multiplexed WebSocket
 * for a batch of streamer pubkeys, with automatic fallback relay.
 */
async function queryNip45FollowerBatch(
  relayUrl: string,
  pubkeys: string[],
  timeoutMs = 3500,
): Promise<Record<string, number>> {
  if (typeof WebSocket === 'undefined' || pubkeys.length === 0) return {}
  return new Promise((resolve) => {
    const counts: Record<string, number> = {}
    const subToPk = new Map<string, string>()
    const resolvedSubs = new Set<string>()
    let settled = false
    let ws: WebSocket | null = null

    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (ws) {
        ws.onopen = null
        ws.onmessage = null
        ws.onerror = null
        ws.onclose = null
        try {
          ws.close()
        } catch {
          // ignore close errors
        }
      }
      resolve(counts)
    }

    const timer = setTimeout(finish, timeoutMs)

    try {
      ws = new WebSocket(relayUrl)
      ws.onopen = () => {
        if (settled || !ws || ws.readyState !== WebSocket.OPEN) return
        try {
          pubkeys.forEach((pk, idx) => {
            const subId = `fc_${idx}`
            subToPk.set(subId, pk)
            ws?.send(JSON.stringify(['COUNT', subId, { kinds: [3], '#p': [pk] }]))
          })
        } catch {
          finish()
        }
      }
      ws.onmessage = (ev) => {
        if (settled) return
        try {
          const msg = JSON.parse(String(ev.data)) as unknown[]
          if ((msg[0] === 'COUNT' || msg[0] === 'CLOSED') && typeof msg[1] === 'string') {
            const pk = subToPk.get(msg[1])
            if (pk) {
              resolvedSubs.add(msg[1])
              if (msg[0] === 'COUNT') {
                const payload = msg[2] as { count?: unknown } | undefined
                if (typeof payload?.count === 'number' && Number.isFinite(payload.count)) {
                  counts[pk] = Math.max(0, Math.floor(payload.count))
                }
              }
              if (resolvedSubs.size >= pubkeys.length) {
                finish()
              }
            }
          }
        } catch {
          // ignore malformed frames
        }
      }
      ws.onerror = finish
      ws.onclose = finish
    } catch {
      finish()
    }
  })
}

export const useLiveStore = create<LiveState>((set, get) => ({
  liveStreams: {},
  audioSpaces: {},
  streamerFollowerCounts: {},
  activeATag: null,
  activeActivity: null,
  focusedChatATag: null,
  focusedChatTitle: null,
  activeChatRelays: [],
  currentChatMessages: [],
  loadingOlderChat: false,
  noMoreOlderChat: false,
  streamZapTotal: 0,
  streamZappers: {},
  streamScrapTotalGrains: '0',
  streamScrapZappers: {},
  loadingStream: false,
  miniPlayers: [],
  dockResumeState: null,
  miniChatByATag: {},
  miniChatRelaysByATag: {},
  activeInlineStreamKey: null,
  audioOwner: 'main',
  lastMiniAudioATag: null,
  mainPlayerActive: false,
  liveVideoSize: loadSavedLiveVideoSize(),

  setLiveVideoSize: (size) => {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(LIVE_VIDEO_SIZE_KEY, size)
    } catch {
      // ignore
    }
    set({ liveVideoSize: size })
  },

  cycleLiveVideoSize: () => {
    const cur = get().liveVideoSize
    const next: LiveVideoSize = cur === 's' ? 'm' : cur === 'm' ? 'l' : cur === 'l' ? 'xl' : 's'
    get().setLiveVideoSize(next)
  },

  openMiniPlayer: (stream) => {
    let replacedLabel: string | null = null
    set((s) => {
      const nextInline = s.activeInlineStreamKey === stream.aTag ? null : s.activeInlineStreamKey
      const nextChat = { ...s.miniChatByATag }
      const nextRelays = { ...s.miniChatRelaysByATag }
      const existingIdx = s.miniPlayers.findIndex((m) => m.aTag === stream.aTag)

      let nextMinis: MiniPlayerStream[]
      if (existingIdx >= 0) {
        nextMinis = s.miniPlayers.map((m, idx) => (idx === existingIdx ? stream : m))
      } else {
        if (s.miniPlayers.length < MAX_MINI_PLAYERS) {
          nextMinis = [...s.miniPlayers, stream]
        } else {
          // Keep the currently audible slot anchored in slot 0 and replace the muted slot with the new stream in slot 1
          const audibleSlot = s.miniPlayers.find((m) => m.aTag === s.audioOwner)
          const keepSlot = audibleSlot ?? s.miniPlayers[s.miniPlayers.length - 1]
          const dropSlot = s.miniPlayers.find((m) => m.aTag !== keepSlot.aTag) ?? s.miniPlayers[0]
          if (dropSlot) {
            delete nextChat[dropSlot.aTag]
            delete nextRelays[dropSlot.aTag]
            replacedLabel = dropSlot.title || dropSlot.hostName || 'muted stream'
          }
          nextMinis = keepSlot ? [keepSlot, stream] : [stream]
        }
        nextChat[stream.aTag] =
          s.focusedChatATag === stream.aTag
            ? s.currentChatMessages.slice(-MAX_MINI_CHAT_MESSAGES)
            : (nextChat[stream.aTag] ?? [])
        nextRelays[stream.aTag] =
          s.focusedChatATag === stream.aTag && s.activeChatRelays.length > 0
            ? s.activeChatRelays
            : (nextRelays[stream.aTag] ?? [])
      }

      return {
        activeInlineStreamKey: nextInline,
        miniPlayers: nextMinis,
        miniChatByATag: nextChat,
        miniChatRelaysByATag: nextRelays,
        audioOwner: stream.aTag,
        lastMiniAudioATag: stream.aTag,
      }
    })
    if (replacedLabel) {
      useNostrStore.getState().setToast(`Replaced ${replacedLabel} in mini-player`)
    }
  },
  closeMiniPlayer: (aTag) =>
    set((s) => {
      if (!aTag) {
        return {
          miniPlayers: [],
          miniChatByATag: {},
          miniChatRelaysByATag: {},
          audioOwner: 'main',
          lastMiniAudioATag: null,
        }
      }
      if (!s.miniPlayers.some((m) => m.aTag === aTag)) return s
      const remaining = s.miniPlayers.filter((m) => m.aTag !== aTag)
      const nextChat = { ...s.miniChatByATag }
      const nextRelays = { ...s.miniChatRelaysByATag }
      delete nextChat[aTag]
      delete nextRelays[aTag]

      let nextAudioOwner: LiveAudioOwner = s.audioOwner
      if (s.audioOwner === aTag) {
        nextAudioOwner =
          remaining.length > 0 && !s.mainPlayerActive && !s.activeInlineStreamKey
            ? remaining[0].aTag
            : 'main'
      }
      const nextLastMini =
        s.lastMiniAudioATag === aTag
          ? nextAudioOwner !== 'main'
            ? nextAudioOwner
            : (remaining[0]?.aTag ?? null)
          : s.lastMiniAudioATag

      return {
        miniPlayers: remaining,
        miniChatByATag: nextChat,
        miniChatRelaysByATag: nextRelays,
        audioOwner: nextAudioOwner,
        lastMiniAudioATag: nextLastMini,
      }
    }),
  setDockResumeState: (state) =>
    set({
      dockResumeState: state ? { ...state, atMs: Date.now() } : null,
    }),
  setActiveInlineStream: (key) =>
    set((s) => {
      if (!key) {
        const preferredMini =
          s.miniPlayers.find((m) => m.aTag === s.lastMiniAudioATag)?.aTag ??
          s.miniPlayers[0]?.aTag
        return {
          activeInlineStreamKey: null,
          ...(preferredMini && !s.mainPlayerActive ? { audioOwner: preferredMini } : {}),
        }
      }
      // If playing one of the floating mini-players inline, dock only that slot and keep any second mini-player
      if (s.miniPlayers.some((m) => m.aTag === key)) {
        const remaining = s.miniPlayers.filter((m) => m.aTag !== key)
        const nextChat = { ...s.miniChatByATag }
        const nextRelays = { ...s.miniChatRelaysByATag }
        delete nextChat[key]
        delete nextRelays[key]
        return {
          activeInlineStreamKey: key,
          miniPlayers: remaining,
          miniChatByATag: nextChat,
          miniChatRelaysByATag: nextRelays,
          audioOwner: 'main' as const,
          lastMiniAudioATag:
            s.lastMiniAudioATag === key ? (remaining[0]?.aTag ?? null) : s.lastMiniAudioATag,
        }
      }
      return {
        activeInlineStreamKey: key,
        audioOwner: 'main' as const,
      }
    }),
  setAudioOwner: (audioOwner) =>
    set((s) => ({
      audioOwner,
      lastMiniAudioATag: audioOwner !== 'main' ? audioOwner : s.lastMiniAudioATag,
    })),
  restoreMiniAudio: () =>
    set((s) => {
      if (s.mainPlayerActive || s.activeInlineStreamKey || s.miniPlayers.length === 0) return s
      const preferred =
        s.miniPlayers.find((m) => m.aTag === s.lastMiniAudioATag)?.aTag ?? s.miniPlayers[0].aTag
      if (s.audioOwner === preferred) return s
      return { audioOwner: preferred, lastMiniAudioATag: preferred }
    }),
  swapAudioFromMini: (currentATag) =>
    set((s) => {
      if (s.audioOwner !== currentATag) {
        return { audioOwner: currentATag, lastMiniAudioATag: currentATag }
      }
      const otherMini = s.miniPlayers.find((m) => m.aTag !== currentATag)
      if (otherMini) {
        return { audioOwner: otherMini.aTag, lastMiniAudioATag: otherMini.aTag }
      }
      if (s.mainPlayerActive || s.activeInlineStreamKey) {
        return { audioOwner: 'main' as const }
      }
      return s
    }),
  setMainPlayerActive: (mainPlayerActive) =>
    set((s) => {
      const preferred =
        s.miniPlayers.find((m) => m.aTag === s.lastMiniAudioATag)?.aTag ?? s.miniPlayers[0]?.aTag
      return {
        mainPlayerActive,
        ...(!mainPlayerActive && !s.activeInlineStreamKey && preferred
          ? { audioOwner: preferred }
          : {}),
      }
    }),

  fetchStreamerFollowerCounts: async (pubkeys) => {
    const allPending = [
      ...new Set(
        pubkeys
          .map((p) => p.toLowerCase())
          .filter((p) => /^[0-9a-f]{64}$/.test(p) && !fetchedFollowerPubkeys.has(p)),
      ),
    ]
    if (allPending.length === 0) return

    for (let i = 0; i < allPending.length; i += 25) {
      const pending = allPending.slice(i, i + 25)
      for (const pk of pending) addBoundedSetEntry(fetchedFollowerPubkeys, pk)

      let counts: Record<string, number> = {}
      const countRelays = selectNip45CountRelays(useSettingsStore.getState().strictRelayOnly)
      for (const relay of countRelays) {
        counts = await queryNip45FollowerBatch(relay, pending, 3500)
        if (Object.keys(counts).length > 0) break
      }

      if (Object.keys(counts).length > 0) {
        set((s) => {
          const mergedCounts: Record<string, number> = { ...s.streamerFollowerCounts, ...counts }
          const keys = Object.keys(mergedCounts)
          if (keys.length > MAX_HELPER_MAP_ENTRIES) {
            for (const oldKey of keys.slice(0, keys.length - MAX_HELPER_MAP_ENTRIES)) {
              delete mergedCounts[oldKey]
            }
          }
          return { streamerFollowerCounts: mergedCounts }
        })
      }
      // Allow retry later for any pubkeys missing from the response
      for (const pk of pending) {
        if (counts[pk] === undefined) fetchedFollowerPubkeys.delete(pk)
      }
    }
  },

  markStreamOffline: (aTag) => {
    if (!isClientOnline()) return
    const nowSec = Math.floor(Date.now() / 1000)
    const prevSeen = latestActivitySeen.get(aTag)
    latestActivitySeen.set(aTag, {
      createdAt: Math.max(prevSeen?.createdAt || 0, nowSec),
      status: 'ended',
    })
    set((s) => {
      const removed = s.liveStreams[aTag]
      if (removed) {
        offlineStreamBackup.set(aTag, removed)
        if (offlineStreamBackup.size > 60) {
          const oldestKey = offlineStreamBackup.keys().next().value
          if (oldestKey) offlineStreamBackup.delete(oldestKey)
        }
      }
      if (!removed) return s
      const next = { ...s.liveStreams }
      delete next[aTag]
      // Keep activeActivity & miniPlayer intact so the stream page keeps its Retry Stream button
      return { liveStreams: next }
    })
  },

  markStreamOnline: (aTag) => {
    set((s) => {
      const backup = offlineStreamBackup.get(aTag)
      offlineStreamBackup.delete(aTag)
      const activity =
        (s.activeATag === aTag ? s.activeActivity : null) || backup?.activity || null
      if (!activity || activity.status !== 'live' || !isPlayableStreamUrl(activity.streamingUrl)) {
        return s
      }
      const nowSec = Math.floor(Date.now() / 1000)
      if (activity.ends && activity.ends > 0 && activity.ends <= nowSec) return s
      latestActivitySeen.set(aTag, {
        createdAt: activity.createdAt,
        status: 'live',
      })
      if (s.liveStreams[aTag]) return s
      return {
        liveStreams: {
          ...s.liveStreams,
          [aTag]: backup
            ? { ...backup, activity }
            : {
                activity,
                aTagValue: aTag,
                chatters: [],
                lastChatAt: 0,
              },
        },
      }
    })
  },

  subscribeLiveDiscovery: () => {
    const readRelays = useSettingsStore.getState().getReadRelays()
    const relays = [
      ...new Set([FIREWISP_RELAY, ...LIVE_DISCOVERY_RELAYS, ...readRelays]),
    ].slice(0, 8)
    const nowSec = Math.floor(Date.now() / 1000)
    const since = nowSec - 3600
    const activitySince = nowSec - 12 * 3600

    const profileBatch = new Set<string>()
    let profileTimer: ReturnType<typeof setTimeout> | null = null
    const queueProfile = (pk: string) => {
      profileBatch.add(pk.toLowerCase())
      if (!profileTimer) {
        profileTimer = setTimeout(() => {
          profileTimer = null
          const list = [...profileBatch]
          profileBatch.clear()
          if (list.length > 0) {
            void useNostrStore.getState().fetchProfiles(list)
            void get().fetchStreamerFollowerCounts(list)
          }
        }, 450)
      }
    }

    const subActivities = nostrPool.subscribe(
      relays,
      { kinds: [KIND_LIVE_ACTIVITY, KIND_AUDIO_SPACE], since: activitySince, limit: 100 },
      {
        onevent: (ev: Event) => {
          if (ev.kind === KIND_AUDIO_SPACE) {
            const space = parseAudioSpace(ev)
            if (!space) return
            const prevSeen = latestActivitySeen.get(space.aTag)
            const normalizedStatus =
              space.status === 'open' || space.status === 'live' ? 'live' : space.status || ''
            if (
              !shouldAcceptLiveActivityUpdate(prevSeen, {
                createdAt: space.createdAt,
                status: normalizedStatus,
              })
            ) {
              return
            }
            latestActivitySeen.set(space.aTag, {
              createdAt: space.createdAt,
              status: normalizedStatus,
            })

            const isExpired = Boolean(
              space.ends && space.ends > 0 && space.ends <= Math.floor(Date.now() / 1000),
            )
            const isOpen =
              (space.status === 'open' || space.status === 'live') &&
              Boolean(space.serviceUrl) &&
              !isExpired

            if (!isOpen) {
              set((s) => {
                if (!s.audioSpaces[space.aTag]) return s
                const next = { ...s.audioSpaces }
                delete next[space.aTag]
                return { audioSpaces: next }
              })
              return
            }

            queueProfile(space.streamerPubkey || space.hostPubkey)
            for (const p of space.participants.slice(0, 4)) {
              queueProfile(p.pubkey)
            }
            set((s) => ({
              audioSpaces: {
                ...s.audioSpaces,
                [space.aTag]: space,
              },
            }))
            return
          }

          const activity = parseLiveActivity(ev)
          if (!activity) return
          const aTag = buildLiveATag(activity.hostPubkey, activity.dTag)

          // Tombstone check: never let an older `live` event from a lagging relay override a newer `ended` event
          const prevSeen = latestActivitySeen.get(aTag)
          if (!shouldAcceptLiveActivityUpdate(prevSeen, activity)) {
            return
          }
          latestActivitySeen.set(aTag, {
            createdAt: activity.createdAt,
            status: activity.status || '',
          })

          if (isListeningPartyActivity(activity) && !isPlayableStreamUrl(activity.streamingUrl)) {
            const space = liveActivityToAudioSpace(activity)
            const isExpired = Boolean(
              activity.ends && activity.ends > 0 && activity.ends <= Math.floor(Date.now() / 1000),
            )
            const isOpen = activity.status === 'live' && Boolean(space.serviceUrl) && !isExpired
            if (!isOpen) {
              set((s) => {
                if (!s.audioSpaces[aTag]) return s
                const next = { ...s.audioSpaces }
                delete next[aTag]
                return { audioSpaces: next }
              })
              return
            }
            queueProfile(space.streamerPubkey || space.hostPubkey)
            for (const p of space.participants.slice(0, 4)) {
              queueProfile(p.pubkey)
            }
            set((s) => ({
              audioSpaces: {
                ...s.audioSpaces,
                [aTag]: space,
              },
            }))
            return
          }

          set((s) => {
            const existing = s.liveStreams[aTag]
            const isExpired = Boolean(
              activity.ends && activity.ends > 0 && activity.ends <= Math.floor(Date.now() / 1000),
            )
            if (activity.status !== 'live' || !isPlayableStreamUrl(activity.streamingUrl) || isExpired) {
              const hasMiniMatch = s.miniPlayers.some((m) => m.aTag === aTag)
              const nextMinis = hasMiniMatch
                ? s.miniPlayers.map((m) => (m.aTag === aTag ? { ...m, isLive: false } : m))
                : s.miniPlayers
              if (!existing) {
                return {
                  activeActivity: s.activeATag === aTag ? activity : s.activeActivity,
                  miniPlayers: nextMinis,
                }
              }
              const next = { ...s.liveStreams }
              delete next[aTag]
              return {
                liveStreams: next,
                activeActivity: s.activeATag === aTag ? activity : s.activeActivity,
                miniPlayers: nextMinis,
              }
            }

            const pChatters = pendingChatters.get(aTag)
            const pAt = pendingChatAt.get(aTag) || 0
            pendingChatters.delete(aTag)
            pendingChatAt.delete(aTag)

            const mergedChatters = [
              ...new Set([
                ...(existing?.chatters || []),
                ...(pChatters ? [...pChatters] : []),
              ]),
            ].slice(-200)
            queueProfile(activity.streamerPubkey || activity.hostPubkey)

            return {
              liveStreams: {
                ...s.liveStreams,
                [aTag]: {
                  activity,
                  aTagValue: aTag,
                  chatters: mergedChatters,
                  lastChatAt: Math.max(existing?.lastChatAt || 0, pAt),
                },
              },
              activeActivity: s.activeATag === aTag ? activity : s.activeActivity,
            }
          })
        },
      },
    )

    const subChatDiscovery = nostrPool.subscribe(
      relays,
      { kinds: [KIND_LIVE_CHAT_MESSAGE], since, limit: 250 },
      {
        onevent: (ev: Event) => {
          const aTag = getChatActivityRef(ev)
          if (!aTag) return
          const pk = ev.pubkey.toLowerCase()
          const cur = get().liveStreams[aTag]
          if (cur) {
            if (!cur.chatters.includes(pk) || ev.created_at > cur.lastChatAt) {
              set((s) => {
                const entry = s.liveStreams[aTag]
                if (!entry) return s
                const hasChatter = entry.chatters.includes(pk)
                if (hasChatter && ev.created_at <= entry.lastChatAt) return s
                return {
                  liveStreams: {
                    ...s.liveStreams,
                    [aTag]: {
                      ...entry,
                      chatters: hasChatter ? entry.chatters : [...entry.chatters, pk].slice(-200),
                      lastChatAt: Math.max(entry.lastChatAt, ev.created_at),
                    },
                  },
                }
              })
            }
          } else {
            let setForTag = pendingChatters.get(aTag)
            if (!setForTag) {
              setForTag = new Set()
              setBoundedMapEntry(pendingChatters, aTag, setForTag)
            }
            if (setForTag.size < 200) setForTag.add(pk)
            setBoundedMapEntry(
              pendingChatAt,
              aTag,
              Math.max(pendingChatAt.get(aTag) || 0, ev.created_at),
            )
          }

          // Forward matching kind:1311 discovery events into active focused/mini chat immediately
          const curState = get()
          if (
            curState.focusedChatATag === aTag ||
            curState.miniPlayers.some((m) => m.aTag === aTag)
          ) {
            const ns = useNostrStore.getState()
            if (ns.isEventDeleted(ev)) return
            queueProfile(pk)
            const replyToId = ev.tags.find(
              (t) => t[0] === 'e' && t[1] && (!t[3] || t[3] === 'reply'),
            )?.[1]
            const msg: LiveChatMessage = {
              id: ev.id,
              senderPubkey: pk,
              content: ev.content || '',
              tags: ev.tags || [],
              createdAt: ev.created_at,
              blockHeight: extractEventBlockHeight(ev),
              replyToId,
            }
            set((s) => {
              const next: Partial<LiveState> = {}
              if (
                s.focusedChatATag === aTag &&
                !s.currentChatMessages.some((m) => m.id === ev.id)
              ) {
                next.currentChatMessages = [...s.currentChatMessages, msg]
                  .sort((a, b) => a.createdAt - b.createdAt)
                  .slice(-MAX_FOCUSED_CHAT_MESSAGES)
              }
              if (s.miniPlayers.some((m) => m.aTag === aTag)) {
                const existingMini = s.miniChatByATag[aTag] || []
                if (!existingMini.some((m) => m.id === ev.id)) {
                  next.miniChatByATag = {
                    ...s.miniChatByATag,
                    [aTag]: [...existingMini, msg]
                      .sort((a, b) => a.createdAt - b.createdAt)
                      .slice(-MAX_MINI_CHAT_MESSAGES),
                  }
                }
              }
              return Object.keys(next).length > 0 ? next : s
            })
          }
        },
      },
    )

    return () => {
      if (profileTimer) clearTimeout(profileTimer)
      subActivities.close()
      subChatDiscovery.close()
    }
  },

  fetchLiveActivityOnce: async (hostPubkey, dTag, naddrRelays = []) => {
    const cleanHost = hostPubkey.toLowerCase()
    const aTag = buildLiveATag(cleanHost, dTag)
    const cached = get().liveStreams[aTag]?.activity
    if (cached) return cached

    const safeNaddrRelays = naddrRelays
      .map((r) => sanitizePublicRelayUrl(r))
      .filter((r): r is string => Boolean(r))
    const relays = [
      ...new Set([
        ...safeNaddrRelays,
        ...LIVE_DISCOVERY_RELAYS,
        ...useSettingsStore.getState().getReadRelays(),
        ...useNostrStore.getState().userReadRelays,
      ]),
    ].slice(0, 12)

    try {
      const evs = await nostrPool.query(
        relays,
        { kinds: [KIND_LIVE_ACTIVITY], authors: [cleanHost], '#d': [dTag], limit: 2 },
        5000,
      )
      const sorted = [...evs].sort((a, b) => b.created_at - a.created_at)
      for (const ev of sorted) {
        const parsed = parseLiveActivity(ev)
        if (parsed) {
          void useNostrStore
            .getState()
            .fetchProfiles([parsed.streamerPubkey || cleanHost, cleanHost], { force: true })
          return parsed
        }
      }
    } catch {
      // ignore relay errors
    }
    return null
  },

  subscribeActiveStream: (hostPubkey, dTag, naddrRelays = []) => {
    const cleanHost = hostPubkey.toLowerCase()
    const aTag = buildLiveATag(cleanHost, dTag)
    const cached = get().liveStreams[aTag]?.activity || null

    set({
      activeATag: aTag,
      activeActivity: cached,
      loadingStream: !cached,
    })

    let active = true
    const closers: Array<{ close: () => void }> = []

    void (async () => {
      try {
        const safeNaddrRelays = naddrRelays
          .map((r) => sanitizePublicRelayUrl(r))
          .filter((r): r is string => Boolean(r))
        const baseRelays = [
          ...new Set([
            ...safeNaddrRelays,
            ...(cached?.relayHints || []),
            ...LIVE_DISCOVERY_RELAYS,
            ...useSettingsStore.getState().getReadRelays(),
            ...useNostrStore.getState().userReadRelays,
          ]),
        ].slice(0, 12)

        const activityEvs = await nostrPool.query(
          baseRelays,
          { kinds: [KIND_LIVE_ACTIVITY], authors: [cleanHost], '#d': [dTag], limit: 2 },
          5000,
        )
        if (!active) return

        let latestActivity = get().activeActivity || cached
        if (activityEvs.length > 0) {
          const sorted = [...activityEvs].sort((a, b) => b.created_at - a.created_at)
          for (const rawEv of sorted) {
            const parsed = parseLiveActivity(rawEv)
            if (!parsed) continue
            const prevSeen = latestActivitySeen.get(aTag)
            if (!shouldAcceptLiveActivityUpdate(prevSeen, parsed)) continue
            latestActivitySeen.set(aTag, { createdAt: parsed.createdAt, status: parsed.status || '' })
            if (shouldAcceptLiveActivityUpdate(latestActivity || undefined, parsed)) {
              latestActivity = parsed
              set((s) => (s.activeATag === aTag ? { activeActivity: parsed } : s))
            }
            break
          }
        }
        set({ loadingStream: false })

        const hostPk = latestActivity?.streamerPubkey || cleanHost
        void useNostrStore
          .getState()
          .fetchProfiles(cleanHost !== hostPk ? [hostPk, cleanHost] : [hostPk], { force: true })

        const statusRelays = [
          ...new Set([
            ...safeNaddrRelays,
            ...(latestActivity?.relayHints || []),
            ...LIVE_DISCOVERY_RELAYS,
          ]),
        ].slice(0, 8)

        const statusSub = nostrPool.subscribe(
          statusRelays,
          { kinds: [KIND_LIVE_ACTIVITY], authors: [cleanHost], '#d': [dTag], limit: 1 },
          {
            onevent: (ev: Event) => {
              if (!active) return
              const parsed = parseLiveActivity(ev)
              if (!parsed) return
              const prevSeen = latestActivitySeen.get(aTag)
              if (!shouldAcceptLiveActivityUpdate(prevSeen, parsed)) return
              latestActivitySeen.set(aTag, { createdAt: parsed.createdAt, status: parsed.status || '' })
              set((s) => {
                if (s.activeATag !== aTag) return s
                if (!shouldAcceptLiveActivityUpdate(s.activeActivity || undefined, parsed)) return s
                return { activeActivity: parsed }
              })
            },
          },
        )
        closers.push(statusSub)
      } catch {
        // Relay errors are handled gracefully by keeping cached activity state
      } finally {
        if (active) set({ loadingStream: false })
      }
    })()

    return () => {
      active = false
      for (const c of closers) c.close()
      set((s) =>
        s.activeATag === aTag
          ? {
              activeATag: null,
              activeActivity: null,
              loadingStream: false,
            }
          : s,
      )
    }
  },

  subscribeFocusedChat: (hostPubkey, dTag, naddrRelays = [], streamTitle) => {
    const cleanHost = hostPubkey.toLowerCase()
    const aTag = buildLiveATag(cleanHost, dTag)
    const cached =
      (get().activeATag === aTag ? get().activeActivity : null) ||
      get().liveStreams[aTag]?.activity ||
      null

    set({
      focusedChatATag: aTag,
      focusedChatTitle: streamTitle || cached?.title || null,
      activeChatRelays: [],
      currentChatMessages: [],
      loadingOlderChat: false,
      noMoreOlderChat: false,
      streamZapTotal: 0,
      streamZappers: {},
      streamScrapTotalGrains: '0',
      streamScrapZappers: {},
    })

    let active = true
    const seenIds = new Set<string>()
    const closers: Array<{ close: () => void }> = []

    const profileQueue = new Set<string>()
    let profileTimer: ReturnType<typeof setTimeout> | null = null
    const queueProfile = (pk: string) => {
      profileQueue.add(pk.toLowerCase())
      if (!profileTimer) {
        profileTimer = setTimeout(() => {
          profileTimer = null
          const list = [...profileQueue]
          profileQueue.clear()
          if (list.length > 0) void useNostrStore.getState().fetchProfiles(list)
        }, 350)
      }
    }

    void (async () => {
      try {
        const safeNaddrRelays = naddrRelays
          .map((r) => sanitizePublicRelayUrl(r))
          .filter((r): r is string => Boolean(r))
        const relayAuthors =
          cached?.streamerPubkey && cached.streamerPubkey.toLowerCase() !== cleanHost
            ? [cleanHost, cached.streamerPubkey.toLowerCase()]
            : [cleanHost]
        const baseRelays = [
          ...new Set([
            FIREWISP_RELAY,
            ...safeNaddrRelays,
            ...(cached?.relayHints || []),
            ...LIVE_DISCOVERY_RELAYS,
            ...useSettingsStore.getState().getReadRelays(),
          ]),
        ].slice(0, 10)

        const relayListEvs = await nostrPool.query(
          baseRelays,
          { kinds: [10002], authors: relayAuthors, limit: relayAuthors.length * 2 },
          2500,
        )
        if (!active) return

        const hostRelays: string[] = []
        for (const ev of relayListEvs) {
          for (const t of ev.tags) {
            if (t[0] !== 'r' || !t[1]) continue
            const clean = sanitizePublicRelayUrl(t[1])
            if (clean && !hostRelays.includes(clean)) hostRelays.push(clean)
          }
        }

        const latestCached =
          (get().activeATag === aTag ? get().activeActivity : null) ||
          get().liveStreams[aTag]?.activity ||
          cached

        const userReads = [
          ...useSettingsStore.getState().getReadRelays(),
          ...useNostrStore.getState().userReadRelays,
        ]
        const chatRelays = mergeLiveChatRelays({
          firewispRelay: FIREWISP_RELAY,
          naddrRelays: safeNaddrRelays,
          relayHints: latestCached?.relayHints,
          hostRelays,
          discoveryRelays: LIVE_DISCOVERY_RELAYS,
          userReadRelays: userReads,
        })
        set((s) => (s.focusedChatATag === aTag ? { activeChatRelays: chatRelays } : s))

        // Split NIP-53 live subscription: unclamped kind:30311 metadata + 30s-overlap kind:1311 chat & kind:9735 zaps
        let dynamicZapEventId =
          latestCached?.eventId && /^[0-9a-f]{64}$/i.test(latestCached.eventId)
            ? latestCached.eventId.toLowerCase()
            : ''
        let dynamicZapSub: { close: () => void } | null = null

        const attachDynamicZapEventSub = (nextEventId?: string | null) => {
          if (!active || !nextEventId) return
          const cleanId = nextEventId.trim().toLowerCase()
          if (!/^[0-9a-f]{64}$/.test(cleanId) || cleanId === dynamicZapEventId) return
          dynamicZapSub?.close()
          dynamicZapEventId = cleanId
          dynamicZapSub = nostrPool.subscribeVerified(
            chatRelays,
            { kinds: [9735], '#e': [cleanId], limit: 120 },
            {
              onevent: (ev) => {
                if (!active) return
                get().ingestLiveZapEvents(aTag, [ev as Event])
              },
            },
          )
        }

        const streamSub = startLiveStreamSubscription({
          streamCoord: aTag,
          hostPubkey: cleanHost,
          dTag,
          streamRelays: chatRelays,
          activityEventId: latestCached?.eventId,
          maxRelays: MAX_LIVE_CHAT_RELAYS,
          domainId: 'livestream',
          isAllowedEvent: (ev) => !useNostrStore.getState().isEventDeleted(ev),
          onActivityUpdate: (ev: Event) => {
            if (!active) return
            const parsed = parseLiveActivity(ev)
            if (!parsed) return
            attachDynamicZapEventSub(parsed.eventId)
            set((s) => {
              if (s.activeATag !== aTag) return s
              if (!shouldAcceptLiveActivityUpdate(s.activeActivity || undefined, parsed)) return s
              return { activeActivity: parsed }
            })
          },
          onChatOrZapBatch: (batch: Event[]) => {
            if (!active || batch.length === 0) return
            const newMessages: LiveChatMessage[] = []
            const zapEvents: Array<{ id: string; senderPubkey: string; sats: number; createdAt: number }> = []
            const scrapEvents: Array<{ id: string; senderPubkey: string; grains: string; createdAt: number }> = []
            const existingMessages = get().currentChatMessages
            const scrapReceiptTimes = scrapReceiptTimesFromMessages(existingMessages)
            addScrapReceiptTimesFromEvents(scrapReceiptTimes, batch)
            const seenScrapOutpoints = scrapOutpointsFromMessages(existingMessages)

            for (const ev of batch) {
              if (ev.kind === KIND_LIVE_CHAT_MESSAGE) {
                if (isScrapCrossPostChat(ev, scrapReceiptTimes)) continue
                if (seenIds.has(ev.id)) continue
                seenIds.add(ev.id)
                const replyToId = ev.tags.find(
                  (t) => t[0] === 'e' && t[1] && (!t[3] || t[3] === 'reply'),
                )?.[1]
                const senderPubkey = ev.pubkey.toLowerCase()
                queueProfile(senderPubkey)
                newMessages.push({
                  id: ev.id,
                  senderPubkey,
                  content: ev.content || '',
                  tags: ev.tags || [],
                  createdAt: ev.created_at,
                  blockHeight: extractEventBlockHeight(ev),
                  replyToId,
                })
              } else if (ev.kind === 9735) {
                const zapKey = `zap-${ev.id}`
                if (seenIds.has(zapKey)) continue
                seenIds.add(zapKey)
                // Bind the receipt to the stream's declared host (streamerPubkey) — service-authored
                // activities like streamstr.net author the 30311 under their own key; fall back to the
                // aTag author. (see expectedStreamZapRecipient)
                const info = parseZapReceiptInfo(
                  ev,
                  zapRecipientOptionsForStream(get(), aTag, cleanHost),
                )
                if (info.sats <= 0) continue
                queueProfile(info.senderPubkey)
                zapEvents.push({
                  id: zapKey,
                  senderPubkey: info.senderPubkey,
                  sats: info.sats,
                  createdAt: ev.created_at,
                })
                newMessages.push({
                  id: zapKey,
                  senderPubkey: info.senderPubkey,
                  content: info.comment || '',
                  tags: info.tags || [],
                  createdAt: ev.created_at,
                  blockHeight: info.blockHeight ?? extractZapReceiptBlockHeight(ev),
                  isZapAnnouncement: true,
                  zapAmountSats: info.sats,
                })
              } else if (ev.kind === 9323) {
                // kind:9323 L1 Scrap receipt on this stream's `a` coordinate → Scrap alert in chat.
                const scrapKey = `scrap-${ev.id}`
                if (seenIds.has(scrapKey)) continue
                const scrapInfo = parseScrapAnnouncement(ev)
                if (!scrapInfo) continue
                const outpoint = scrapOutpointKey(scrapInfo.txid, scrapInfo.vout)
                if (seenScrapOutpoints.has(outpoint)) continue
                seenScrapOutpoints.add(outpoint)
                seenIds.add(scrapKey)
                queueProfile(scrapInfo.senderPubkey)
                newMessages.push(scrapAnnouncementMessage(ev, scrapInfo))
                scrapEvents.push({
                  id: scrapKey,
                  senderPubkey: scrapInfo.senderPubkey,
                  grains: scrapInfo.amountGrains,
                  createdAt: ev.created_at,
                })
              }
            }

            if (newMessages.length === 0 && zapEvents.length === 0) return
            set((s) => {
              if (s.focusedChatATag !== aTag) return s
              const existingSet = new Set(s.currentChatMessages.map((m) => m.id))
              const toAppend = newMessages.filter((m) => !existingSet.has(m.id))
              const nextMessages =
                toAppend.length > 0
                  ? [...s.currentChatMessages, ...toAppend]
                      .sort((a, b) => a.createdAt - b.createdAt)
                      .slice(-MAX_FOCUSED_CHAT_MESSAGES)
                  : s.currentChatMessages

              const freshZaps = zapEvents.filter((z) => !existingSet.has(z.id))
              let nextZapTotal = s.streamZapTotal
              let nextZappers = s.streamZappers
              if (freshZaps.length > 0) {
                nextZappers = { ...s.streamZappers }
                for (const z of freshZaps) {
                  nextZapTotal += z.sats
                  const prev = nextZappers[z.senderPubkey]
                  nextZappers[z.senderPubkey] = {
                    pubkey: z.senderPubkey,
                    totalSats: (prev?.totalSats || 0) + z.sats,
                    zapCount: (prev?.zapCount || 0) + 1,
                    lastZapAt: Math.max(prev?.lastZapAt || 0, z.createdAt),
                  }
                }
              }

              const freshScraps = scrapEvents.filter((x) => !existingSet.has(x.id))
              const mergedScraps = mergeScrapAggregates(
                s.streamScrapTotalGrains,
                s.streamScrapZappers,
                freshScraps,
              )

              return {
                currentChatMessages: nextMessages,
                streamZapTotal: nextZapTotal,
                streamZappers: nextZappers,
                streamScrapTotalGrains: mergedScraps.totalGrains,
                streamScrapZappers: mergedScraps.zappers,
              }
            })
          },
          registerLivenessDomain: (domain) =>
            useNostrStore.getState().registerLivenessDomain(domain),
          notifyRelayDrop: (domainId, relayUrl) =>
            useNostrStore.getState().notifyLivenessRelayDrop(domainId, relayUrl),
        })
        closers.push(streamSub)
        const unsubActivity = useLiveStore.subscribe((st) => {
          if (!active || st.focusedChatATag !== aTag) return
          const nextId =
            st.activeATag === aTag
              ? st.activeActivity?.eventId
              : st.liveStreams[aTag]?.activity?.eventId
          attachDynamicZapEventSub(nextId)
        })
        const currentNow = get()
        const currentEventId =
          currentNow.activeATag === aTag
            ? currentNow.activeActivity?.eventId
            : currentNow.liveStreams[aTag]?.activity?.eventId
        attachDynamicZapEventSub(currentEventId)
        closers.push({
          close: () => {
            unsubActivity()
            dynamicZapSub?.close()
            dynamicZapSub = null
          },
        })
      } catch {
        // Ignore transient relay lookup failures
      }
    })()

    return () => {
      active = false
      if (profileTimer) clearTimeout(profileTimer)
      for (const c of closers) c.close()
      set((s) =>
        s.focusedChatATag === aTag
          ? {
              focusedChatATag: null,
              focusedChatTitle: null,
              activeChatRelays: [],
              currentChatMessages: [],
              loadingOlderChat: false,
              noMoreOlderChat: false,
              streamZapTotal: 0,
              streamZappers: {},
              streamScrapTotalGrains: '0',
              streamScrapZappers: {},
            }
          : s,
      )
    }
  },

  loadOlderChatMessages: async () => {
    const state = get()
    const aTag = state.focusedChatATag
    if (!aTag || state.loadingOlderChat || state.noMoreOlderChat) return
    const olderATagParts = aTag.split(':')
    const olderHostPubkey =
      olderATagParts.length >= 3 && isValidHex64(olderATagParts[1])
        ? olderATagParts[1].toLowerCase()
        : undefined
    const current = state.currentChatMessages
    if (current.length === 0) return
    if (current.length >= MAX_FOCUSED_CHAT_MESSAGES) {
      set({ noMoreOlderChat: true })
      return
    }

    const oldestTs = current[0].createdAt
    const relays =
      state.activeChatRelays.length > 0
        ? state.activeChatRelays
        : [FIREWISP_RELAY, ...LIVE_DISCOVERY_RELAYS]
    const activityEventId =
      state.activeATag === aTag
        ? state.activeActivity?.eventId
        : state.liveStreams[aTag]?.activity?.eventId

    set({ loadingOlderChat: true })
    try {
      const queries: Array<Promise<Event[]>> = [
        nostrPool.query(
          relays,
          { kinds: [KIND_LIVE_CHAT_MESSAGE, 9735, 9323], '#a': [aTag], until: oldestTs - 1, limit: 150 },
          4000,
        ),
      ]
      if (activityEventId && /^[0-9a-f]{64}$/i.test(activityEventId)) {
        queries.push(
          nostrPool.query(
            relays,
            { kinds: [9735], '#e': [activityEventId.toLowerCase()], until: oldestTs - 1, limit: 80 },
            4000,
          ),
        )
      }

      const batches = await Promise.all(queries)
      const ns = useNostrStore.getState()
      const olderMessages: LiveChatMessage[] = []
      const olderZaps: Array<{ id: string; senderPubkey: string; sats: number; createdAt: number }> = []
      const olderScraps: Array<{ id: string; senderPubkey: string; grains: string; createdAt: number }> = []
      const seenBatch = new Set<string>()
      const senderPks = new Set<string>()
      const flatBatch = batches.flat()
      const existingMessagesForOlder = get().currentChatMessages
      const scrapReceiptTimes = scrapReceiptTimesFromMessages(existingMessagesForOlder)
      addScrapReceiptTimesFromEvents(scrapReceiptTimes, flatBatch)
      const seenScrapOutpoints = scrapOutpointsFromMessages(existingMessagesForOlder)

      for (const ev of flatBatch) {
        if (!ev || seenBatch.has(ev.id)) continue
        seenBatch.add(ev.id)
        if (ns.isEventDeleted(ev)) continue
        if (ev.kind === KIND_LIVE_CHAT_MESSAGE) {
          if (isScrapCrossPostChat(ev, scrapReceiptTimes)) continue
          const replyToId = ev.tags.find(
            (t) => t[0] === 'e' && t[1] && (!t[3] || t[3] === 'reply'),
          )?.[1]
          const senderPubkey = ev.pubkey.toLowerCase()
          senderPks.add(senderPubkey)
          olderMessages.push({
            id: ev.id,
            senderPubkey,
            content: ev.content || '',
            tags: ev.tags || [],
            createdAt: ev.created_at,
            blockHeight: extractEventBlockHeight(ev),
            replyToId,
          })
        } else if (ev.kind === 9735) {
          const zapKey = `zap-${ev.id}`
          // Batch D: bind the receipt to the focused stream's host pubkey (derived from the a-tag).
          const info = parseZapReceiptInfo(
            ev,
            zapRecipientOptionsForStream(get(), aTag, olderHostPubkey),
          )
          if (info.sats <= 0) continue
          senderPks.add(info.senderPubkey)
          olderZaps.push({
            id: zapKey,
            senderPubkey: info.senderPubkey,
            sats: info.sats,
            createdAt: ev.created_at,
          })
          olderMessages.push({
            id: zapKey,
            senderPubkey: info.senderPubkey,
            content: info.comment || '',
            tags: info.tags || [],
            createdAt: ev.created_at,
            blockHeight: info.blockHeight ?? extractZapReceiptBlockHeight(ev),
            isZapAnnouncement: true,
            zapAmountSats: info.sats,
          })
        } else if (ev.kind === 9323) {
          const scrapInfo = parseScrapAnnouncement(ev)
          if (!scrapInfo) continue
          const outpoint = scrapOutpointKey(scrapInfo.txid, scrapInfo.vout)
          if (seenScrapOutpoints.has(outpoint)) continue
          seenScrapOutpoints.add(outpoint)
          senderPks.add(scrapInfo.senderPubkey)
          olderMessages.push(scrapAnnouncementMessage(ev, scrapInfo))
          olderScraps.push({
            id: `scrap-${ev.id}`,
            senderPubkey: scrapInfo.senderPubkey,
            grains: scrapInfo.amountGrains,
            createdAt: ev.created_at,
          })
        }
      }

      if (senderPks.size > 0) {
        void ns.fetchProfiles([...senderPks])
      }

      set((s) => {
        if (s.focusedChatATag !== aTag) return s
        const existingSet = new Set(s.currentChatMessages.map((m) => m.id))
        // Re-check (txid, vout) against the *current* state: a live receipt may have arrived
        // while the older-chat query was in flight, after our pre-query outpoint snapshot.
        const currentOutpoints = scrapOutpointsFromMessages(s.currentChatMessages)
        const isStaleScrapMessage = (m: LiveChatMessage) =>
          Boolean(
            m.isScrapAnnouncement &&
              m.scrapTxid &&
              typeof m.scrapVout === 'number' &&
              currentOutpoints.has(scrapOutpointKey(m.scrapTxid, m.scrapVout)),
          )
        const fresh = olderMessages.filter(
          (m) => !existingSet.has(m.id) && !isStaleScrapMessage(m),
        )
        if (fresh.length === 0) {
          return { loadingOlderChat: false, noMoreOlderChat: true }
        }
        const freshIds = new Set(fresh.map((m) => m.id))
        const merged = [...fresh, ...s.currentChatMessages]
          .sort((a, b) => a.createdAt - b.createdAt)
          .slice(-MAX_FOCUSED_CHAT_MESSAGES)
        const freshZaps = olderZaps.filter((z) => !existingSet.has(z.id))
        let nextTotal = s.streamZapTotal
        let nextZappers = s.streamZappers
        if (freshZaps.length > 0) {
          nextZappers = { ...s.streamZappers }
          for (const z of freshZaps) {
            nextTotal += z.sats
            const prev = nextZappers[z.senderPubkey]
            nextZappers[z.senderPubkey] = {
              pubkey: z.senderPubkey,
              totalSats: (prev?.totalSats || 0) + z.sats,
              zapCount: (prev?.zapCount || 0) + 1,
              lastZapAt: Math.max(prev?.lastZapAt || 0, z.createdAt),
            }
          }
        }
        const freshScraps = olderScraps.filter((x) => freshIds.has(x.id))
        const mergedScraps = mergeScrapAggregates(
          s.streamScrapTotalGrains,
          s.streamScrapZappers,
          freshScraps,
        )
        return {
          currentChatMessages: merged,
          streamZapTotal: nextTotal,
          streamZappers: nextZappers,
          streamScrapTotalGrains: mergedScraps.totalGrains,
          streamScrapZappers: mergedScraps.zappers,
          loadingOlderChat: false,
        }
      })
    } catch {
      set((s) => (s.focusedChatATag === aTag ? { loadingOlderChat: false } : s))
    }
  },

  subscribeMiniChat: (hostPubkey, dTag, naddrRelays = []) => {
    const cleanHost = hostPubkey.toLowerCase()
    const aTag = buildLiveATag(cleanHost, dTag)
    const cached = get().liveStreams[aTag]?.activity || null

    let active = true
    const seenIds = new Set<string>((get().miniChatByATag[aTag] || []).map((m) => m.id))
    const closers: Array<{ close: () => void }> = []

    const profileQueue = new Set<string>()
    let profileTimer: ReturnType<typeof setTimeout> | null = null
    const queueProfile = (pk: string) => {
      profileQueue.add(pk.toLowerCase())
      if (!profileTimer) {
        profileTimer = setTimeout(() => {
          profileTimer = null
          const list = [...profileQueue]
          profileQueue.clear()
          if (list.length > 0) void useNostrStore.getState().fetchProfiles(list)
        }, 350)
      }
    }

    const safeNaddrRelays = naddrRelays
      .map((r) => sanitizePublicRelayUrl(r))
      .filter((r): r is string => Boolean(r))
    const userReads = [
      ...useSettingsStore.getState().getReadRelays(),
      ...useNostrStore.getState().userReadRelays,
    ]
    const knownExistingRelays = [
      ...(get().focusedChatATag === aTag ? get().activeChatRelays : []),
      ...(get().miniChatRelaysByATag[aTag] || []),
    ]
    let discoveredHostRelays: string[] = []
    let latestRelayHints: string[] = [...(cached?.relayHints || [])]
    let extraSubCounter = 0

    const buildRelays = () =>
      mergeLiveChatRelays({
        firewispRelay: FIREWISP_RELAY,
        naddrRelays: safeNaddrRelays,
        relayHints: latestRelayHints,
        hostRelays: [...discoveredHostRelays, ...knownExistingRelays],
        discoveryRelays: LIVE_DISCOVERY_RELAYS,
        userReadRelays: userReads,
        maxRelays: MAX_LIVE_CHAT_RELAYS,
      })

    const initialRelays = buildRelays()
    const subscribedRelays = new Set<string>(initialRelays)
    let currentAllRelays = [...initialRelays]

    set((s) => ({
      miniChatRelaysByATag: {
        ...s.miniChatRelaysByATag,
        [aTag]: currentAllRelays,
      },
    }))

    const ingestBatch = (batch: Event[]) => {
      if (!active || batch.length === 0) return
      const added: LiveChatMessage[] = []
      const existingMini = get().miniChatByATag[aTag] || []
      const scrapReceiptTimes = scrapReceiptTimesFromMessages(existingMini)
      addScrapReceiptTimesFromEvents(scrapReceiptTimes, batch)
      const seenScrapOutpoints = scrapOutpointsFromMessages(existingMini)
      for (const ev of batch) {
        if (ev.kind === KIND_LIVE_CHAT_MESSAGE) {
          if (isScrapCrossPostChat(ev, scrapReceiptTimes)) continue
          if (seenIds.has(ev.id)) continue
          seenIds.add(ev.id)
          const replyToId = ev.tags.find(
            (t) => t[0] === 'e' && t[1] && (!t[3] || t[3] === 'reply'),
          )?.[1]
          const senderPubkey = ev.pubkey.toLowerCase()
          queueProfile(senderPubkey)
          added.push({
            id: ev.id,
            senderPubkey,
            content: ev.content || '',
            tags: ev.tags || [],
            createdAt: ev.created_at,
            blockHeight: extractEventBlockHeight(ev),
            replyToId,
          })
        } else if (ev.kind === 9735) {
          const zapKey = `zap-${ev.id}`
          if (seenIds.has(zapKey)) continue
          seenIds.add(zapKey)
          // Bind the receipt to the stream's declared host (streamerPubkey), falling back to the author.
          const info = parseZapReceiptInfo(
            ev,
            zapRecipientOptionsForStream(get(), aTag, hostPubkey),
          )
          if (info.sats <= 0) continue
          queueProfile(info.senderPubkey)
          added.push({
            id: zapKey,
            senderPubkey: info.senderPubkey,
            content: info.comment || '',
            tags: info.tags || [],
            createdAt: ev.created_at,
            blockHeight: info.blockHeight ?? extractZapReceiptBlockHeight(ev),
            isZapAnnouncement: true,
            zapAmountSats: info.sats,
          })
        } else if (ev.kind === 9323) {
          const scrapKey = `scrap-${ev.id}`
          if (seenIds.has(scrapKey)) continue
          const scrapInfo = parseScrapAnnouncement(ev)
          if (!scrapInfo) continue
          const outpoint = scrapOutpointKey(scrapInfo.txid, scrapInfo.vout)
          if (seenScrapOutpoints.has(outpoint)) continue
          seenScrapOutpoints.add(outpoint)
          seenIds.add(scrapKey)
          queueProfile(scrapInfo.senderPubkey)
          added.push(scrapAnnouncementMessage(ev, scrapInfo))
        }
      }
      if (added.length === 0) return
      set((s) => {
        if (!s.miniPlayers.some((m) => m.aTag === aTag)) return s
        const currentMini = s.miniChatByATag[aTag] || []
        const existingSet = new Set(currentMini.map((m) => m.id))
        const fresh = added.filter((m) => !existingSet.has(m.id))
        if (fresh.length === 0) return s
        return {
          miniChatByATag: {
            ...s.miniChatByATag,
            [aTag]: [...currentMini, ...fresh]
              .sort((a, b) => a.createdAt - b.createdAt)
              .slice(-MAX_MINI_CHAT_MESSAGES),
          },
        }
      })
    }

    let dynamicZapEventId =
      cached?.eventId && /^[0-9a-f]{64}$/i.test(cached.eventId)
        ? cached.eventId.toLowerCase()
        : ''
    let dynamicZapSub: { close: () => void } | null = null

    const attachDynamicZapEventSub = (nextEventId?: string | null, forceResubscribe = false) => {
      if (!active || !nextEventId) return
      const cleanId = nextEventId.trim().toLowerCase()
      if (!/^[0-9a-f]{64}$/.test(cleanId)) return
      if (!forceResubscribe && cleanId === dynamicZapEventId) return
      dynamicZapSub?.close()
      dynamicZapEventId = cleanId
      dynamicZapSub = nostrPool.subscribeVerified(
        currentAllRelays,
        { kinds: [9735], '#e': [cleanId], limit: 120 },
        {
          onevent: (ev) => {
            if (!active) return
            get().ingestLiveZapEvents(aTag, [ev as Event])
          },
        },
      )
    }

    const expandRelaysIfNeeded = (nextHostRelays?: string[], nextRelayHints?: string[]) => {
      if (!active) return
      if (nextHostRelays && nextHostRelays.length > 0) {
        for (const r of nextHostRelays) {
          if (!discoveredHostRelays.includes(r)) discoveredHostRelays.push(r)
        }
      }
      if (nextRelayHints && nextRelayHints.length > 0) {
        for (const r of nextRelayHints) {
          if (!latestRelayHints.includes(r)) latestRelayHints.push(r)
        }
      }
      const merged = buildRelays()
      const extraRelays = merged.filter((r) => !subscribedRelays.has(r))
      if (extraRelays.length === 0) return
      for (const r of extraRelays) subscribedRelays.add(r)
      currentAllRelays = merged
      set((s) => ({
        miniChatRelaysByATag: {
          ...s.miniChatRelaysByATag,
          [aTag]: merged,
        },
      }))

      const extraSub = startLiveStreamSubscription({
        streamCoord: aTag,
        hostPubkey: cleanHost,
        dTag,
        streamRelays: extraRelays,
        activityEventId: dynamicZapEventId || cached?.eventId,
        maxRelays: extraRelays.length,
        domainId: `livestream-mini-extra:${aTag}:${++extraSubCounter}`,
        isAllowedEvent: (ev) => !useNostrStore.getState().isEventDeleted(ev),
        onActivityUpdate: handleActivityUpdate,
        onChatOrZapBatch: ingestBatch,
        registerLivenessDomain: (domain) =>
          useNostrStore.getState().registerLivenessDomain(domain),
        notifyRelayDrop: (domainId, relayUrl) =>
          useNostrStore.getState().notifyLivenessRelayDrop(domainId, relayUrl),
      })
      closers.push(extraSub)
      if (dynamicZapEventId) {
        attachDynamicZapEventSub(dynamicZapEventId, true)
      }
    }

    const handleActivityUpdate = (ev: Event) => {
      if (!active) return
      const parsed = parseLiveActivity(ev)
      if (!parsed) return
      attachDynamicZapEventSub(parsed.eventId)
      if (parsed.relayHints.length > 0) {
        expandRelaysIfNeeded(undefined, parsed.relayHints)
      }
    }

    const miniSub = startLiveStreamSubscription({
      streamCoord: aTag,
      hostPubkey: cleanHost,
      dTag,
      streamRelays: initialRelays,
      activityEventId: cached?.eventId,
      maxRelays: MAX_LIVE_CHAT_RELAYS,
      domainId: `livestream-mini:${aTag}`,
      isAllowedEvent: (ev) => !useNostrStore.getState().isEventDeleted(ev),
      onActivityUpdate: handleActivityUpdate,
      onChatOrZapBatch: ingestBatch,
      registerLivenessDomain: (domain) =>
        useNostrStore.getState().registerLivenessDomain(domain),
      notifyRelayDrop: (domainId, relayUrl) =>
        useNostrStore.getState().notifyLivenessRelayDrop(domainId, relayUrl),
    })
    closers.push(miniSub)

    const unsubActivity = useLiveStore.subscribe((st) => {
      if (!active) return
      const activity = st.liveStreams[aTag]?.activity
      if (!activity) return
      attachDynamicZapEventSub(activity.eventId)
      if (activity.relayHints.length > 0) {
        expandRelaysIfNeeded(undefined, activity.relayHints)
      }
    })

    // Query host/streamer NIP-65 kind:10002 relay list so mini chat receives messages published to host relays
    void (async () => {
      try {
        const relayAuthors =
          cached?.streamerPubkey && cached.streamerPubkey.toLowerCase() !== cleanHost
            ? [cleanHost, cached.streamerPubkey.toLowerCase()]
            : [cleanHost]
        const lookupRelays = [
          ...new Set([
            FIREWISP_RELAY,
            ...safeNaddrRelays,
            ...(cached?.relayHints || []),
            ...LIVE_DISCOVERY_RELAYS,
            ...useSettingsStore.getState().getReadRelays(),
          ]),
        ].slice(0, 10)
        const relayListEvs = await nostrPool.query(
          lookupRelays,
          { kinds: [10002], authors: relayAuthors, limit: relayAuthors.length * 2 },
          2500,
        )
        if (!active) return
        const hostRelays: string[] = []
        for (const ev of relayListEvs) {
          for (const t of ev.tags) {
            if (t[0] !== 'r' || !t[1]) continue
            const clean = sanitizePublicRelayUrl(t[1])
            if (clean && !hostRelays.includes(clean)) hostRelays.push(clean)
          }
        }
        const latestActivity = get().liveStreams[aTag]?.activity
        expandRelaysIfNeeded(hostRelays, latestActivity?.relayHints)
      } catch {
        // Ignore transient NIP-65 lookup errors
      }
    })()

    return () => {
      active = false
      if (profileTimer) clearTimeout(profileTimer)
      unsubActivity()
      dynamicZapSub?.close()
      dynamicZapSub = null
      for (const c of closers) c.close()
    }
  },

  sendChatMessage: async (hostPubkey, dTag, content, replyToId, extraTags = []) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      useAuthStore.getState().openAuthModal()
      throw new Error('Sign in to send chat messages')
    }
    const cleanText = stripTrackingParamsInText(content.trim()).text
    if (!cleanText) return
    if (
      containsNsecSecret(cleanText) ||
      extraTags.some((tag) => tag.some((part) => containsNsecSecret(part)))
    ) {
      throw new Error(NSEC_BLOCK_MESSAGE)
    }

    const cleanHost = hostPubkey.toLowerCase()
    const aTag = buildLiveATag(cleanHost, dTag)
    const state = get()
    const miniRelaysForATag = state.miniChatRelaysByATag[aTag] || []
    const relays =
      state.focusedChatATag === aTag && state.activeChatRelays.length > 0
        ? state.activeChatRelays
        : state.miniPlayers.some((m) => m.aTag === aTag) && miniRelaysForATag.length > 0
          ? miniRelaysForATag
          : mergeLiveChatRelays({
              firewispRelay: FIREWISP_RELAY,
              discoveryRelays: LIVE_DISCOVERY_RELAYS,
              userReadRelays: [
                ...useSettingsStore.getState().getWriteRelays(),
                ...useNostrStore.getState().userWriteRelays,
              ],
            })

    const tags: string[][] = [
      ['a', aTag, relays[0] || ''],
      ['p', cleanHost],
      ...extraTags,
    ]
    for (const pk of extractMentionPubkeysFromContent(cleanText)) {
      if (!tags.some((t) => t[0] === 'p' && t[1]?.toLowerCase() === pk)) {
        tags.push(['p', pk])
      }
    }
    appendNip30EmojiTags(cleanText, tags, useNostrStore.getState().userEmojiLookup)
    if (replyToId) {
      tags.push(['e', replyToId, '', 'reply'])
    }
    if (
      useSettingsStore.getState().blockHeightTagEnabled &&
      !tags.some((t) => t[0]?.toLowerCase() === 'blockheight')
    ) {
      const tip = await getBlockTipForTag()
      if (tip !== null) tags.push(buildBlockHeightTag(tip))
    }

    const signed = await signer.signEvent({
      kind: KIND_LIVE_CHAT_MESSAGE,
      created_at: Math.floor(Date.now() / 1000),
      tags,
      content: cleanText,
    })

    // Optimistic insert (deduplicated for both full stream chat and mini-player chat)
    set((s) => {
      const msg: LiveChatMessage = {
        id: signed.id,
        senderPubkey: signed.pubkey.toLowerCase(),
        content: signed.content,
        tags: signed.tags,
        createdAt: signed.created_at,
        blockHeight: extractEventBlockHeight(signed),
        replyToId,
      }
      const next: Partial<LiveState> = {}
      if (s.focusedChatATag === aTag && !s.currentChatMessages.some((m) => m.id === signed.id)) {
        next.currentChatMessages = [...s.currentChatMessages, msg]
          .sort((a, b) => a.createdAt - b.createdAt)
          .slice(-MAX_FOCUSED_CHAT_MESSAGES)
      }
      if (s.miniPlayers.some((m) => m.aTag === aTag)) {
        const currentMini = s.miniChatByATag[aTag] || []
        if (!currentMini.some((m) => m.id === signed.id)) {
          next.miniChatByATag = {
            ...s.miniChatByATag,
            [aTag]: [...currentMini, msg]
              .sort((a, b) => a.createdAt - b.createdAt)
              .slice(-MAX_MINI_CHAT_MESSAGES),
          }
        }
      }
      return next
    })

    const results = await nostrPool.publish(relays, signed, { fast: true, timeoutMs: 4500 })
    if (!results.some((r) => r.ok)) {
      // Roll back optimistic message if every relay rejected or timed out
      set((s) => ({
        currentChatMessages: s.currentChatMessages.filter((m) => m.id !== signed.id),
        miniChatByATag: s.miniChatByATag[aTag]
          ? {
              ...s.miniChatByATag,
              [aTag]: s.miniChatByATag[aTag].filter((m) => m.id !== signed.id),
            }
          : s.miniChatByATag,
      }))
      throw new Error('Could not deliver chat message to any relay')
    }
  },

  ingestLiveZapEvents: (aTag, events) => {
    if (!aTag || events.length === 0) return
    const ns = useNostrStore.getState()
    const parsedZaps: Array<{
      id: string
      senderPubkey: string
      sats: number
      createdAt: number
      msg: LiveChatMessage
    }> = []
    const senderPubkeys = new Set<string>()

    const seenBatch = new Set<string>()
    const aParts = aTag.split(':')
    const hostPubkey =
      aParts.length >= 3 && isValidHex64(aParts[1]) ? aParts[1].toLowerCase() : undefined
    // The zap recipient is the stream's declared host (streamerPubkey) or the author — not always
    // the aTag author (see expectedStreamZapRecipient). Use it for both the recipient binding and
    // the LNURL provider (authorizedReceiptPubkey) resolution.
    const expectedRecipient = expectedStreamZapRecipient(
      get().liveStreams[aTag]?.activity ??
        (get().activeATag === aTag ? get().activeActivity ?? null : null),
      hostPubkey,
    )
    const strictOnly = useSettingsStore.getState().strictRelayOnly
    const hostLud16 = expectedRecipient ? ns.profiles[expectedRecipient]?.lud16 : undefined
    // Explicit LNURL cache contract (audit run-2 batch A): distinguish an authoritative
    // "resolved, no nostrPubkey" from a transient lookup failure (`failed`, 60 s backoff) —
    // a failed lookup is NOT treated as an authoritative negative.
    const lnurlResolution =
      !strictOnly && hostLud16 ? getLnurlPubkeyResolution(hostLud16) : { status: 'unknown' as const }
    const cachedLnurlPubkey =
      lnurlResolution.status === 'resolved' ? (lnurlResolution.pubkey ?? undefined) : undefined

    for (const ev of events) {
      if (!ev || ev.kind !== 9735 || seenBatch.has(ev.id)) continue
      seenBatch.add(ev.id)
      if (!verifyEvent(ev)) continue
      if (ns.isEventDeleted(ev)) continue
      const info = parseZapReceiptInfo(ev, {
        ...(expectedRecipient ? { expectedRecipientPubkey: expectedRecipient } : {}),
        ...(cachedLnurlPubkey ? { authorizedReceiptPubkey: cachedLnurlPubkey } : {}),
      })
      if (info.sats <= 0) continue

      const zapKey = `zap-${ev.id}`
      senderPubkeys.add(info.senderPubkey)
      parsedZaps.push({
        id: zapKey,
        senderPubkey: info.senderPubkey,
        sats: info.sats,
        createdAt: ev.created_at,
        msg: {
          id: zapKey,
          senderPubkey: info.senderPubkey,
          content: info.comment || '',
          tags: info.tags || [],
          createdAt: ev.created_at,
          blockHeight: info.blockHeight ?? extractZapReceiptBlockHeight(ev),
          isZapAnnouncement: true,
          zapAmountSats: info.sats,
        },
      })
    }

    if (parsedZaps.length === 0) return
    const profilesMap = ns.profiles
    const missingSenders = [...senderPubkeys].filter((pk) => !profilesMap[pk])
    if (missingSenders.length > 0) {
      void ns.fetchProfiles(missingSenders)
    }

    set((s) => {
      const next: Partial<LiveState> = {}

      if (s.focusedChatATag === aTag) {
        const existingSet = new Set(s.currentChatMessages.map((m) => m.id))
        // Freshness for TOTALS comes from the persistent seen-set (not the capped chat array);
        // `existingSet` still prevents duplicate chat messages.
        const fresh = parsedZaps.filter(
          (z) => !existingSet.has(z.id) && markStreamZapTotalSeen(aTag, z.id),
        )
        if (fresh.length > 0) {
          next.currentChatMessages = [...s.currentChatMessages, ...fresh.map((f) => f.msg)]
            .sort((a, b) => a.createdAt - b.createdAt)
            .slice(-MAX_FOCUSED_CHAT_MESSAGES)
          let nextTotal = s.streamZapTotal
          const nextZappers = { ...s.streamZappers }
          for (const z of fresh) {
            nextTotal += z.sats
            const prev = nextZappers[z.senderPubkey]
            nextZappers[z.senderPubkey] = {
              pubkey: z.senderPubkey,
              totalSats: (prev?.totalSats || 0) + z.sats,
              zapCount: (prev?.zapCount || 0) + 1,
              lastZapAt: Math.max(prev?.lastZapAt || 0, z.createdAt),
            }
          }
          next.streamZapTotal = nextTotal
          next.streamZappers = nextZappers
        }
      }

      if (s.miniPlayers.some((m) => m.aTag === aTag)) {
        const currentMini = s.miniChatByATag[aTag] || []
        const existingMini = new Set(currentMini.map((m) => m.id))
        const freshMini = parsedZaps.filter((z) => !existingMini.has(z.id)).map((f) => f.msg)
        if (freshMini.length > 0) {
          next.miniChatByATag = {
            ...s.miniChatByATag,
            [aTag]: [...currentMini, ...freshMini]
              .sort((a, b) => a.createdAt - b.createdAt)
              .slice(-MAX_MINI_CHAT_MESSAGES),
          }
        }
      }

      return next
    })
  },
}))
