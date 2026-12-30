import { create } from 'zustand'
import { verifyEvent, type Event, type UnsignedEvent } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { normalizeRelayUrls, nostrPool, type RelayStatus } from '../nostr/pool'
import { profileLocalCache } from '../nostr/localCache'
import {
  createMultiDomainLivenessWatcher,
  type LivenessDomain,
  type MultiDomainLivenessController,
} from '../nostr/feedLiveness'
import { parseNip65RelayListEvent, relayHealth, type CachedRelayList } from '../nostr/relayHealth'
import {
  computeDeltaOutboxPlan,
  planOutboxFeedRouting,
  selectEngagementRelays,
  startOutboxFeedSubscription,
} from '../nostr/outboxRouter'
import {
  fetchProfilesAndRelayListsStreamed,
  fetchRelayListsBackfill,
} from '../nostr/outboxFetcher'
import {
  buildNotificationsInboxQuery,
  publishWithOutboxFanout,
} from '../nostr/publishOutbox'
import { isValidNotificationScrapReceipt, scrapOutpointKeyOf } from '../nostr/notificationClassifier'
import { isNotificationAddressedToPubkey } from '../nostr/notificationGrouping'
import { verifyZapReceiptEnvelope } from '../nostr/nip57'
import {
  applyDeletionEvent,
  createEmptyDeletionState,
  getEventAddressCoordinate,
  isEventDeleted as checkEventDeleted,
  makeScopedDeletionKey,
} from '../nostr/deletions'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../nostr/nsecGuard'
import {
  CLIENT_TAG_VALUE,
  CURATED_EXPLORE_RELAYS,
  DEFAULT_RELAYS,
  FEED_AUTHOR_CHUNK_SIZE,
  FEED_LOADING_FALLBACK_MS,
  FIREWISP_RELAY,
  MAX_FEED_RELAYS,
  MUTE_DECRYPT_TIMEOUT_MS,
  PROFILES_CACHE_KEY,
  TRENDING_RELAY,
  type RelayEntry,
} from '../constants'
import { areStringSetsEqual } from '../../hooks/useStableFeedSubscription'
import {
  createAuthorProfileBatcher,
  normalizeHashtags,
  pickLatestParameterizedReplaceable,
  pickLatestReplaceable,
  prioritizeAndChunkAuthors,
  startFeedSubscription,
} from './speedPassHelpers'
import { isValidHex64, sanitizePublicHttpsUrl, sanitizePublicRelayUrl, sanitizeRelayUrl } from '../sanitize'
import { minePowAsync } from '../crypto/nip13'
import {
  getFollowWindowSeconds,
  insertSortedUnique,
  normalizeReactionEmoji,
  parseBolt11Sats,
  parseProfileEvent,
  parseZapReceiptInfo,
  type NostrProfile,
} from './nostrStoreHelpers'
export { normalizeReactionEmoji, parseBolt11Sats, parseZapReceiptInfo, type NostrProfile }

import { buildBlockHeightTag, getBlockTipForTag } from '../blockClock'
import { extractEventHashtags, extractReplyRefs } from '../nostr/content'
import { extractMentionPubkeysFromContent } from '../nostr/mentions'
import {
  appendNip30EmojiTags,
  extractNip30EmojiUrl,
  extractShortcode,
  getBuiltinEmoteByKey,
} from '../nostr/customEmotes'
import {
  buildUpdatedUserEmojiListTags,
  buildUserNip30EmojiLookup,
  KIND_EMOJI_SET,
  KIND_USER_EMOJI_LIST,
  MAX_USER_EMOJI_PACKS,
  parseEmojiSetEvent,
  parseUserEmojiListEvent,
  type UserNip30Pack,
} from '../emotes/userEmojiPacks'
import { clearRecentEmotes } from '../../hooks/useEmoteInput'
import { clearArchiveCache } from '../nostr/archiveSearch'
import { clearAllSearchHistory } from '../nostr/searchHelpers'
import { extractQuoteTagsFromContent } from '../nostr/quote'
import {
  applyMuteListMutations,
  buildBud03BlossomListTags,
  buildNip65RelayListTags,
  computeNextReplaceableCreatedAt,
  decryptMuteListContent,
  encryptMuteListTags,
  extractMuteItemsFromTags,
  KIND_BLOSSOM_SERVER_LIST,
  KIND_MUTE_LIST,
  KIND_RELAY_LIST,
  normalizeMuteValue,
  type MuteListMutation,
} from '../nostr/lists'
import { evaluateNoteSpam, foldConfusables, INVISIBLE_CHAR_RE, isTopLevelNote } from '../nostr/spamFilter'
import { parseLiveZapReceipt } from '../nostr/zapsFeed'
import {
  checkReplaceableOverwrite,
  confirmReplaceableOverwrite,
  countMuteListItems,
  recordReplaceableBaseline,
} from '../nostr/replaceableBaseline'
import { fetchGlobalTrendingEvents, mergeTrendingNotes } from '../nostr/trending'
import {
  createGiftWrappedDm,
  createGiftWrappedDmFile,
  createGiftWrappedDmReaction,
  createGiftWrappedFiremail,
  createGiftWrappedGroupDm,
  createGiftWrappedGroupDmReaction,
  KIND_DM_RELAYS,
  parseDmRoomKey,
  unwrapGiftWrapPayload,
  type DecryptedDm,
  type DecryptedDmReaction,
  type Nip17EncryptedFileMeta,
} from '../nostr/nip17'
import type { FiremailDraftAttachment, FiremailMessage } from '../nostr/firemail'
import {
  loadCachedFiremail,
  loadCachedNip17Dms,
  persistFiremailMessages,
  persistNip17Dms,
  wipeAccountMessagingDatabases,
} from '../../messaging/store/dmIndexedDb'
import {
  observeRemoteListEvent,
  recordLocalListPublish,
} from '../nostr/replaceableListAlert'
import { uploadToBlossom } from '../nostr/blossom'
import { createScopedRelayAuthHandler } from '../nostr/nip42'
import { extractDmRelayUrls } from '../nostr/dmView'
import { useAuthStore } from './useAuthStore'
import { useListsStore } from './useListsStore'
import { selectEnabledForYouTopicTags, useSettingsStore, type SidebarFeedMode } from './useSettingsStore'
import { useWotStore } from './useWotStore'
import { FAVORITES_LIST_DTAG, getListFeedDTag, isListFeedKey } from '../nostr/followSets'
import {
  capActiveRelaySetUrls,
  getCustomFeedStorageKey,
  getInterestFeedDTag,
  getRelaySetFeedDTag,
  isAnyCustomFeedKey,
  isInterestFeedKey,
  isRelaySetFeedKey,
  type CustomFeedKey,
} from '../nostr/nip51Sets'
import { stripTrackingParamsInText } from '../nostr/urlClean'

const BOOKMARKS_KEY = 'firewisp_bookmarks_v1'
const SHOW_REPLIES_KEY = 'firewisp_show_replies_v1'
const MAX_CACHED_PROFILES = 400

export type FeedTab =
  | 'foryou'
  | 'conversations'
  | 'global'
  | 'trending'
  | 'zapped'
  | 'firewisp'
  | 'following'
  | 'extended'
  | CustomFeedKey

function loadShowRepliesInFollows(): boolean {
  if (typeof localStorage === 'undefined') return false
  try {
    return localStorage.getItem(SHOW_REPLIES_KEY) === '1'
  } catch {
    return false
  }
}

function saveShowRepliesInFollows(enabled: boolean): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(SHOW_REPLIES_KEY, enabled ? '1' : '0')
  } catch {
    // ignore storage errors
  }
}

function bookmarksStorageKey(pubkey?: string | null): string {
  const clean = pubkey?.trim().toLowerCase() ?? ''
  return clean && isValidHex64(clean) ? `${BOOKMARKS_KEY}:${clean}` : BOOKMARKS_KEY
}

function loadBookmarks(pubkey?: string | null): string[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(bookmarksStorageKey(pubkey))
    return raw ? (JSON.parse(raw) as string[]) : []
  } catch {
    return []
  }
}

function saveBookmarks(ids: readonly string[], pubkey?: string | null): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(bookmarksStorageKey(pubkey), JSON.stringify(ids))
  } catch {
    // ignore quota errors
  }
}

export function clearBookmarksForAccount(pubkey: string): void {
  const clean = pubkey.trim().toLowerCase()
  if (!isValidHex64(clean) || typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(bookmarksStorageKey(clean))
  } catch {
    // ignore storage errors
  }
}

export function clearAllBookmarksStorage(): void {
  if (typeof localStorage === 'undefined') return
  const prefix = `${BOOKMARKS_KEY}:`
  try {
    localStorage.removeItem(BOOKMARKS_KEY)
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i)
      if (k && k.startsWith(prefix)) localStorage.removeItem(k)
    }
  } catch {
    // ignore storage errors
  }
}

function loadCachedProfiles(): Record<string, NostrProfile> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(PROFILES_CACHE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, NostrProfile>) : {}
  } catch {
    return {}
  }
}

let profileSaveTimer: ReturnType<typeof setTimeout> | null = null
function scheduleSaveProfiles() {
  if (typeof localStorage === 'undefined') return
  if (profileSaveTimer) return
  profileSaveTimer = setTimeout(() => {
    profileSaveTimer = null
    try {
      const profiles = useNostrStore.getState().profiles
      const entries = Object.entries(profiles)
      const trimmed =
        entries.length > MAX_CACHED_PROFILES
          ? Object.fromEntries(
              entries
                .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
                .slice(0, MAX_CACHED_PROFILES),
            )
          : profiles
      localStorage.setItem(PROFILES_CACHE_KEY, JSON.stringify(trimmed))
    } catch {
      // ignore quota errors
    }
  }, 1500)
}

export interface NostrState {
  relayStatuses: Record<string, RelayStatus>
  events: Record<string, Event>
  profiles: Record<string, NostrProfile>
  relayLists: Record<string, CachedRelayList>
  follows: string[]
  followedHashtags: string[]
  userReadRelays: string[]
  userWriteRelays: string[]
  userDmRelays: string[]
  bookmarks: string[]

  // Social aggregates
  replyCounts: Record<string, number>
  reactionCounts: Record<string, number>
  reactionEmojiCounts: Record<string, Record<string, number>>
  reactionEmojiUrls: Record<string, Record<string, string>>
  userLiked: Record<string, boolean>
  userReactions: Record<string, Record<string, true>>
  repostCounts: Record<string, number>
  quoteCounts: Record<string, number>
  // targetEventId -> array of the current user's kind-6 repost event IDs (enables NIP-09 undo repost!)
  userRepostIds: Record<string, string[]>
  deletedEventIds: Record<string, boolean>
  // Two-tier NIP-09 deletion state: confirmed bare IDs, pubkey-scoped unseen IDs, addressable ceilings
  confirmedDeletedIds: Record<string, true>
  pendingEventDeletions: Record<string, true>
  addressDeletions: Record<string, number>
  // NIP-09 author-verified deletions: reactive change signal for UI consumers
  deletedByAuthor: Record<string, string[]>
  zapTotalsSats: Record<string, number>
  zapReceiptsByNote: Record<string, NoteZapReceiptEntry[]>
  followsLoaded: boolean
  rawFollowsEvent: Event | null
  rawBookmarksEvent: Event | null
  rawMuteListEvent: Event | null

  // Feed UI state (persisted across route transitions so Back never resets tab!)
  activeFeedTab: FeedTab
  showRepliesInFollows: boolean
  feedRefreshTick: number

  // Feeds
  forYouFeedIds: string[]
  forYouSuppIds: Record<string, boolean>
  firewispFeedIds: string[]
  followingFeedIds: string[]
  extendedFeedIds: string[]
  trendingFeedIds: string[]
  zappedFeedIds: string[]
  globalFeedIds: string[]
  listFeedIds: Record<string, string[]>
  pendingFeedIds: Record<string, string[]>
  oldestFetchedAtByTab: Record<string, number>
  extendedAuthors: string[]
  loadingExtendedGraph: boolean
  loadingMore: boolean
  sidebarFeedIds: Record<string, string[]>
  sidebarFeedLoading: Record<string, boolean>
  notificationIds: string[]
  notificationsLastSeenAt: number
  readNotificationIds: Record<string, true>
  loadingOlderNotifications: boolean
  noMoreOlderNotifications: boolean
  oldestNotificationCursor: number | null
  muteListSyncStatus: 'idle' | 'syncing' | 'synced' | 'locked' | 'empty'
  muteListHasRemoteEncrypted: boolean
  muteListPublishing: boolean
  userEmojiPacks: UserNip30Pack[]
  userEmojiLookup: Record<string, string>
  userEmojiPacksLoading: boolean
  dms: DecryptedDm[]
  dmReactions: Record<string, DecryptedDmReaction[]>
  firemails: FiremailMessage[]
  oldestDmWrapCursor: number | null
  loadingOlderDms: boolean

  loadingFeed: boolean
  powBusyMessage: string | null
  toastMessage: string | null
  pendingShareText: string | null

  setToast: (msg: string | null) => void
  setPendingShareText: (text: string | null) => void
  setActiveFeedTab: (tab: FeedTab) => void
  setShowRepliesInFollows: (show: boolean) => void
  bumpFeedRefresh: () => void
  flushPendingFeed: (tab: FeedTab) => void
  loadOlderFeed: (tab: FeedTab) => Promise<number>
  loadSidebarFeed: (mode: SidebarFeedMode, force?: boolean) => Promise<void>
  initPoolListener: () => () => void
  startLivenessWatcher: () => () => void
  registerLivenessDomain: (domain: LivenessDomain) => () => void
  notifyLivenessRelayDrop: (domainId: string, relayUrl: string) => void
  resyncLiveSubscriptions: (reason?: string) => void
  resyncNotifications: () => void
  ingestEvent: (event: Event) => void
  ingestEventsBatch: (events: readonly Event[]) => void
  hydrateProfilesFromCache: () => Promise<void>
  setExtendedAuthors: (authors: string[]) => void
  fetchProfiles: (pubkeys: string[], options?: { force?: boolean }) => Promise<void>
  loadUserGraph: (pubkey: string) => Promise<void>
  syncMuteList: (pubkey: string) => Promise<{
    publicCount: number
    privateCount: number
    status: 'synced' | 'locked' | 'empty'
  }>
  loadExtendedNetwork: () => Promise<string[]>
  clearFeedTab: (tab: FeedTab) => void
  hydrateAccountBookmarks: (pubkey: string | null) => void
  resetUserSessionSoft: () => void
  resetUserState: () => void
  subscribeFeed: (
    tab: FeedTab,
    opts?: { preserveFeed?: boolean; since?: number },
  ) => () => void
  subscribeNotifications: (
    pubkey: string,
    opts?: { preserveState?: boolean; since?: number },
  ) => () => void
  loadOlderNotifications: (pubkey: string) => Promise<number>
  markNotificationRead: (pubkey: string, eventId: string) => void
  markNotificationsRead: (pubkey: string, latestSec?: number) => void
  subscribeDms: () => () => void
  refreshDms: () => Promise<{ foundCount: number; relayCount: number }>
  loadOlderDms: () => Promise<number>
  sendFiremail: (params: {
    recipientPubkey: string
    subject: string
    bodyText: string
    fromAddress?: string
    toAddress?: string
    inReplyTo?: string
    attachments?: readonly FiremailDraftAttachment[]
  }) => Promise<FiremailMessage>
  updateFiremailDecrypted: (
    mailId: string,
    patch: { bodyText: string; subject: string; attachments: FiremailMessage['attachments'] },
  ) => void
  clearLocalMessagingState: () => Promise<void>

  publishNote: (params: {
    content: string
    extraTags?: string[][]
    replyTo?: Event
    kind?: number
  }) => Promise<Event>
  toggleLike: (target: Event, emoji?: string, customEmojiUrl?: string) => Promise<void>
  toggleRepost: (target: Event) => Promise<void>
  deleteOwnNote: (target: Event, reason?: string) => Promise<boolean>
  loadUserEmojiPacks: (pubkey?: string) => Promise<void>
  saveEmojiToUserList: (shortcode: string, rawUrl: string) => Promise<boolean>
  removeEmojiFromUserList: (shortcode: string) => Promise<boolean>
  toggleFollow: (targetPubkey: string) => Promise<void>
  followMany: (targetPubkeys: readonly string[]) => Promise<number>
  toggleBookmark: (eventId: string) => Promise<void>
  blockPubkey: (targetPubkey: string, displayName?: string) => Promise<{
    synced: boolean
    okCount: number
    totalRelays: number
  }>
  unblockPubkey: (targetPubkey: string, displayName?: string) => Promise<{
    synced: boolean
    okCount: number
    totalRelays: number
  }>
  muteHashtagGlobal: (tag: string) => Promise<{
    synced: boolean
    okCount: number
    totalRelays: number
  }>
  unmuteHashtagGlobal: (tag: string) => Promise<{
    synced: boolean
    okCount: number
    totalRelays: number
  }>
  muteWordGlobal: (word: string) => Promise<{
    synced: boolean
    okCount: number
    totalRelays: number
  }>
  unmuteWordGlobal: (word: string) => Promise<{
    synced: boolean
    okCount: number
    totalRelays: number
  }>
  pushLocalMutesToNostr: () => Promise<{
    pushedCount: number
    okCount: number
    totalRelays: number
  }>
  publishRelayList: (
    relays: RelayEntry[],
    opts?: { force?: boolean },
  ) => Promise<{
    okCount: number
    totalRelays: number
    publishedCount: number
    skipped?: boolean
  }>
  publishBlossomList: (servers: string[]) => Promise<{
    okCount: number
    totalRelays: number
    publishedCount: number
  }>
  sendDm: (
    recipientPubkeyOrRoom: string,
    plaintext: string,
    opts?: { replyToId?: string; subject?: string },
  ) => Promise<DecryptedDm>
  sendDmFile: (
    recipientPubkeyOrRoom: string,
    fileMeta: Nip17EncryptedFileMeta,
    opts?: { replyToId?: string; subject?: string },
  ) => Promise<DecryptedDm>
  sendDmReaction: (
    recipientPubkeyOrRoom: string,
    targetMessageId: string,
    emoji: string,
    emojiUrl?: string,
  ) => Promise<DecryptedDmReaction>
  fetchUserDmRelays: () => Promise<string[]>
  publishDmRelayList: (relayUrls?: readonly string[]) => Promise<{
    okCount: number
    totalRelays: number
  }>

  isEventMuted: (event: Event) => boolean
  isEventDeleted: (
    event:
      | Event
      | (Pick<Event, 'id' | 'pubkey'> & Partial<Pick<Event, 'kind' | 'tags' | 'created_at'>>)
      | string,
  ) => boolean
  getCachedReplies: (targetId: string) => Event[]
}

const NOTIF_SEEN_STORAGE_KEY = 'firewisp_notif_seen_v1'
const MAX_STORED_READ_NOTIF_IDS = 300

interface StoredNotifReadState {
  lastSeenAt: number
  readIds: string[]
}

function loadNotifReadState(pubkey: string): {
  lastSeenAt: number
  readIds: Record<string, true>
} {
  const clean = pubkey.toLowerCase()
  const fallback = Math.floor(Date.now() / 1000) - 12 * 3600
  if (typeof localStorage === 'undefined') return { lastSeenAt: fallback, readIds: {} }
  try {
    const raw = localStorage.getItem(NOTIF_SEEN_STORAGE_KEY)
    if (!raw) return { lastSeenAt: fallback, readIds: {} }
    const map = JSON.parse(raw) as Record<string, unknown>
    const val = map[clean]
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return { lastSeenAt: Math.floor(val), readIds: {} }
    }
    if (val && typeof val === 'object') {
      const entry = val as Partial<StoredNotifReadState>
      const lastSeenAt =
        typeof entry.lastSeenAt === 'number' &&
        Number.isFinite(entry.lastSeenAt) &&
        entry.lastSeenAt > 0
          ? Math.floor(entry.lastSeenAt)
          : fallback
      const readIds: Record<string, true> = {}
      if (Array.isArray(entry.readIds)) {
        for (const id of entry.readIds.slice(-MAX_STORED_READ_NOTIF_IDS)) {
          if (typeof id === 'string' && id.length > 0) readIds[id] = true
        }
      }
      return { lastSeenAt, readIds }
    }
  } catch {
    // ignore storage errors
  }
  return { lastSeenAt: fallback, readIds: {} }
}

function saveNotifReadState(
  pubkey: string,
  lastSeenAt: number,
  readIds: Record<string, true>,
): void {
  const clean = pubkey.toLowerCase()
  if (typeof localStorage === 'undefined') return
  try {
    let map: Record<string, StoredNotifReadState | number> = {}
    const raw = localStorage.getItem(NOTIF_SEEN_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          map[k] = Math.floor(v)
        } else if (v && typeof v === 'object') {
          const e = v as Partial<StoredNotifReadState>
          if (typeof e.lastSeenAt === 'number' && Number.isFinite(e.lastSeenAt)) {
            map[k] = {
              lastSeenAt: Math.floor(e.lastSeenAt),
              readIds: Array.isArray(e.readIds)
                ? e.readIds
                    .filter((id): id is string => typeof id === 'string' && id.length > 0)
                    .slice(-MAX_STORED_READ_NOTIF_IDS)
                : [],
            }
          }
        }
      }
    }
    map[clean] = {
      lastSeenAt: Math.floor(lastSeenAt),
      readIds: Object.keys(readIds).slice(-MAX_STORED_READ_NOTIF_IDS),
    }
    localStorage.setItem(NOTIF_SEEN_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // ignore storage errors
  }
}

// Track last fetch timestamp per pubkey (60s miss cooldown so failed fetches can recover later)
const requestedProfilesAt = new Map<string, number>()
const inFlightProfilePubkeys = new Set<string>()
const MAX_PENDING_FEED_IDS = 200
const MAX_FEED_IDS_CAP = 2_000

let activeUserGraphAbort: AbortController | null = null
let activeProfilesAbort: AbortController | null = null
let activeFeedCleanup: (() => void) | null = null
let activeNotifCleanup: (() => void) | null = null
let activeDmSub: {
  ownerPubkey: string
  refCount: number
  refreshDmRelays?: (nextRelays: string[]) => void
  cleanup: () => void
} | null = null
let activeFeedRelays: string[] = []
let activeNotifRelays: string[] = []

// (txid, vout) outpoints already ingested as kind:9323 notifications — replay with a fresh
// event id must not flood the inbox. Lazily seeded from the current capped notification list.
const notificationScrapOutpoints = new Set<string>()
let notificationScrapOutpointsSeeded = false
let livenessWatcher: MultiDomainLivenessController | null = null
let activeOutboxDeltaSession: {
  activeRelays: Set<string>
  fallbackAuthors: string[]
  since: number
  limitPerRelay: number
  signal: AbortSignal
  onDeltaEvents: (events: Event[]) => void
} | null = null

const replySeen = new Set<string>()
const countedReplyTargets = new Map<string, string>()
const replyIdsByTarget = new Map<string, Set<string>>()
const reactionSeen = new Set<string>()
const repostSeen = new Set<string>()
const quoteSeen = new Set<string>()
const zapSeen = new Set<string>()
export const MAX_SEEN_DM_WRAPS = 10_000
export const MAX_RETAINED_DMS = 2_000
export const MAX_RETAINED_DM_REACTIONS = 3_000
const seenDmWraps = new Set<string>()
const MAX_KIND5_SEEN = 5000
const kind5Seen = new Set<string>()

function recordSeenDmWrap(wrapId: string): void {
  if (seenDmWraps.has(wrapId)) return
  seenDmWraps.add(wrapId)
  if (seenDmWraps.size > MAX_SEEN_DM_WRAPS) {
    const oldest = seenDmWraps.keys().next().value
    if (oldest !== undefined) seenDmWraps.delete(oldest)
  }
}

export function insertDmSorted(
  existing: readonly DecryptedDm[],
  incoming: DecryptedDm,
  cap = MAX_RETAINED_DMS,
): DecryptedDm[] {
  if (existing.some((m) => m.id === incoming.id)) return existing as DecryptedDm[]
  let next: DecryptedDm[]
  if (existing.length === 0 || existing[existing.length - 1].createdAt <= incoming.createdAt) {
    next = [...existing, incoming]
  } else {
    let lo = 0
    let hi = existing.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (existing[mid].createdAt <= incoming.createdAt) lo = mid + 1
      else hi = mid
    }
    next = [...existing.slice(0, lo), incoming, ...existing.slice(lo)]
  }
  return next.length > cap ? next.slice(next.length - cap) : next
}

export function appendDmReactionBounded(
  map: Record<string, DecryptedDmReaction[]>,
  reaction: DecryptedDmReaction,
  maxTotal = MAX_RETAINED_DM_REACTIONS,
): Record<string, DecryptedDmReaction[]> | null {
  const existing = map[reaction.targetMessageId] ?? []
  if (
    existing.some(
      (r) =>
        r.id === reaction.id ||
        (r.senderPubkey === reaction.senderPubkey && r.emoji === reaction.emoji),
    )
  ) {
    return null
  }
  const nextMap: Record<string, DecryptedDmReaction[]> = {
    ...map,
    [reaction.targetMessageId]: [...existing, reaction],
  }
  let total = 0
  const keys = Object.keys(nextMap)
  for (const k of keys) total += nextMap[k].length
  if (total > maxTotal) {
    for (const k of keys) {
      if (total <= maxTotal) break
      if (k === reaction.targetMessageId) continue
      total -= nextMap[k].length
      delete nextMap[k]
    }
    const targetList = nextMap[reaction.targetMessageId]
    if (total > maxTotal && targetList) {
      nextMap[reaction.targetMessageId] = targetList.slice(total - maxTotal)
    }
  }
  return nextMap
}

let lastFollowsRef: string[] | null = null
let cachedFollowsSet = new Set<string>()

function getCompiledFollowsSet(follows: string[]): Set<string> {
  if (follows !== lastFollowsRef) {
    lastFollowsRef = follows
    cachedFollowsSet = new Set(follows.map((f) => f.toLowerCase()))
  }
  return cachedFollowsSet
}

function indexReplyEvent(event: Event): void {
  const refs = extractReplyRefs(event)
  for (const targetId of [refs.replyId, refs.rootId]) {
    if (!targetId || targetId === event.id) continue
    let set = replyIdsByTarget.get(targetId)
    if (!set) {
      set = new Set<string>()
      replyIdsByTarget.set(targetId, set)
    }
    set.add(event.id)
  }
}

function unindexReplyEvent(event: Event): void {
  const refs = extractReplyRefs(event)
  for (const targetId of [refs.replyId, refs.rootId]) {
    if (!targetId) continue
    const set = replyIdsByTarget.get(targetId)
    if (!set) continue
    set.delete(event.id)
    if (set.size === 0) replyIdsByTarget.delete(targetId)
  }
}

let lastMutedPubkeysRef: string[] | null = null
let lastPrivateMutedPubkeysRef: string[] | null = null
let lastMutedHashtagsRef: string[] | null = null
let lastPrivateMutedHashtagsRef: string[] | null = null
let lastMutedWordsRef: string[] | null = null
let lastPrivateMutedWordsRef: string[] | null = null
let lastSubscribedWordListsRef: unknown = null
let cachedMutedPubkeys = new Set<string>()
let cachedMutedHashtags = new Set<string>()
let cachedMutedWords: string[] = []

function getCompiledMuteSets() {
  const st = useSettingsStore.getState()
  if (
    st.mutedPubkeys !== lastMutedPubkeysRef ||
    st.privateMutedPubkeys !== lastPrivateMutedPubkeysRef ||
    st.mutedHashtags !== lastMutedHashtagsRef ||
    st.privateMutedHashtags !== lastPrivateMutedHashtagsRef ||
    st.mutedWords !== lastMutedWordsRef ||
    st.privateMutedWords !== lastPrivateMutedWordsRef ||
    st.subscribedWordLists !== lastSubscribedWordListsRef
  ) {
    lastMutedPubkeysRef = st.mutedPubkeys
    lastPrivateMutedPubkeysRef = st.privateMutedPubkeys
    lastMutedHashtagsRef = st.mutedHashtags
    lastPrivateMutedHashtagsRef = st.privateMutedHashtags
    lastMutedWordsRef = st.mutedWords
    lastPrivateMutedWordsRef = st.privateMutedWords
    lastSubscribedWordListsRef = st.subscribedWordLists
    cachedMutedPubkeys = new Set([...st.mutedPubkeys, ...st.privateMutedPubkeys])
    cachedMutedHashtags = new Set([...st.mutedHashtags, ...st.privateMutedHashtags])
    const subscribedWords = (st.subscribedWordLists ?? []).flatMap((l) => l.words)
    cachedMutedWords = [
      ...new Set(
        [...st.mutedWords, ...st.privateMutedWords, ...subscribedWords].filter(
          (w) => w.length >= 2,
        ),
      ),
    ]
  }
  return {
    mutedPubkeys: cachedMutedPubkeys,
    mutedHashtags: cachedMutedHashtags,
    mutedWords: cachedMutedWords,
  }
}

// RAM-only cache of the latest decrypted NIP-51 kind-10000 private tags (wiped on Sign Out).
// Prevents repeated NIP-07 / Bunker decrypt prompts during consecutive blocks while ALWAYS querying
// relays first so updates made from other Nostr clients are never overwritten.
let decryptedMuteListCache: { eventId: string; privateTags: string[][] } | null = null
let muteMutationTail: Promise<void> = Promise.resolve()

const STREAMING_BATCH_MS = 180
let streamingEventQueue: Event[] = []
let streamingBatchTimer: ReturnType<typeof setTimeout> | null = null

function clearStreamingEventQueue(): void {
  if (streamingBatchTimer) {
    clearTimeout(streamingBatchTimer)
    streamingBatchTimer = null
  }
  streamingEventQueue = []
}

function enqueueStreamingEvent(ev: Event, flushBatch: (events: readonly Event[]) => void): void {
  streamingEventQueue.push(ev)
  if (streamingBatchTimer) return
  streamingBatchTimer = setTimeout(() => {
    streamingBatchTimer = null
    if (streamingEventQueue.length === 0) return
    const batch = streamingEventQueue
    streamingEventQueue = []
    flushBatch(batch)
  }, STREAMING_BATCH_MS)
}

function enqueueMuteMutation<T>(task: () => Promise<T>): Promise<T> {
  const run = muteMutationTail.then(task, task)
  muteMutationTail = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function applyVerifiedMuteTagsToSettings(
  publicTags: readonly string[][],
  privateTags: readonly string[][],
) {
  const pubItems = extractMuteItemsFromTags(publicTags)
  const privItems = extractMuteItemsFromTags(privateTags)
  const st = useSettingsStore.getState()
  if (pubItems.pubkeys.length > 0 || pubItems.hashtags.length > 0 || pubItems.words.length > 0) {
    st.mergeRemoteMutes(pubItems)
  }
  st.setPrivateMutes(privItems)
  // Keep private-only encrypted mutes out of plaintext localStorage so they stay encrypted-only
  // and never appear duplicated in both Settings lists.
  const pubPkSet = new Set(pubItems.pubkeys)
  const pubTagSet = new Set(pubItems.hashtags)
  const pubWordSet = new Set(pubItems.words)
  st.removeLocalMutes({
    pubkeys: privItems.pubkeys.filter((p) => !pubPkSet.has(p)),
    hashtags: privItems.hashtags.filter((t) => !pubTagSet.has(t)),
    words: privItems.words.filter((w) => !pubWordSet.has(w)),
  })
  return { pubItems, privItems }
}

type MuteSyncOutcome = {
  status: 'published' | 'unchanged' | 'locked' | 'no-signer' | 'no-encrypt' | 'relay-failed'
  okCount: number
  totalRelays: number
  error?: string
}

async function mutateNostrMuteList(
  mutations: MuteListMutation[],
  get: () => NostrState,
  set: (partial: Partial<NostrState> | ((s: NostrState) => Partial<NostrState>)) => void,
): Promise<MuteSyncOutcome> {
  const signer = useAuthStore.getState().signer
  if (!signer?.canSign) {
    return { status: 'no-signer', okCount: 0, totalRelays: 0 }
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { status: 'relay-failed', okCount: 0, totalRelays: 0, error: 'Offline' }
  }

  const pubkey = signer.pubkey.toLowerCase()
  set({ muteListPublishing: true })
  try {
    const readRelays = [
      ...new Set([
        ...useSettingsStore.getState().getReadRelays(),
        ...get().userReadRelays,
        ...get().userWriteRelays,
        ...DEFAULT_RELAYS.map((r) => r.url),
      ]),
    ].slice(0, 12)

    const cached = get().rawMuteListEvent
    const hasValidCached = Boolean(cached && cached.pubkey.toLowerCase() === pubkey)

    // If we don't have a cached kind-10000 yet and relays are still connecting, wait briefly
    // before querying so a freshly opened session never mistakes a cold socket for an empty list.
    if (!hasValidCached) {
      const statuses = nostrPool.getStatuses()
      const knownCount = Object.keys(statuses).length
      const hasConnected = readRelays.some((u) => statuses[u] === 'connected')
      if (knownCount > 0 && !hasConnected) {
        await nostrPool.ensureConnected(readRelays.slice(0, 6)).catch(() => {})
      }
    }

    let fetched: Event[] = []
    let queryFailed = false
    try {
      fetched = await nostrPool.query(
        readRelays,
        { kinds: [KIND_MUTE_LIST], authors: [pubkey], limit: 4 },
        4500,
      )
    } catch {
      queryFailed = true
    }

    if (queryFailed && !hasValidCached) {
      return { status: 'relay-failed', okCount: 0, totalRelays: 0 }
    }

    const candidates = hasValidCached && cached ? [...fetched, cached] : fetched
    const baseEvent =
      candidates.length > 0
        ? [...candidates].sort((a, b) => b.created_at - a.created_at)[0]
        : null

    // Fail-closed guard: if we previously detected an encrypted remote mute list for this user
    // and relays returned nothing now, refuse to overwrite it with a fresh list.
    if (!baseEvent && get().muteListHasRemoteEncrypted) {
      return { status: 'locked', okCount: 0, totalRelays: 0 }
    }

    let existingPrivateTags: string[][] = []
    if (baseEvent?.content && baseEvent.content.trim()) {
      if (decryptedMuteListCache && decryptedMuteListCache.eventId === baseEvent.id) {
        existingPrivateTags = decryptedMuteListCache.privateTags.map((t) => [...t])
      } else {
        const dec = await decryptMuteListContent(signer, pubkey, baseEvent.content)
        if (!dec) {
          // CRITICAL FAIL-CLOSED: Never overwrite an encrypted kind-10000 we could not decrypt!
          set({
            rawMuteListEvent: baseEvent,
            muteListHasRemoteEncrypted: true,
            muteListSyncStatus: 'locked',
          })
          return { status: 'locked', okCount: 0, totalRelays: 0 }
        }
        existingPrivateTags = dec.tags
        decryptedMuteListCache = {
          eventId: baseEvent.id,
          privateTags: dec.tags.map((t) => [...t]),
        }
      }
    }

    const { publicTags, privateTags, changed } = applyMuteListMutations({
      publicTags: baseEvent?.tags || [],
      privateTags: existingPrivateTags,
      mutations,
    })

    if (!changed) {
      if (baseEvent && useAuthStore.getState().pubkey?.toLowerCase() === pubkey) {
        set({
          rawMuteListEvent: baseEvent,
          muteListSyncStatus: 'synced',
          muteListHasRemoteEncrypted: privateTags.length > 0,
        })
        applyVerifiedMuteTagsToSettings(publicTags, privateTags)
      }
      return { status: 'unchanged', okCount: 0, totalRelays: 0 }
    }

    let encryptedContent = ''
    try {
      encryptedContent = await encryptMuteListTags(signer, pubkey, privateTags)
    } catch (err) {
      return {
        status: 'no-encrypt',
        okCount: 0,
        totalRelays: 0,
        error: err instanceof Error ? err.message : 'Encryption unavailable',
      }
    }

    const baseMuteCount = baseEvent ? countMuteListItems(baseEvent.tags) : 0
    const nextMuteCount = countMuteListItems(publicTags) + privateTags.length
    const muteWarning = checkReplaceableOverwrite(pubkey, 10000, nextMuteCount, {
      baselineCount: baseMuteCount + existingPrivateTags.length,
    })
    if (!confirmReplaceableOverwrite(muteWarning)) {
      return { status: 'locked', okCount: 0, totalRelays: 0, error: 'Cancelled by user' }
    }

    let signed: Event
    try {
      signed = await signer.signEvent({
        kind: KIND_MUTE_LIST,
        created_at: computeNextReplaceableCreatedAt(baseEvent),
        tags: publicTags,
        content: encryptedContent,
      })
    } catch (err) {
      return {
        status: 'locked',
        okCount: 0,
        totalRelays: 0,
        error: err instanceof Error ? err.message : 'Signing declined',
      }
    }

    const targets = [
      ...new Set([
        ...get().userWriteRelays,
        ...useSettingsStore.getState().getWriteRelays(),
        ...DEFAULT_RELAYS.map((r) => r.url),
      ]),
    ].slice(0, 14)

    const results = await nostrPool.publish(targets, signed)
    const okCount = results.filter((r) => r.ok).length
    if (okCount === 0) {
      return { status: 'relay-failed', okCount: 0, totalRelays: targets.length }
    }

    if (useAuthStore.getState().pubkey?.toLowerCase() !== pubkey) {
      return { status: 'published', okCount, totalRelays: targets.length }
    }

    decryptedMuteListCache = {
      eventId: signed.id,
      privateTags: privateTags.map((t) => [...t]),
    }
    recordReplaceableBaseline(pubkey, 10000, nextMuteCount)
    set({
      rawMuteListEvent: signed,
      muteListSyncStatus: 'synced',
      muteListHasRemoteEncrypted: privateTags.length > 0,
    })
    applyVerifiedMuteTagsToSettings(publicTags, privateTags)
    return { status: 'published', okCount, totalRelays: targets.length }
  } finally {
    set({ muteListPublishing: false })
  }
}

function filterAllFeedSlices(
  s: Pick<
    NostrState,
    | 'forYouFeedIds'
    | 'firewispFeedIds'
    | 'followingFeedIds'
    | 'extendedFeedIds'
    | 'trendingFeedIds'
    | 'zappedFeedIds'
    | 'globalFeedIds'
    | 'listFeedIds'
    | 'pendingFeedIds'
  >,
  keepId: (id: string) => boolean,
): Partial<NostrState> {
  const filterArr = (ids: string[]) => (ids.every(keepId) ? ids : ids.filter(keepId))
  const patch: Partial<NostrState> = {}

  const fy = filterArr(s.forYouFeedIds)
  if (fy !== s.forYouFeedIds) patch.forYouFeedIds = fy
  const fw = filterArr(s.firewispFeedIds)
  if (fw !== s.firewispFeedIds) patch.firewispFeedIds = fw
  const fl = filterArr(s.followingFeedIds)
  if (fl !== s.followingFeedIds) patch.followingFeedIds = fl
  const ex = filterArr(s.extendedFeedIds)
  if (ex !== s.extendedFeedIds) patch.extendedFeedIds = ex
  const tr = filterArr(s.trendingFeedIds)
  if (tr !== s.trendingFeedIds) patch.trendingFeedIds = tr
  const zp = filterArr(s.zappedFeedIds)
  if (zp !== s.zappedFeedIds) patch.zappedFeedIds = zp
  const gl = filterArr(s.globalFeedIds)
  if (gl !== s.globalFeedIds) patch.globalFeedIds = gl

  let nextListFeedIds: Record<string, string[]> | null = null
  for (const [k, list] of Object.entries(s.listFeedIds)) {
    const filtered = filterArr(list)
    if (filtered !== list) {
      nextListFeedIds ??= { ...s.listFeedIds }
      nextListFeedIds[k] = filtered
    }
  }
  if (nextListFeedIds) patch.listFeedIds = nextListFeedIds

  let nextPendingFeedIds: Record<string, string[]> | null = null
  for (const [k, list] of Object.entries(s.pendingFeedIds)) {
    const filtered = filterArr(list)
    if (filtered !== list) {
      nextPendingFeedIds ??= { ...s.pendingFeedIds }
      nextPendingFeedIds[k] = filtered
    }
  }
  if (nextPendingFeedIds) patch.pendingFeedIds = nextPendingFeedIds

  return patch
}

function resolveDmTargetPubkeys(targetKey: string): string[] {
  const roomParts = parseDmRoomKey(targetKey)
  if (roomParts) return roomParts
  if (isValidHex64(targetKey)) return [targetKey.toLowerCase()]
  throw new Error('Invalid recipient pubkey')
}

async function resolveDmPublishTargetsForRecipients(params: {
  cleanRecipients: readonly string[]
  myPubkey: string
  userWriteRelays: string[]
  userReadRelays: string[]
  userDmRelays: string[]
  relayLists: Record<string, CachedRelayList>
  setUserDmRelays: (relays: string[]) => void
}): Promise<{
  relaysByRecipient: Record<string, string[]>
  fallbackRelaysByRecipient: Record<string, string[]>
  selfTargets: string[]
  ownDmRelays: string[]
  writeRelays: string[]
}> {
  const settings = useSettingsStore.getState()
  const writeRelays = [...new Set([...settings.getWriteRelays(), ...params.userWriteRelays])]
  const readRelays = [...new Set([...settings.getReadRelays(), ...params.userReadRelays])].slice(0, 6)
  const recipients = [...new Set(params.cleanRecipients.map((p) => p.toLowerCase()))]
  const relaysByRecipient: Record<string, string[]> = {}
  const nip65ByRecipient: Record<string, string[]> = {}
  const fallbackRelaysByRecipient: Record<string, string[]> = {}
  let ownDmRelays = params.userDmRelays

  if (!settings.strictRelayOnly && recipients.length > 0) {
    try {
      const [recipientEvents, selfEvents] = await Promise.all([
        nostrPool
          .query(
            readRelays,
            {
              kinds: [KIND_DM_RELAYS],
              authors: recipients,
              limit: Math.max(2, recipients.length * 2),
            },
            2500,
          )
          .catch(() => [] as Event[]),
        ownDmRelays.length > 0
          ? Promise.resolve([] as Event[])
          : nostrPool
              .query(readRelays, { kinds: [KIND_DM_RELAYS], authors: [params.myPubkey], limit: 2 }, 2500)
              .catch(() => [] as Event[]),
      ])

      const eventsByAuthor: Record<string, Event[]> = {}
      for (const ev of recipientEvents) {
        const pk = ev.pubkey.toLowerCase()
        if (!eventsByAuthor[pk]) eventsByAuthor[pk] = []
        eventsByAuthor[pk].push(ev)
      }

      const missingNip65Authors: string[] = []
      for (const pk of recipients) {
        const cached = params.relayLists[pk]
        if (cached) {
          const candidates = [...cached.read, ...cached.write]
            .map((u) => sanitizePublicRelayUrl(u))
            .filter((u): u is string => Boolean(u))
          const deduped = [...new Set(candidates)].slice(0, 6)
          if (deduped.length > 0) {
            nip65ByRecipient[pk] = deduped
          }
        }
        const resolved = extractDmRelayUrls(eventsByAuthor[pk] ?? [])
        if (resolved.length > 0) {
          relaysByRecipient[pk] = resolved
          continue
        }
        if (nip65ByRecipient[pk]?.length) {
          relaysByRecipient[pk] = nip65ByRecipient[pk]
          continue
        }
        missingNip65Authors.push(pk)
      }

      if (missingNip65Authors.length > 0) {
        const nip65Events = await nostrPool
          .query(
            readRelays,
            {
              kinds: [10002],
              authors: missingNip65Authors,
              limit: Math.max(2, missingNip65Authors.length * 2),
            },
            2500,
          )
          .catch(() => [] as Event[])
        for (const pk of missingNip65Authors) {
          const latestNip65 = pickLatestReplaceable(
            nip65Events.filter((ev) => ev.kind === 10002 && ev.pubkey.toLowerCase() === pk),
          )
          if (!latestNip65) continue
          const parsed = parseNip65RelayListEvent(latestNip65)
          if (!parsed) continue
          const candidates = [...parsed.read, ...parsed.write]
            .map((u) => sanitizePublicRelayUrl(u))
            .filter((u): u is string => Boolean(u))
          const deduped = [...new Set(candidates)].slice(0, 6)
          if (deduped.length > 0) {
            nip65ByRecipient[pk] = deduped
            relaysByRecipient[pk] = deduped
          }
        }
      }

      if (ownDmRelays.length === 0 && selfEvents.length > 0) {
        const resolvedOwn = extractDmRelayUrls(selfEvents)
        if (resolvedOwn.length > 0) {
          ownDmRelays = resolvedOwn
          params.setUserDmRelays(resolvedOwn)
        }
      }
    } catch {
      // Fallback cleanly to writeRelays
    }
  }

  for (const pk of recipients) {
    if (!relaysByRecipient[pk] || relaysByRecipient[pk].length === 0) {
      relaysByRecipient[pk] = writeRelays
    }
    if (settings.strictRelayOnly) {
      fallbackRelaysByRecipient[pk] = []
      continue
    }
    const primarySet = new Set(relaysByRecipient[pk])
    const fallbackCandidates = [...(nip65ByRecipient[pk] ?? []), ...writeRelays]
      .map((u) => sanitizePublicRelayUrl(u))
      .filter((u): u is string => Boolean(u))
      .filter((u) => !primarySet.has(u))
    fallbackRelaysByRecipient[pk] = [...new Set(fallbackCandidates)].slice(0, 6)
  }
  const selfTargets = settings.strictRelayOnly
    ? [...new Set(writeRelays)].slice(0, 10)
    : [...new Set([...writeRelays, ...ownDmRelays])].slice(0, 10)

  return { relaysByRecipient, fallbackRelaysByRecipient, selfTargets, ownDmRelays, writeRelays }
}

async function publishWrappedDmEvents(params: {
  recipientWraps: ReadonlyArray<{ pubkey: string; wrap: Event }>
  selfWrap: Event
  relaysByRecipient: Record<string, string[]>
  fallbackRelaysByRecipient?: Record<string, string[]>
  writeRelays: string[]
  selfTargets: string[]
  ownDmRelays: string[]
  signer: Parameters<typeof createScopedRelayAuthHandler>[0]['signer']
  fast?: boolean
  errorMessage: string
}): Promise<void> {
  const selfDmOnAuth =
    params.ownDmRelays.length > 0
      ? createScopedRelayAuthHandler({
          allowedRelays: params.ownDmRelays,
          signer: params.signer,
          getActivePubkey: () => useAuthStore.getState().pubkey,
        })
      : undefined
  const recipientOpts = params.fast ? { fast: true } : undefined
  const selfOpts =
    params.fast && selfDmOnAuth
      ? { fast: true, onauth: selfDmOnAuth }
      : selfDmOnAuth
        ? { onauth: selfDmOnAuth }
        : params.fast
          ? { fast: true }
          : undefined

  // Never send NIP-42 AUTH (onauth) to recipient DM relays; selfTargets receives scoped auth only for ownDmRelays.
  const recipientPromises = params.recipientWraps.map(({ pubkey, wrap }) =>
    nostrPool.publish(params.relaysByRecipient[pubkey] ?? params.writeRelays, wrap, recipientOpts),
  )
  const [recipientResults] = await Promise.all([
    Promise.all(recipientPromises),
    nostrPool.publish(params.selfTargets, params.selfWrap, selfOpts),
  ])

  const fallbackPromises: Array<ReturnType<typeof nostrPool.publish>> = []
  for (let i = 0; i < recipientResults.length; i++) {
    if (recipientResults[i]?.some((r) => r.ok)) continue
    const { pubkey, wrap } = params.recipientWraps[i]
    const fallbackRelays = params.fallbackRelaysByRecipient?.[pubkey] ?? []
    if (fallbackRelays.length > 0) {
      fallbackPromises.push(nostrPool.publish(fallbackRelays, wrap, recipientOpts))
    }
  }
  const fallbackResults = fallbackPromises.length > 0 ? await Promise.all(fallbackPromises) : []
  const allBatches = [...recipientResults, ...fallbackResults]

  if (!allBatches.some((batch) => batch.some((r) => r.ok))) {
    const seenHosts = new Set<string>()
    const failureNotes: string[] = []
    for (const r of allBatches.flat()) {
      if (r.ok) continue
      let host = r.relay
      try {
        host = new URL(r.relay).host || r.relay
      } catch {
        // Keep raw relay URL when unparseable
      }
      if (seenHosts.has(host)) continue
      seenHosts.add(host)
      const reason = (r.reason || 'rejected').trim().slice(0, 60)
      failureNotes.push(`${host}: ${reason}`)
      if (failureNotes.length >= 3) break
    }
    throw new Error(
      failureNotes.length > 0
        ? `${params.errorMessage} (${failureNotes.join('; ')})`
        : params.errorMessage,
    )
  }
}

export interface NoteZapReceiptEntry {
  id: string
  senderPubkey: string
  sats: number
  comment?: string
  createdAt: number
}

const MAX_ZAP_RECEIPTS_PER_NOTE = 50

function insertZapReceiptSorted(
  list: NoteZapReceiptEntry[] | undefined,
  entry: NoteZapReceiptEntry,
): NoteZapReceiptEntry[] {
  const base = list ? list.filter((r) => r.id !== entry.id) : []
  base.push(entry)
  base.sort((a, b) => b.sats - a.sats || b.createdAt - a.createdAt)
  return base.length > MAX_ZAP_RECEIPTS_PER_NOTE
    ? base.slice(0, MAX_ZAP_RECEIPTS_PER_NOTE)
    : base
}

export const useNostrStore = create<NostrState>((set, get) => ({
  relayStatuses: {},
  events: {},
  profiles: loadCachedProfiles(),
  relayLists: {},
  follows: [],
  followedHashtags: [],
  userReadRelays: [],
  userWriteRelays: [],
  userDmRelays: [],
  bookmarks: loadBookmarks(),

  replyCounts: {},
  reactionCounts: {},
  reactionEmojiCounts: {},
  reactionEmojiUrls: {},
  userLiked: {},
  userReactions: {},
  repostCounts: {},
  quoteCounts: {},
  userRepostIds: {},
  deletedEventIds: {},
  ...createEmptyDeletionState(),
  deletedByAuthor: {},
  zapTotalsSats: {},
  zapReceiptsByNote: {},
  followsLoaded: false,
  rawFollowsEvent: null,
  rawBookmarksEvent: null,
  rawMuteListEvent: null,

  activeFeedTab: 'foryou',
  showRepliesInFollows: loadShowRepliesInFollows(),
  feedRefreshTick: 0,

  forYouFeedIds: [],
  forYouSuppIds: {},
  firewispFeedIds: [],
  followingFeedIds: [],
  extendedFeedIds: [],
  trendingFeedIds: [],
  zappedFeedIds: [],
  globalFeedIds: [],
  listFeedIds: {},
  pendingFeedIds: {
    foryou: [],
    global: [],
    trending: [],
    zapped: [],
    firewisp: [],
    following: [],
    extended: [],
  },
  oldestFetchedAtByTab: {},
  extendedAuthors: [],
  loadingExtendedGraph: false,
  loadingMore: false,
  sidebarFeedIds: {
    trending: [],
    zapped: [],
    extended: [],
    global: [],
    firewisp: [],
  },
  sidebarFeedLoading: {
    trending: false,
    zapped: false,
    extended: false,
    global: false,
    firewisp: false,
  },
  notificationIds: [],
  notificationsLastSeenAt: 0,
  readNotificationIds: {},
  loadingOlderNotifications: false,
  noMoreOlderNotifications: false,
  oldestNotificationCursor: null,
  muteListSyncStatus: 'idle',
  muteListHasRemoteEncrypted: false,
  muteListPublishing: false,
  userEmojiPacks: [],
  userEmojiLookup: {},
  userEmojiPacksLoading: false,
  dms: [],
  dmReactions: {},
  firemails: [],
  oldestDmWrapCursor: null,
  loadingOlderDms: false,

  loadingFeed: false,
  powBusyMessage: null,
  toastMessage: null,
  pendingShareText: null,

  setToast: (toastMessage) => set({ toastMessage }),
  setPendingShareText: (pendingShareText) => set({ pendingShareText }),
  setActiveFeedTab: (activeFeedTab) => set({ activeFeedTab }),
  setShowRepliesInFollows: (showRepliesInFollows) => {
    saveShowRepliesInFollows(showRepliesInFollows)
    set({ showRepliesInFollows })
  },
  bumpFeedRefresh: () => set((s) => ({ feedRefreshTick: s.feedRefreshTick + 1 })),

  flushPendingFeed: (tab) => {
    set((s) => {
      const pending = s.pendingFeedIds[tab]
      if (!pending || pending.length === 0) return s
      const mergeInto = (current: string[]) => {
        const merged = [...new Set([...pending, ...current])]
        merged.sort((a, b) => (s.events[b]?.created_at || 0) - (s.events[a]?.created_at || 0))
        return merged.slice(0, 500)
      }
      const nextPending = { ...s.pendingFeedIds, [tab]: [] }
      if (isAnyCustomFeedKey(tab)) {
        const storageKey = getCustomFeedStorageKey(tab)
        return {
          listFeedIds: {
            ...s.listFeedIds,
            [storageKey]: mergeInto(s.listFeedIds[storageKey] ?? []),
          },
          pendingFeedIds: nextPending,
        }
      }
      if (tab === 'foryou') {
        return { forYouFeedIds: mergeInto(s.forYouFeedIds), pendingFeedIds: nextPending }
      }
      if (tab === 'firewisp') {
        return { firewispFeedIds: mergeInto(s.firewispFeedIds), pendingFeedIds: nextPending }
      }
      if (tab === 'following') {
        return { followingFeedIds: mergeInto(s.followingFeedIds), pendingFeedIds: nextPending }
      }
      if (tab === 'extended') {
        return { extendedFeedIds: mergeInto(s.extendedFeedIds), pendingFeedIds: nextPending }
      }
      if (tab === 'trending') {
        return {
          trendingFeedIds: [...new Set([...pending, ...s.trendingFeedIds])].slice(0, 200),
          pendingFeedIds: nextPending,
        }
      }
      if (tab === 'zapped') {
        return {
          zappedFeedIds: [...new Set([...pending, ...s.zappedFeedIds])].slice(0, 200),
          pendingFeedIds: nextPending,
        }
      }
      return { globalFeedIds: mergeInto(s.globalFeedIds), pendingFeedIds: nextPending }
    })
  },

  clearFeedTab: (tab) => {
    set((s) => {
      const nextPending = { ...s.pendingFeedIds, [tab]: [] }
      const nextOldest = { ...s.oldestFetchedAtByTab }
      delete nextOldest[tab]
      if (isAnyCustomFeedKey(tab)) {
        const storageKey = getCustomFeedStorageKey(tab)
        return {
          listFeedIds: { ...s.listFeedIds, [storageKey]: [] },
          pendingFeedIds: nextPending,
          oldestFetchedAtByTab: nextOldest,
        }
      }
      if (tab === 'foryou') {
        return {
          forYouFeedIds: [],
          forYouSuppIds: {},
          pendingFeedIds: nextPending,
          oldestFetchedAtByTab: nextOldest,
        }
      }
      if (tab === 'firewisp') {
        return { firewispFeedIds: [], pendingFeedIds: nextPending, oldestFetchedAtByTab: nextOldest }
      }
      if (tab === 'following') {
        return {
          followingFeedIds: [],
          pendingFeedIds: nextPending,
          oldestFetchedAtByTab: nextOldest,
        }
      }
      if (tab === 'extended') {
        return { extendedFeedIds: [], pendingFeedIds: nextPending, oldestFetchedAtByTab: nextOldest }
      }
      if (tab === 'trending') {
        return { trendingFeedIds: [], pendingFeedIds: nextPending, oldestFetchedAtByTab: nextOldest }
      }
      if (tab === 'zapped') {
        return { zappedFeedIds: [], pendingFeedIds: nextPending, oldestFetchedAtByTab: nextOldest }
      }
      return { globalFeedIds: [], pendingFeedIds: nextPending, oldestFetchedAtByTab: nextOldest }
    })
  },

  hydrateAccountBookmarks: (pubkey) => {
    set({ bookmarks: loadBookmarks(pubkey) })
  },

  resetUserSessionSoft: () => {
    if (activeUserGraphAbort) {
      activeUserGraphAbort.abort()
      activeUserGraphAbort = null
    }
    if (activeProfilesAbort) {
      activeProfilesAbort.abort()
      activeProfilesAbort = null
    }
    if (activeFeedCleanup) {
      try {
        activeFeedCleanup()
      } catch {
        // ignore feed cleanup error
      }
      activeFeedCleanup = null
    }
    if (activeNotifCleanup) {
      try {
        activeNotifCleanup()
      } catch {
        // ignore notification cleanup error
      }
      activeNotifCleanup = null
    }
    if (activeDmSub) {
      try {
        activeDmSub.cleanup()
      } catch {
        // ignore DM cleanup error
      }
      activeDmSub = null
    }
    seenDmWraps.clear()
    nostrPool.closeAuthenticatedRelays()
    activeFeedRelays = []
    activeNotifRelays = []
    activeOutboxDeltaSession = null
    clearArchiveCache()
    clearStreamingEventQueue()
    decryptedMuteListCache = null
    const settings = useSettingsStore.getState()
    settings.clearPrivateSessionMutes()
    if (isAnyCustomFeedKey(settings.sidebarFeedMode)) {
      settings.setSidebarFeedMode('trending')
    }
    set((s) => ({
      follows: [],
      followsLoaded: false,
      rawFollowsEvent: null,
      rawBookmarksEvent: null,
      rawMuteListEvent: null,
      followedHashtags: [],
      userReadRelays: [],
      userWriteRelays: [],
      userDmRelays: [],
      bookmarks: [],
      userLiked: {},
      userReactions: {},
      userRepostIds: {},
      loadingFeed: false,
      loadingMore: false,
      loadingExtendedGraph: false,
      powBusyMessage: null,
      activeFeedTab: isAnyCustomFeedKey(s.activeFeedTab) ? 'foryou' : s.activeFeedTab,
      forYouFeedIds: [],
      forYouSuppIds: {},
      followingFeedIds: [],
      extendedFeedIds: [],
      listFeedIds: {},
      oldestFetchedAtByTab: {},
      extendedAuthors: [],
      pendingFeedIds: {
        foryou: [],
        global: s.pendingFeedIds.global ?? [],
        trending: s.pendingFeedIds.trending ?? [],
        zapped: s.pendingFeedIds.zapped ?? [],
        firewisp: s.pendingFeedIds.firewisp ?? [],
        following: [],
        extended: [],
      },
      notificationIds: [],
      notificationsLastSeenAt: 0,
      readNotificationIds: {},
      loadingOlderNotifications: false,
      noMoreOlderNotifications: false,
      oldestNotificationCursor: null,
      muteListSyncStatus: 'idle',
      muteListHasRemoteEncrypted: false,
      muteListPublishing: false,
      userEmojiPacks: [],
      userEmojiLookup: {},
      userEmojiPacksLoading: false,
      dms: [],
      dmReactions: {},
    }))
  },

  resetUserState: () => {
    if (activeUserGraphAbort) {
      activeUserGraphAbort.abort()
      activeUserGraphAbort = null
    }
    if (activeProfilesAbort) {
      activeProfilesAbort.abort()
      activeProfilesAbort = null
    }
    if (activeFeedCleanup) {
      try {
        activeFeedCleanup()
      } catch {
        // ignore feed cleanup error
      }
      activeFeedCleanup = null
    }
    if (activeNotifCleanup) {
      try {
        activeNotifCleanup()
      } catch {
        // ignore notification cleanup error
      }
      activeNotifCleanup = null
    }
    if (activeDmSub) {
      try {
        activeDmSub.cleanup()
      } catch {
        // ignore DM cleanup error
      }
      activeDmSub = null
    }
    activeFeedRelays = []
    activeNotifRelays = []
    activeOutboxDeltaSession = null
    seenDmWraps.clear()
    nostrPool.closeAuthenticatedRelays()
    requestedProfilesAt.clear()
    inFlightProfilePubkeys.clear()
    replySeen.clear()
    countedReplyTargets.clear()
    replyIdsByTarget.clear()
    reactionSeen.clear()
    repostSeen.clear()
    quoteSeen.clear()
    zapSeen.clear()
    kind5Seen.clear()
    lastMutedPubkeysRef = null
    lastFollowsRef = null
    cachedFollowsSet = new Set()
    if (profileSaveTimer) {
      clearTimeout(profileSaveTimer)
      profileSaveTimer = null
    }
    relayHealth.clear()
    void profileLocalCache.clear()
    clearRecentEmotes()
    clearArchiveCache()
    clearStreamingEventQueue()
    decryptedMuteListCache = null
    const settings = useSettingsStore.getState()
    settings.clearPrivateSessionMutes()
    if (isAnyCustomFeedKey(settings.sidebarFeedMode)) {
      settings.setSidebarFeedMode('trending')
    }
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(PROFILES_CACHE_KEY)
        localStorage.removeItem(NOTIF_SEEN_STORAGE_KEY)
      } catch {
        // ignore
      }
    }
    clearAllBookmarksStorage()
    clearAllSearchHistory()
    set((s) => ({
      profiles: {},
      relayLists: {},
      follows: [],
      followsLoaded: false,
      rawFollowsEvent: null,
      rawBookmarksEvent: null,
      rawMuteListEvent: null,
      followedHashtags: [],
      userReadRelays: [],
      userWriteRelays: [],
      userDmRelays: [],
      bookmarks: [],
      userLiked: {},
      userReactions: {},
      userRepostIds: {},
      deletedEventIds: {},
      ...createEmptyDeletionState(),
      deletedByAuthor: {},
      loadingFeed: false,
      loadingMore: false,
      loadingExtendedGraph: false,
      powBusyMessage: null,
      activeFeedTab: isAnyCustomFeedKey(s.activeFeedTab) ? 'foryou' : s.activeFeedTab,
      forYouFeedIds: [],
      forYouSuppIds: {},
      followingFeedIds: [],
      extendedFeedIds: [],
      listFeedIds: {},
      oldestFetchedAtByTab: {},
      extendedAuthors: [],
      sidebarFeedIds: {
        trending: s.sidebarFeedIds.trending ?? [],
        zapped: s.sidebarFeedIds.zapped ?? [],
        extended: [],
        global: s.sidebarFeedIds.global ?? [],
        firewisp: s.sidebarFeedIds.firewisp ?? [],
      },
      sidebarFeedLoading: {
        trending: Boolean(s.sidebarFeedLoading.trending),
        zapped: Boolean(s.sidebarFeedLoading.zapped),
        extended: false,
        global: Boolean(s.sidebarFeedLoading.global),
        firewisp: Boolean(s.sidebarFeedLoading.firewisp),
      },
      pendingFeedIds: {
        foryou: [],
        global: s.pendingFeedIds.global ?? [],
        trending: s.pendingFeedIds.trending ?? [],
        zapped: s.pendingFeedIds.zapped ?? [],
        firewisp: s.pendingFeedIds.firewisp ?? [],
        following: [],
        extended: [],
      },
      notificationIds: [],
      notificationsLastSeenAt: 0,
      readNotificationIds: {},
      loadingOlderNotifications: false,
      noMoreOlderNotifications: false,
      oldestNotificationCursor: null,
      muteListSyncStatus: 'idle',
      muteListHasRemoteEncrypted: false,
      muteListPublishing: false,
      userEmojiPacks: [],
      userEmojiLookup: {},
      userEmojiPacksLoading: false,
      dms: [],
      dmReactions: {},
    }))
  },

  initPoolListener: () => {
    return nostrPool.onStatusChange((relayStatuses) => set({ relayStatuses }))
  },

  startLivenessWatcher: () => {
    livenessWatcher?.dispose()
    const watcher = createMultiDomainLivenessWatcher({
      isRelayOpen: (url) => nostrPool.isRelayOpen(url),
    })
    livenessWatcher = watcher
    const unregFeed = watcher.registerDomain({
      id: 'feed',
      getRelays: () => activeFeedRelays,
      deadRatioThreshold: 0.4,
      onResync: (reason) => get().resyncLiveSubscriptions(reason),
    })
    const unregNotif = watcher.registerDomain({
      id: 'notifications',
      getRelays: () => activeNotifRelays,
      deadRatioThreshold: 0.5,
      onResync: () => get().resyncNotifications(),
    })
    return () => {
      unregFeed()
      unregNotif()
      watcher.dispose()
      if (livenessWatcher === watcher) livenessWatcher = null
    }
  },

  registerLivenessDomain: (domain) => {
    if (!livenessWatcher) return () => {}
    return livenessWatcher.registerDomain(domain)
  },

  notifyLivenessRelayDrop: (domainId, relayUrl) => {
    livenessWatcher?.notifyRelayDrop(domainId, relayUrl)
  },

  resyncLiveSubscriptions: (_reason) => {
    const s = get()
    const tab = s.activeFeedTab
    const customStorageKey = isAnyCustomFeedKey(tab) ? getCustomFeedStorageKey(tab) : null
    const currentIds = customStorageKey
      ? (s.listFeedIds[customStorageKey] ?? [])
      : tab === 'foryou'
        ? s.forYouFeedIds
        : tab === 'firewisp'
          ? s.firewispFeedIds
          : tab === 'following'
            ? s.followingFeedIds
            : tab === 'extended'
              ? s.extendedFeedIds
              : tab === 'trending'
                ? s.trendingFeedIds
                : tab === 'zapped'
                  ? s.zappedFeedIds
                  : s.globalFeedIds
    const newestTs = currentIds.reduce(
      (max, id) => Math.max(max, s.events[id]?.created_at ?? 0),
      0,
    )
    const catchUpSince =
      newestTs > 0 ? Math.max(0, newestTs - 60) : Math.floor(Date.now() / 1000) - 900
    get().subscribeFeed(tab, { preserveFeed: true, since: catchUpSince })
  },

  resyncNotifications: () => {
    const pubkey = useAuthStore.getState().pubkey
    if (!pubkey) return
    const s = get()
    const newestNotifTs = s.notificationIds.reduce(
      (max, id) => Math.max(max, s.events[id]?.created_at ?? 0),
      0,
    )
    const catchUpSince =
      newestNotifTs > 0 ? Math.max(0, newestNotifTs - 60) : Math.floor(Date.now() / 1000) - 900
    get().subscribeNotifications(pubkey, { preserveState: true, since: catchUpSince })
  },

  isEventMuted: (event) => {
    const { mutedPubkeys, mutedHashtags, mutedWords } = getCompiledMuteSets()
    const pk = event.pubkey.toLowerCase()
    if (mutedPubkeys.has(pk)) return true
    if (mutedHashtags.size > 0) {
      const tags = extractEventHashtags(event)
      if (tags.some((t) => mutedHashtags.has(t))) return true
    }
    if (mutedWords.length > 0 && event.content) {
      const stripped = event.content.replace(INVISIBLE_CHAR_RE, '')
      const lower = stripped.toLowerCase()
      const folded = foldConfusables(stripped).toLowerCase()
      if (mutedWords.some((w) => lower.includes(w) || folded.includes(w))) {
        return true
      }
    }
    return false
  },

  isEventDeleted: (target) => {
    const s = get()
    return checkEventDeleted(target, {
      confirmedDeletedIds: s.confirmedDeletedIds,
      pendingEventDeletions: s.pendingEventDeletions,
      addressDeletions: s.addressDeletions,
    })
  },

  getCachedReplies: (targetId) => {
    const ids = replyIdsByTarget.get(targetId)
    if (!ids || ids.size === 0) return []
    const s = get()
    const out: Event[] = []
    for (const id of ids) {
      if (id === targetId) continue
      const ev = s.events[id]
      if (!ev || s.isEventDeleted(ev)) continue
      out.push(ev)
    }
    return out.sort((a, b) => a.created_at - b.created_at)
  },

  ingestEvent: (event) => {
    get().ingestEventsBatch([event])
  },

  ingestEventsBatch: (events) => {
    if (!events || events.length === 0) return
    const state = get()
    const myPubkey = useAuthStore.getState().pubkey?.toLowerCase()

    let nextProfiles: Record<string, NostrProfile> | null = null
    const newlyCachedProfiles: NostrProfile[] = []
    let nextEvents: Record<string, Event> | null = null
    let nextConfirmedDeleted: Record<string, true> | null = null
    let nextPendingDeletions: Record<string, true> | null = null
    let nextAddressDeletions: Record<string, number> | null = null
    let nextUserReposts: Record<string, string[]> | null = null
    let nextRepostCounts: Record<string, number> | null = null
    let nextReactionCounts: Record<string, number> | null = null
    let nextReactionEmojiCounts: Record<string, Record<string, number>> | null = null
    let nextReactionEmojiUrls: Record<string, Record<string, string>> | null = null
    let nextUserLiked: Record<string, boolean> | null = null
    let nextUserReactions: Record<string, Record<string, true>> | null = null
    let nextZapTotalsSats: Record<string, number> | null = null
    let nextZapReceiptsByNote: Record<string, NoteZapReceiptEntry[]> | null = null
    let nextReplyCounts: Record<string, number> | null = null
    let nextQuoteCounts: Record<string, number> | null = null

    const ensureEvents = () => (nextEvents ??= { ...state.events })
    const getConfirmed = () => (nextConfirmedDeleted ??= { ...state.confirmedDeletedIds })
    const getPending = () => (nextPendingDeletions ??= { ...state.pendingEventDeletions })
    const getAddress = () => (nextAddressDeletions ??= { ...state.addressDeletions })
    const readConfirmed = () => nextConfirmedDeleted ?? state.confirmedDeletedIds
    const readPending = () => nextPendingDeletions ?? state.pendingEventDeletions
    const readAddress = () => nextAddressDeletions ?? state.addressDeletions
    const ensureUserReposts = () => (nextUserReposts ??= { ...state.userRepostIds })
    const ensureRepostCounts = () => (nextRepostCounts ??= { ...state.repostCounts })

    const rollbackPurgedEvent = (purged: Event) => {
      if (purged.kind === 7) {
        const targetId = [...purged.tags].reverse().find((t) => t[0] === 'e' && t[1])?.[1]
        if (!targetId) return
        const prevTotal = (nextReactionCounts ?? state.reactionCounts)[targetId] || 0
        if (prevTotal > 0) {
          nextReactionCounts ??= { ...state.reactionCounts }
          nextReactionCounts[targetId] = prevTotal - 1
        }
        const emoji = normalizeReactionEmoji(purged.content || '')
        if (emoji) {
          const curEmojiMap = (nextReactionEmojiCounts ?? state.reactionEmojiCounts)[targetId]
          if (curEmojiMap && curEmojiMap[emoji] !== undefined) {
            nextReactionEmojiCounts ??= { ...state.reactionEmojiCounts }
            const updated = { ...curEmojiMap }
            const nextCnt = updated[emoji] - 1
            if (nextCnt <= 0) delete updated[emoji]
            else updated[emoji] = nextCnt
            nextReactionEmojiCounts[targetId] = updated
          }
          if (myPubkey && purged.pubkey.toLowerCase() === myPubkey) {
            if (emoji === '+' && (nextUserLiked ?? state.userLiked)[targetId]) {
              nextUserLiked ??= { ...state.userLiked }
              delete nextUserLiked[targetId]
            }
            const curMine = (nextUserReactions ?? state.userReactions)[targetId]
            if (curMine && curMine[emoji]) {
              nextUserReactions ??= { ...state.userReactions }
              const updatedMine = { ...curMine }
              delete updatedMine[emoji]
              nextUserReactions[targetId] = updatedMine
            }
          }
        }
        return
      }

      if (purged.kind === 6) {
        const targetId = purged.tags.find((t) => t[0] === 'e' && t[1])?.[1]
        if (!targetId) return
        const curCnt = (nextRepostCounts ?? state.repostCounts)[targetId] || 0
        if (curCnt > 0) {
          const rc = ensureRepostCounts()
          rc[targetId] = curCnt - 1
        }
        if (myPubkey && purged.pubkey.toLowerCase() === myPubkey) {
          const curIds = (nextUserReposts ?? state.userRepostIds)[targetId]
          if (curIds?.includes(purged.id)) {
            ensureUserReposts()[targetId] = curIds.filter((id) => id !== purged.id)
          }
        }
        return
      }

      if (purged.kind === 9735) {
        // Batch D (lb8.note-feed-zap-totals-unverified): decrement only for a fully verified receipt
        // (event signature, signed inner kind:9734 description, desc-hash/amount binding) with a
        // hex-validated, lowercased target id — same basis as the increment path.
        const verified = verifyZapReceiptEnvelope(purged)
        const targetId = verified?.targetEventId
        if (!verified || !targetId) return
        const sats = verified.sats
        if (sats > 0) {
          const prevSats = (nextZapTotalsSats ?? state.zapTotalsSats)[targetId] || 0
          if (prevSats > 0) {
            nextZapTotalsSats ??= { ...state.zapTotalsSats }
            nextZapTotalsSats[targetId] = Math.max(0, prevSats - sats)
          }
        }
        const curZapList = (nextZapReceiptsByNote ?? state.zapReceiptsByNote)[targetId]
        if (curZapList?.some((r) => r.id === purged.id)) {
          nextZapReceiptsByNote ??= { ...state.zapReceiptsByNote }
          const filtered = curZapList.filter((r) => r.id !== purged.id)
          if (filtered.length === 0) delete nextZapReceiptsByNote[targetId]
          else nextZapReceiptsByNote[targetId] = filtered
        }
        return
      }

      if (purged.kind === 1 || purged.kind === 1111) {
        unindexReplyEvent(purged)
        const countedTarget = countedReplyTargets.get(purged.id)
        if (countedTarget) {
          countedReplyTargets.delete(purged.id)
          const prevReplies = (nextReplyCounts ?? state.replyCounts)[countedTarget] || 0
          if (prevReplies > 0) {
            nextReplyCounts ??= { ...state.replyCounts }
            nextReplyCounts[countedTarget] = prevReplies - 1
          }
        }
        const seenQ = new Set<string>()
        for (const t of purged.tags) {
          if (t[0] !== 'q' || !t[1] || !isValidHex64(t[1])) continue
          const qId = t[1].toLowerCase()
          if (seenQ.has(qId)) continue
          seenQ.add(qId)
          const prevQuotes = (nextQuoteCounts ?? state.quoteCounts)[qId] || 0
          if (prevQuotes > 0) {
            nextQuoteCounts ??= { ...state.quoteCounts }
            nextQuoteCounts[qId] = prevQuotes - 1
          }
        }
      }
    }

    // Pass 1: Process NIP-09 kind-5 deletions first with pubkey-scoped unseen tracking & author-verified purges
    const nonDeletions: Event[] = []
    for (const event of events) {
      if (!event?.id) continue
      if (event.kind !== 5) {
        nonDeletions.push(event)
        continue
      }
      if (kind5Seen.has(event.id)) continue
      if (kind5Seen.size >= MAX_KIND5_SEEN) {
        const oldest = kind5Seen.values().next().value
        if (oldest !== undefined) kind5Seen.delete(oldest)
      }
      kind5Seen.add(event.id)

      const applied = applyDeletionEvent(event, nextEvents ?? state.events, {
        getConfirmed,
        getPending,
        getAddress,
        readConfirmed,
        readPending,
        readAddress,
      })

      const purgedIdSet = new Set<string>()
      for (const purged of applied.purgedEvents) {
        purgedIdSet.add(purged.id)
        delete ensureEvents()[purged.id]
        rollbackPurgedEvent(purged)
      }

      const deleterPk = event.pubkey.toLowerCase()
      if (myPubkey && deleterPk === myPubkey) {
        for (const tid of applied.eTagIds) {
          if (purgedIdSet.has(tid)) continue
          const curUserReposts = nextUserReposts ?? state.userRepostIds
          for (const [repostedTarget, ids] of Object.entries(curUserReposts)) {
            if (ids.includes(tid)) {
              const ur = ensureUserReposts()
              const rc = ensureRepostCounts()
              ur[repostedTarget] = (ur[repostedTarget] || ids).filter((id) => id !== tid)
              rc[repostedTarget] = Math.max(0, (rc[repostedTarget] || 1) - 1)
            }
          }
        }
      }
    }

    // Pass 2: Ingest non-deletion events gated by two-tier pubkey-scoped NIP-09 checks
    const spamFilterEnabled = useSettingsStore.getState().spamFilterEnabled
    const followsSet = getCompiledFollowsSet(state.follows)
    for (const event of nonDeletions) {
      const deletionState = {
        confirmedDeletedIds: readConfirmed(),
        pendingEventDeletions: readPending(),
        addressDeletions: readAddress(),
      }
      if (checkEventDeleted(event, deletionState)) {
        if (!deletionState.confirmedDeletedIds[event.id]) {
          getConfirmed()[event.id] = true
        }
        const scopedKey = makeScopedDeletionKey(event.pubkey, event.id)
        if (deletionState.pendingEventDeletions[scopedKey]) {
          delete getPending()[scopedKey]
        }
        continue
      }

      // Kind 0: Profile metadata
      if (event.kind === 0) {
        const pk = event.pubkey.toLowerCase()
        const curProfiles = nextProfiles ?? state.profiles
        const existing = curProfiles[pk] ?? curProfiles[event.pubkey]
        if (existing && existing.updatedAt >= event.created_at) continue
        const parsed = parseProfileEvent(event)
        if (!parsed) continue
        const normalizedProfile: NostrProfile = { ...parsed, pubkey: pk }
        nextProfiles ??= { ...state.profiles }
        nextProfiles[pk] = normalizedProfile
        newlyCachedProfiles.push(normalizedProfile)
        continue
      }

      // Kind 7: Reaction
      if (event.kind === 7) {
        if (reactionSeen.has(event.id)) continue
        reactionSeen.add(event.id)
        const emoji = normalizeReactionEmoji(event.content || '')
        if (!emoji) continue
        const targetId = [...event.tags].reverse().find((t) => t[0] === 'e' && t[1])?.[1]
        if (!targetId) continue
        const builtinEmote = getBuiltinEmoteByKey(emoji)
        const nip30Url = builtinEmote
          ? builtinEmote.localSrc
          : extractNip30EmojiUrl(event.tags, emoji)
        ensureEvents()[event.id] = event
        nextReactionCounts ??= { ...state.reactionCounts }
        nextReactionCounts[targetId] = (nextReactionCounts[targetId] || 0) + 1
        nextReactionEmojiCounts ??= { ...state.reactionEmojiCounts }
        const prevEmojiMap = nextReactionEmojiCounts[targetId] || {}
        nextReactionEmojiCounts[targetId] = {
          ...prevEmojiMap,
          [emoji]: (prevEmojiMap[emoji] || 0) + 1,
        }
        const prevUrlMap = (nextReactionEmojiUrls ?? state.reactionEmojiUrls)[targetId] || {}
        if (nip30Url && !prevUrlMap[emoji]) {
          nextReactionEmojiUrls ??= { ...state.reactionEmojiUrls }
          nextReactionEmojiUrls[targetId] = {
            ...prevUrlMap,
            [emoji]: nip30Url,
          }
        }
        const isMine = Boolean(myPubkey && event.pubkey.toLowerCase() === myPubkey)
        if (isMine) {
          if (emoji === '+') {
            nextUserLiked ??= { ...state.userLiked }
            nextUserLiked[targetId] = true
          }
          nextUserReactions ??= { ...state.userReactions }
          const prevMine = nextUserReactions[targetId] || {}
          nextUserReactions[targetId] = { ...prevMine, [emoji]: true }
        }
        continue
      }

      // Kind 6: Repost
      if (event.kind === 6) {
        const targetId = event.tags.find((t) => t[0] === 'e' && t[1])?.[1]
        // Also parse embedded reposted note ONLY if its cryptographic signature & ID match
        if (event.content && event.content.startsWith('{')) {
          try {
            const inner = JSON.parse(event.content) as Event
            const allowedKind =
              inner?.kind === 1 || inner?.kind === 20 || inner?.kind === 21 || inner?.kind === 22
            if (
              inner?.id &&
              inner?.pubkey &&
              allowedKind &&
              (!targetId || inner.id === targetId) &&
              verifyEvent(inner)
            ) {
              const evMap = nextEvents ?? state.events
              if (!evMap[inner.id] && !checkEventDeleted(inner, deletionState)) {
                ensureEvents()[inner.id] = inner
              }
            }
          } catch {
            // ignore invalid or forged embedded JSON
          }
        }
        if (!targetId || repostSeen.has(event.id)) continue
        repostSeen.add(event.id)
        ensureEvents()[event.id] = event
        const rc = ensureRepostCounts()
        rc[targetId] = (rc[targetId] || 0) + 1
        const isMine = Boolean(myPubkey && event.pubkey.toLowerCase() === myPubkey)
        if (isMine) {
          const ur = ensureUserReposts()
          const existingMine = ur[targetId] || []
          if (!existingMine.includes(event.id)) {
            ur[targetId] = [...existingMine, event.id]
          }
        }
        continue
      }

      // Kind 9735: Zap receipt
      if (event.kind === 9735) {
        if (zapSeen.has(event.id)) continue
        zapSeen.add(event.id)
        // Batch D (lb8.note-feed-zap-totals-unverified): note-feed totals are credited ONLY for a
        // fully verified receipt (verifyZapReceiptEnvelope: event signature, signed inner kind:9734,
        // description-hash or desc-amount binding, exact amount, hex-validated target id).
        const verified = verifyZapReceiptEnvelope(event)
        const targetId = verified?.targetEventId
        if (!verified || !targetId) continue
        ensureEvents()[event.id] = event
        nextZapTotalsSats ??= { ...state.zapTotalsSats }
        nextZapTotalsSats[targetId] = (nextZapTotalsSats[targetId] || 0) + verified.sats
        nextZapReceiptsByNote ??= { ...state.zapReceiptsByNote }
        nextZapReceiptsByNote[targetId] = insertZapReceiptSorted(nextZapReceiptsByNote[targetId], {
          id: event.id,
          senderPubkey: verified.senderPubkey,
          sats: verified.sats,
          ...(verified.comment ? { comment: verified.comment } : {}),
          createdAt: event.created_at,
        })
        continue
      }

      // Standard notes / gallery / comments — count replies and NIP-18 quote references cleanly
      if (event.kind === 1 || event.kind === 1111) {
        const nextQuoteIncrements: string[] = []
        const seenTargetsInEvent = new Set<string>()
        for (const t of event.tags) {
          if (t[0] !== 'q' || !t[1] || !isValidHex64(t[1])) continue
          const targetId = t[1].toLowerCase()
          if (seenTargetsInEvent.has(targetId)) continue
          seenTargetsInEvent.add(targetId)
          const seenKey = `${event.id}:${targetId}`
          if (!quoteSeen.has(seenKey)) {
            quoteSeen.add(seenKey)
            nextQuoteIncrements.push(targetId)
          }
        }

        let countedDirectTarget: string | undefined
        if (!replySeen.has(event.id)) {
          const refs = extractReplyRefs(event)
          if (refs.replyId || refs.rootId) {
            indexReplyEvent(event)
          }
          const directTarget = refs.replyId || refs.rootId
          if (directTarget && directTarget !== event.id) {
            replySeen.add(event.id)
            const excluded =
              state.isEventMuted(event) ||
              (spamFilterEnabled &&
                evaluateNoteSpam(event, { myPubkey, follows: followsSet }).isSpam)
            if (!excluded) {
              countedReplyTargets.set(event.id, directTarget)
              countedDirectTarget = directTarget
            }
          }
        }

        const evMap = nextEvents ?? state.events
        if (countedDirectTarget || nextQuoteIncrements.length > 0 || !evMap[event.id]) {
          if (!evMap[event.id]) {
            ensureEvents()[event.id] = event
          }
          if (countedDirectTarget) {
            nextReplyCounts ??= { ...state.replyCounts }
            nextReplyCounts[countedDirectTarget] = (nextReplyCounts[countedDirectTarget] || 0) + 1
          }
          if (nextQuoteIncrements.length > 0) {
            nextQuoteCounts ??= { ...state.quoteCounts }
            for (const targetId of nextQuoteIncrements) {
              nextQuoteCounts[targetId] = (nextQuoteCounts[targetId] || 0) + 1
            }
          }
        }
        continue
      }

      const evMap = nextEvents ?? state.events
      if (!evMap[event.id]) {
        ensureEvents()[event.id] = event
      }
    }

    if (newlyCachedProfiles.length > 0) {
      profileLocalCache.queuePutMany(newlyCachedProfiles)
      scheduleSaveProfiles()
    }

    const deletionsMutated = Boolean(
      nextConfirmedDeleted || nextPendingDeletions || nextAddressDeletions,
    )

    if (
      !nextProfiles &&
      !nextEvents &&
      !deletionsMutated &&
      !nextUserReposts &&
      !nextRepostCounts &&
      !nextReactionCounts &&
      !nextReactionEmojiCounts &&
      !nextReactionEmojiUrls &&
      !nextUserLiked &&
      !nextUserReactions &&
      !nextZapTotalsSats &&
      !nextZapReceiptsByNote &&
      !nextReplyCounts &&
      !nextQuoteCounts
    ) {
      return
    }

    set((s) => {
      const feedPurgePatch = nextConfirmedDeleted
        ? filterAllFeedSlices(s, (id) => !nextConfirmedDeleted![id])
        : {}

      return {
        ...(nextProfiles ? { profiles: nextProfiles } : {}),
        ...(nextEvents ? { events: nextEvents } : {}),
        ...(nextConfirmedDeleted
          ? {
              confirmedDeletedIds: nextConfirmedDeleted,
              deletedEventIds: nextConfirmedDeleted,
            }
          : {}),
        ...(nextPendingDeletions ? { pendingEventDeletions: nextPendingDeletions } : {}),
        ...(nextAddressDeletions ? { addressDeletions: nextAddressDeletions } : {}),
        ...(deletionsMutated ? { deletedByAuthor: { ...s.deletedByAuthor } } : {}),
        ...(nextUserReposts ? { userRepostIds: nextUserReposts } : {}),
        ...(nextRepostCounts ? { repostCounts: nextRepostCounts } : {}),
        ...(nextReactionCounts ? { reactionCounts: nextReactionCounts } : {}),
        ...(nextReactionEmojiCounts ? { reactionEmojiCounts: nextReactionEmojiCounts } : {}),
        ...(nextReactionEmojiUrls ? { reactionEmojiUrls: nextReactionEmojiUrls } : {}),
        ...(nextUserLiked ? { userLiked: nextUserLiked } : {}),
        ...(nextUserReactions ? { userReactions: nextUserReactions } : {}),
        ...(nextZapTotalsSats ? { zapTotalsSats: nextZapTotalsSats } : {}),
        ...(nextZapReceiptsByNote ? { zapReceiptsByNote: nextZapReceiptsByNote } : {}),
        ...(nextReplyCounts ? { replyCounts: nextReplyCounts } : {}),
        ...(nextQuoteCounts ? { quoteCounts: nextQuoteCounts } : {}),
        ...feedPurgePatch,
      }
    })
  },

  hydrateProfilesFromCache: async () => {
    const startEpoch = profileLocalCache.getEpoch()
    const [cached, cachedRelayLists] = await Promise.all([
      profileLocalCache.getAll(),
      profileLocalCache.loadAllRelayLists(),
    ])
    const cachedRelayEntries = Object.values(cachedRelayLists)
    if (profileLocalCache.getEpoch() !== startEpoch) return
    if (cached.length === 0 && cachedRelayEntries.length === 0) return

    set((s) => {
      if (profileLocalCache.getEpoch() !== startEpoch) return s
      let profilesChanged = false
      const nextProfiles = { ...s.profiles }
      for (const prof of cached) {
        const prev = nextProfiles[prof.pubkey]
        if (!prev || prof.updatedAt > prev.updatedAt) {
          nextProfiles[prof.pubkey] = prof
          profilesChanged = true
        }
      }

      let listsChanged = false
      const nextRelayLists = { ...s.relayLists }
      for (const rl of cachedRelayEntries) {
        const prev = nextRelayLists[rl.pubkey]
        if (!prev || rl.created_at > prev.created_at) {
          nextRelayLists[rl.pubkey] = rl
          listsChanged = true
        }
      }

      if (!profilesChanged && !listsChanged) return s
      return {
        ...(profilesChanged ? { profiles: nextProfiles } : {}),
        ...(listsChanged ? { relayLists: nextRelayLists } : {}),
      }
    })
  },

  setExtendedAuthors: (authors) => {
    if (areStringSetsEqual(get().extendedAuthors, authors)) return
    set({ extendedAuthors: authors })
  },

  fetchProfiles: async (pubkeys, options) => {
    if (!activeProfilesAbort || activeProfilesAbort.signal.aborted) {
      activeProfilesAbort = new AbortController()
    }
    await fetchProfilesAndRelayListsStreamed({
      pubkeys,
      readRelays: useSettingsStore.getState().getReadRelays(),
      userReadRelays: get().userReadRelays,
      existingProfiles: get().profiles,
      existingRelayLists: get().relayLists,
      inFlightPubkeys: inFlightProfilePubkeys,
      requestedAt: requestedProfilesAt,
      force: options?.force,
      pool: nostrPool,
      signal: activeProfilesAbort.signal,
      onProfileBatch: (evs) => get().ingestEventsBatch(evs),
      onRelayListsUpdated: (lists) => {
        if (lists.length === 0 || activeProfilesAbort?.signal.aborted) return
        profileLocalCache.queueRelayLists(lists)
        set((s) => {
          let changed = false
          const next = { ...s.relayLists }
          for (const rl of lists) {
            const prev = next[rl.pubkey]
            if (!prev || rl.created_at > prev.created_at) {
              next[rl.pubkey] = rl
              changed = true
            }
          }
          return changed ? { relayLists: next } : s
        })
      },
    })
  },

  loadUserGraph: async (pubkey) => {
    if (activeUserGraphAbort) {
      activeUserGraphAbort.abort()
    }
    const controller = new AbortController()
    activeUserGraphAbort = controller
    const signal = controller.signal

    const expectedPk = pubkey.toLowerCase()
    const isSameAccount = () => useAuthStore.getState().pubkey?.toLowerCase() === expectedPk
    const relays = useSettingsStore.getState().getReadRelays()
    let committedLoaded = false

    try {
      // Fix A2 & A3: 2 filters inside 1 REQ so large kind-30015 sets cannot evict kind 3/10000/10002;
      // require quorum of 2 fast relays before starting early-EOSE grace window.
      const graphEvents = await nostrPool.queryFast(
        relays,
        [
          {
            kinds: [0, 3, 10000, 10002, 10003, 10015, 10063],
            authors: [pubkey],
            limit: 20,
          },
          {
            kinds: [30015],
            authors: [pubkey],
            limit: 50,
          },
        ],
        {
          maxWaitMs: 3500,
          eoseGraceMs: 650,
          minEoseRelays: Math.min(2, relays.length),
          minEmptyEoseRelays: Math.min(2, relays.length),
          signal,
        },
      )

      if (!isSameAccount() || signal.aborted) return

      const byKind = new Map<number, Event[]>()
      for (const ev of graphEvents) {
        const arr = byKind.get(ev.kind)
        if (arr) arr.push(ev as Event)
        else byKind.set(ev.kind, [ev as Event])
      }

      const latestProfile = pickLatestReplaceable(byKind.get(0) ?? [])
      const latestContacts = pickLatestReplaceable(byKind.get(3) ?? [])
      const latestBookmark = pickLatestReplaceable(byKind.get(10003) ?? [])
      const latestRelayList = pickLatestReplaceable(byKind.get(10002) ?? [])
      const latestBlossom = pickLatestReplaceable(byKind.get(10063) ?? [])
      const interestEvents = [...(byKind.get(10015) ?? []), ...(byKind.get(30015) ?? [])]
      const initialMuteEvents = byKind.get(10000) ?? []

      if (latestProfile) {
        get().ingestEventsBatch([latestProfile])
      }

      // Sync BUD-03 kind-10063 Blossom media server list
      if (latestBlossom) {
        const remoteServers = latestBlossom.tags
          .filter((t) => t[0] === 'server' && t[1])
          .map((t) => t[1].trim())
        if (remoteServers.length > 0) {
          useSettingsStore.getState().mergeRemoteBlossomServers(remoteServers)
        }
      }

      // Parse NIP-65 kind-10002 relays first so mute lists living on user's custom relays are never missed
      let nip65Read: string[] | null = null
      let nip65Write: string[] | null = null
      if (latestRelayList) {
        const readList: string[] = []
        const writeList: string[] = []
        for (const t of latestRelayList.tags) {
          if (t[0] !== 'r' || !t[1]) continue
          const clean = sanitizePublicRelayUrl(t[1])
          if (!clean) continue
          const marker = t[2]
          if (!marker || marker === 'read') readList.push(clean)
          if (!marker || marker === 'write') writeList.push(clean)
        }
        nip65Read = [...new Set(readList)].slice(0, 12)
        nip65Write = [...new Set(writeList)].slice(0, 12)
      }

      let allMuteEvents = initialMuteEvents
      const extraMuteRelays = (nip65Read ?? []).filter((r) => !relays.includes(r)).slice(0, 6)
      if (extraMuteRelays.length > 0) {
        try {
          const extraMutes = await nostrPool.queryFast(
            extraMuteRelays,
            [{ kinds: [10000], authors: [pubkey], limit: 2 }],
            { maxWaitMs: 1200, eoseGraceMs: 300, minEoseRelays: 1, signal },
          )
          if (!isSameAccount() || signal.aborted) return
          if (extraMutes.length > 0) {
            allMuteEvents = [...initialMuteEvents, ...extraMutes.map((e) => e as Event)]
          }
        } catch {
          // ignore extra relay query failure
        }
      }

      // Sync NIP-51 kind-10000 mute list with NIP-07 decryption timeout guard (Fix A5 + D1)
      const latestMute = pickLatestReplaceable(allMuteEvents)
      let muteListHasRemoteEncrypted = false
      let muteListSyncStatus: 'idle' | 'syncing' | 'synced' | 'locked' | 'empty' = 'empty'

      if (latestMute) {
        const pubItems = extractMuteItemsFromTags(latestMute.tags)
        if (pubItems.pubkeys.length > 0 || pubItems.hashtags.length > 0 || pubItems.words.length > 0) {
          useSettingsStore.getState().mergeRemoteMutes(pubItems)
        }

        if (latestMute.content && latestMute.content.trim()) {
          muteListHasRemoteEncrypted = true
          const signer = useAuthStore.getState().signer
          type DecryptRaceOutcome =
            | { status: 'resolved'; result: Awaited<ReturnType<typeof decryptMuteListContent>> }
            | { status: 'rejected' }
            | { status: 'timedOut' }

          const settledDecryptPromise: Promise<Exclude<DecryptRaceOutcome, { status: 'timedOut' }>> =
            decryptMuteListContent(signer, pubkey, latestMute.content).then(
              (result) => ({ status: 'resolved' as const, result }),
              () => ({ status: 'rejected' as const }),
            )

          let timeoutHandle: ReturnType<typeof setTimeout> | null = null
          const timeoutPromise = new Promise<DecryptRaceOutcome>((resolve) => {
            timeoutHandle = setTimeout(() => resolve({ status: 'timedOut' }), MUTE_DECRYPT_TIMEOUT_MS)
          })

          const race = await Promise.race([settledDecryptPromise, timeoutPromise])
          if (timeoutHandle) clearTimeout(timeoutHandle)
          if (!isSameAccount() || signal.aborted) return

          if (race.status === 'resolved' && race.result) {
            decryptedMuteListCache = {
              eventId: latestMute.id,
              privateTags: race.result.tags.map((t) => [...t]),
            }
            applyVerifiedMuteTagsToSettings(latestMute.tags, race.result.tags)
            muteListSyncStatus = 'synced'
          } else {
            muteListSyncStatus = 'locked'
            if (race.status === 'timedOut') {
              void settledDecryptPromise.then((lateOutcome) => {
                if (
                  lateOutcome.status !== 'resolved' ||
                  !lateOutcome.result ||
                  !isSameAccount() ||
                  signal.aborted
                ) {
                  return
                }
                const currentMute = get().rawMuteListEvent
                if (currentMute && currentMute.id !== latestMute.id) return
                decryptedMuteListCache = {
                  eventId: latestMute.id,
                  privateTags: lateOutcome.result.tags.map((t) => [...t]),
                }
                applyVerifiedMuteTagsToSettings(latestMute.tags, lateOutcome.result.tags)
                set((s) => ({
                  muteListSyncStatus: 'synced',
                  ...filterAllFeedSlices(s, (id) => {
                    const ev = s.events[id]
                    return !ev || !get().isEventMuted(ev)
                  }),
                }))
              })
            }
          }
        } else {
          decryptedMuteListCache = { eventId: latestMute.id, privateTags: [] }
          useSettingsStore.getState().setPrivateMutes({ pubkeys: [], hashtags: [], words: [] })
          muteListHasRemoteEncrypted = false
          muteListSyncStatus = 'synced'
        }
      }

      if (!isSameAccount() || signal.aborted) return

      let followedHashtags: string[] | null = null
      if (interestEvents.length > 0) {
        const latestInterest = pickLatestParameterizedReplaceable(interestEvents)
        const tagSet = new Set<string>()
        for (const ev of latestInterest.values()) {
          for (const clean of extractEventHashtags(ev)) {
            tagSet.add(clean)
          }
        }
        followedHashtags = [...tagSet].slice(0, 40)
      }

      let nextFollows: string[] | null = null
      if (latestContacts) {
        nextFollows = [
          ...new Set(
            latestContacts.tags
              .filter((t) => t[0] === 'p' && t[1] && /^[0-9a-f]{64}$/i.test(t[1]))
              .map((t) => t[1].toLowerCase()),
          ),
        ]
        recordReplaceableBaseline(pubkey, 3, nextFollows.length)
        observeRemoteListEvent({
          pubkey,
          kind: 3,
          createdAt: latestContacts.created_at,
          items: nextFollows,
        })
      }
      if (latestMute) {
        const muteItems = latestMute.tags
          .filter((t) => (t[0] === 'p' || t[0] === 't' || t[0] === 'word' || t[0] === 'e') && t[1])
          .map((t) => `${t[0]}:${t[1].toLowerCase()}`)
        observeRemoteListEvent({
          pubkey,
          kind: 10000,
          createdAt: latestMute.created_at,
          items: muteItems,
        })
      }

      let nextBookmarks: string[] | null = null
      if (latestBookmark) {
        const remoteIds = latestBookmark.tags
          .filter((t) => t[0] === 'e' && t[1])
          .map((t) => t[1])
        nextBookmarks = [...new Set([...remoteIds, ...get().bookmarks])]
        saveBookmarks(nextBookmarks, pubkey)
      }

      committedLoaded = true
      set((s) => ({
        ...(nip65Read !== null ? { userReadRelays: nip65Read, userWriteRelays: nip65Write ?? s.userWriteRelays } : {}),
        ...(latestMute ? { rawMuteListEvent: latestMute } : {}),
        muteListHasRemoteEncrypted,
        muteListSyncStatus,
        ...(followedHashtags !== null ? { followedHashtags } : {}),
        ...(latestContacts && nextFollows !== null
          ? {
              follows: nextFollows,
              rawFollowsEvent: latestContacts,
              forYouFeedIds: [],
              forYouSuppIds: {},
            }
          : {}),
        ...(latestBookmark && nextBookmarks !== null
          ? { bookmarks: nextBookmarks, rawBookmarksEvent: latestBookmark }
          : {}),
        followsLoaded: true,
      }))

      void get().loadUserEmojiPacks(pubkey)

      if (nextFollows && nextFollows.length > 0) {
        void get().fetchProfiles([pubkey, ...nextFollows.slice(0, 100)])
        if (!activeProfilesAbort || activeProfilesAbort.signal.aborted) {
          activeProfilesAbort = new AbortController()
        }
        const backfillSignal = activeProfilesAbort.signal
        void fetchRelayListsBackfill({
          pubkeys: nextFollows,
          existingRelayLists: get().relayLists,
          userReadRelays: get().userReadRelays,
          defaultRelays: DEFAULT_RELAYS.filter((r) => r.read).map((r) => r.url),
          pool: nostrPool,
          signal: backfillSignal,
          onRelayListsUpdated: (lists) => {
            if (lists.length === 0 || !isSameAccount() || backfillSignal.aborted) return
            profileLocalCache.queueRelayLists(lists)
            set((s) => {
              let changed = false
              const next = { ...s.relayLists }
              for (const rl of lists) {
                const prev = next[rl.pubkey]
                if (!prev || rl.created_at > prev.created_at) {
                  next[rl.pubkey] = rl
                  changed = true
                }
              }
              return changed ? { relayLists: next } : s
            })
          },
        }).then((updatedLists) => {
          if (
            updatedLists.length === 0 ||
            !isSameAccount() ||
            backfillSignal.aborted ||
            !activeOutboxDeltaSession ||
            activeOutboxDeltaSession.signal.aborted
          ) {
            return
          }
          const sess = activeOutboxDeltaSession
          const deltaPlan = computeDeltaOutboxPlan({
            previouslyFallbackAuthors: sess.fallbackAuthors,
            activeRelays: sess.activeRelays,
            updatedRelayLists: get().relayLists,
            directFollows: new Set(get().follows.map((p) => p.toLowerCase())),
            getHealthWeight: (u) => relayHealth.getHealthWeight(u),
            kinds: [1, 6, 20, 21, 22, 1068, 6969],
            since: sess.since,
            limitPerRelay: Math.max(80, sess.limitPerRelay),
          })
          if (deltaPlan.size === 0) return
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('fw:outbox-delta', {
                detail: { phase: 'start', relays: Array.from(deltaPlan.keys()) },
              }),
            )
          }
          const deltaTasks: Promise<void>[] = []
          for (const [relayUrl, filters] of deltaPlan) {
            deltaTasks.push(
              nostrPool
                .queryFast([relayUrl], filters, {
                  maxWaitMs: 3000,
                  eoseGraceMs: 350,
                  signal: sess.signal,
                })
                .then((evs) => {
                  if (!sess.signal.aborted && evs.length > 0) {
                    sess.onDeltaEvents(evs as Event[])
                  }
                })
                .catch(() => {}),
            )
          }
          void Promise.allSettled(deltaTasks).then(() => {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('fw:outbox-delta', { detail: { phase: 'end' } }))
            }
          })
        })
      } else {
        void get().fetchProfiles([pubkey])
      }
    } finally {
      if (!committedLoaded && isSameAccount() && !signal.aborted) {
        set({ followsLoaded: true })
      }
    }
  },

  syncMuteList: async (pubkey) => {
    const expectedPk = pubkey.toLowerCase()
    const isSameAccount = () => useAuthStore.getState().pubkey?.toLowerCase() === expectedPk
    set({ muteListSyncStatus: 'syncing' })
    const relays = [
      ...new Set([
        ...useSettingsStore.getState().getReadRelays(),
        ...get().userReadRelays,
        ...get().userWriteRelays,
      ]),
    ].slice(0, 12)
    try {
      const muteEvents = await nostrPool.query(
        relays,
        { kinds: [KIND_MUTE_LIST], authors: [pubkey], limit: 4 },
        4500,
      )
      if (!isSameAccount()) {
        return { publicCount: 0, privateCount: 0, status: 'empty' }
      }
      if (muteEvents.length === 0) {
        set({ muteListSyncStatus: 'empty', muteListHasRemoteEncrypted: false })
        return { publicCount: 0, privateCount: 0, status: 'empty' }
      }
      const latestMute = [...muteEvents].sort((a, b) => b.created_at - a.created_at)[0]
      set({ rawMuteListEvent: latestMute })
      const pubItems = extractMuteItemsFromTags(latestMute.tags)
      if (pubItems.pubkeys.length > 0 || pubItems.hashtags.length > 0 || pubItems.words.length > 0) {
        useSettingsStore.getState().mergeRemoteMutes(pubItems)
      }
      if (!latestMute.content || !latestMute.content.trim()) {
        decryptedMuteListCache = { eventId: latestMute.id, privateTags: [] }
        useSettingsStore.getState().setPrivateMutes({ pubkeys: [], hashtags: [], words: [] })
        recordReplaceableBaseline(pubkey, 10000, countMuteListItems(latestMute.tags))
        set({ muteListSyncStatus: 'synced', muteListHasRemoteEncrypted: false })
        return { publicCount: pubItems.pubkeys.length, privateCount: 0, status: 'synced' }
      }
      set({ muteListHasRemoteEncrypted: true })
      const signer = useAuthStore.getState().signer
      const dec = await decryptMuteListContent(signer, pubkey, latestMute.content)
      if (!isSameAccount()) {
        return { publicCount: pubItems.pubkeys.length, privateCount: 0, status: 'locked' }
      }
      if (!dec) {
        set({ muteListSyncStatus: 'locked' })
        return { publicCount: pubItems.pubkeys.length, privateCount: 0, status: 'locked' }
      }
      decryptedMuteListCache = {
        eventId: latestMute.id,
        privateTags: dec.tags.map((t) => [...t]),
      }
      const { privItems } = applyVerifiedMuteTagsToSettings(latestMute.tags, dec.tags)
      recordReplaceableBaseline(
        pubkey,
        10000,
        countMuteListItems(latestMute.tags) + dec.tags.length,
      )
      set({ muteListSyncStatus: 'synced' })
      return {
        publicCount: pubItems.pubkeys.length,
        privateCount: privItems.pubkeys.length,
        status: 'synced',
      }
    } catch {
      if (isSameAccount()) set({ muteListSyncStatus: 'locked' })
      return { publicCount: 0, privateCount: 0, status: 'locked' }
    }
  },

  loadExtendedNetwork: async () => {
    const existing = get().extendedAuthors
    if (existing.length > 0 || get().loadingExtendedGraph) return existing
    const follows = get().follows
    const startPk = useAuthStore.getState().pubkey?.toLowerCase() || ''
    if (!startPk || follows.length === 0) return []
    set({ loadingExtendedGraph: true })
    try {
      const relays = [
        ...new Set([...useSettingsStore.getState().getReadRelays(), ...get().userReadRelays]),
      ].slice(0, 10)
      const qualified = await useWotStore.getState().refreshWotGraph({
        ownerPubkey: startPk,
        follows,
        relays,
        force: false,
      })
      if ((useAuthStore.getState().pubkey?.toLowerCase() || '') !== startPk) {
        return []
      }
      get().setExtendedAuthors(qualified)
      return qualified
    } finally {
      set({ loadingExtendedGraph: false })
    }
  },

  loadSidebarFeed: async (mode, force = false) => {
    if (get().sidebarFeedLoading[mode]) return
    if (!force && (get().sidebarFeedIds[mode]?.length ?? 0) > 0) return

    set((s) => ({
      sidebarFeedLoading: { ...s.sidebarFeedLoading, [mode]: true },
    }))

    try {
      const settings = useSettingsStore.getState()
      const readRelays = [...new Set([...settings.getReadRelays(), ...get().userReadRelays])].slice(0, 8)
      const myPubkey = useAuthStore.getState().pubkey
      const followSet = new Set(get().follows.map((p) => p.toLowerCase()))
      const picked: Event[] = []
      const seenIds = new Set<string>()
      const seenContent = new Map<string, Set<string>>()
      const authorCounts = new Map<string, number>()

      const hasReadableContent = (ev: Event, minChars: number) => {
        const textOnly = ev.content
          .replace(/https?:\/\/[^\s]+/gi, '')
          .replace(/nostr:[0-9a-z]+/gi, '')
          .trim()
        const hasMedia =
          /https?:\/\/[^\s]+\.(png|jpe?g|gif|webp|avif|jxl|mp4|webm|mov)/i.test(ev.content) ||
          /youtu(?:\.be|be\.com)/i.test(ev.content)
        return textOnly.length >= minChars || hasMedia
      }

      if (mode === 'trending') {
        const since48h = Math.floor(Date.now() / 1000) - 48 * 3600
        const [globalBundle, relayRaw] = await Promise.all([
          fetchGlobalTrendingEvents(4000),
          nostrPool.query([TRENDING_RELAY], { kinds: [1], since: since48h, limit: 60 }, 4000),
        ])

        get().ingestEventsBatch([...globalBundle.profiles, ...globalBundle.zaps])

        const mergedCandidates = mergeTrendingNotes({
          hotNotes: globalBundle.hotNotes,
          trending24hNotes: globalBundle.trending24hNotes,
          relayTrendingNotes: relayRaw,
          maxPerAuthor: 1,
          limit: 80,
        })

        for (const ev of mergedCandidates) {
          if (seenIds.has(ev.id) || !isTopLevelNote(ev) || get().isEventMuted(ev)) continue
          const pk = ev.pubkey.toLowerCase()
          if ((authorCounts.get(pk) || 0) >= 1) continue
          const verdict = evaluateNoteSpam(ev, { seenContentAuthors: seenContent, maxPerAuthor: 1 })
          if (verdict.isSpam) continue
          if (!hasReadableContent(ev, 20)) continue
          seenIds.add(ev.id)
          authorCounts.set(pk, 1)
          picked.push(ev)
          if (picked.length >= 6) break
        }
      } else if (mode === 'extended') {
        let extendedAuthors = get().extendedAuthors
        if (extendedAuthors.length === 0 && get().follows.length > 0) {
          extendedAuthors = await get().loadExtendedNetwork()
        }
        if (extendedAuthors.length > 0) {
          const allowed = new Set(extendedAuthors.map((p) => p.toLowerCase()))
          const raw = await nostrPool.query(
            readRelays,
            { kinds: [1], authors: extendedAuthors.slice(0, 150), limit: 60 },
            4000,
          )
          const sorted = [...raw].sort((a, b) => b.created_at - a.created_at)
          for (const ev of sorted) {
            const pk = ev.pubkey.toLowerCase()
            if (!allowed.has(pk) || seenIds.has(ev.id) || !isTopLevelNote(ev) || get().isEventMuted(ev)) {
              continue
            }
            if ((authorCounts.get(pk) || 0) >= 1) continue
            if (settings.spamFilterEnabled) {
              const verdict = evaluateNoteSpam(ev, {
                myPubkey,
                follows: followSet,
                seenContentAuthors: seenContent,
                maxPerAuthor: 1,
              })
              if (verdict.isSpam) continue
            }
            if (!hasReadableContent(ev, 12)) continue
            seenIds.add(ev.id)
            authorCounts.set(pk, 1)
            picked.push(ev)
            if (picked.length >= 6) break
          }
        }
      } else if (mode === 'global') {
        const raw = await nostrPool.query(CURATED_EXPLORE_RELAYS, { kinds: [1], limit: 80 }, 4000)
        const sorted = [...raw].sort((a, b) => b.created_at - a.created_at)
        for (const ev of sorted) {
          if (seenIds.has(ev.id) || get().isEventMuted(ev)) continue
          if (settings.hideRepliesInExplore && !isTopLevelNote(ev)) continue
          const pk = ev.pubkey.toLowerCase()
          if ((authorCounts.get(pk) || 0) >= 1) continue
          if (settings.spamFilterEnabled) {
            const verdict = evaluateNoteSpam(ev, {
              myPubkey,
              follows: followSet,
              seenContentAuthors: seenContent,
              maxPerAuthor: 1,
              requirePowBits: settings.requirePowInExplore ? 12 : 0,
            })
            if (verdict.isSpam) continue
          }
          if (!hasReadableContent(ev, 15)) continue
          seenIds.add(ev.id)
          authorCounts.set(pk, 1)
          picked.push(ev)
          if (picked.length >= 6) break
        }
      } else if (isListFeedKey(mode)) {
        const dTag = getListFeedDTag(mode)!
        const listObj = useListsStore.getState().lists[dTag]
        if (listObj && listObj.members.length > 0) {
          const members = [...new Set(listObj.members.map((p) => p.toLowerCase()))]
          const allowed = new Set(members)
          const since7d = Math.floor(Date.now() / 1000) - 7 * 86400
          const queries: Promise<Event[]>[] = []
          for (let i = 0; i < Math.min(members.length, 500); i += 250) {
            queries.push(
              nostrPool.query(
                readRelays,
                { kinds: [1, 20, 21, 22, 1068, 6969], authors: members.slice(i, i + 250), since: since7d, limit: 40 },
                4000,
              ),
            )
          }
          const raw = (await Promise.all(queries)).flat()
          const sorted = [...raw].sort((a, b) => b.created_at - a.created_at)
          const maxPerAuthor = members.length <= 2 ? 6 : 2
          for (const ev of sorted) {
            const pk = ev.pubkey.toLowerCase()
            if (
              !allowed.has(pk) ||
              seenIds.has(ev.id) ||
              get().isEventDeleted(ev) ||
              get().isEventMuted(ev)
            ) {
              continue
            }
            if (ev.kind === 1 && !isTopLevelNote(ev)) continue
            if (!ev.content.trim()) continue
            const count = authorCounts.get(pk) || 0
            if (count >= maxPerAuthor) continue
            seenIds.add(ev.id)
            authorCounts.set(pk, count + 1)
            picked.push(ev)
            if (picked.length >= 6) break
          }
        }
      } else if (isInterestFeedKey(mode)) {
        const dTag = getInterestFeedDTag(mode)!
        const setObj = useListsStore.getState().interestSets[dTag]
        if (setObj && setObj.items.length > 0) {
          const allowedTags = new Set(setObj.items.map((t) => t.toLowerCase()))
          const since7d = Math.floor(Date.now() / 1000) - 7 * 86400
          const raw = await nostrPool.query(
            readRelays,
            { kinds: [1, 20, 21, 22], '#t': [...allowedTags].slice(0, 50), since: since7d, limit: 60 },
            4000,
          )
          const sorted = [...raw].sort((a, b) => b.created_at - a.created_at)
          for (const ev of sorted) {
            if (seenIds.has(ev.id) || get().isEventDeleted(ev) || get().isEventMuted(ev)) continue
            if (ev.kind === 1 && !isTopLevelNote(ev)) continue
            if (!extractEventHashtags(ev).some((h) => allowedTags.has(h))) continue
            if (!ev.content.trim()) continue
            const pk = ev.pubkey.toLowerCase()
            const count = authorCounts.get(pk) || 0
            if (count >= 2) continue
            seenIds.add(ev.id)
            authorCounts.set(pk, count + 1)
            picked.push(ev)
            if (picked.length >= 6) break
          }
        }
      } else if (isRelaySetFeedKey(mode)) {
        const dTag = getRelaySetFeedDTag(mode)!
        const setObj = useListsStore.getState().relaySets[dTag]
        const targetUrls = setObj ? capActiveRelaySetUrls(setObj.items) : []
        if (targetUrls.length > 0) {
          const raw = await nostrPool.query(targetUrls, { kinds: [1, 20, 21, 22], limit: 50 }, 4000)
          const sorted = [...raw].sort((a, b) => b.created_at - a.created_at)
          for (const ev of sorted) {
            if (seenIds.has(ev.id) || get().isEventDeleted(ev) || get().isEventMuted(ev)) continue
            if (ev.kind === 1 && !isTopLevelNote(ev)) continue
            if (!ev.content.trim()) continue
            const pk = ev.pubkey.toLowerCase()
            const count = authorCounts.get(pk) || 0
            if (count >= 2) continue
            seenIds.add(ev.id)
            authorCounts.set(pk, count + 1)
            picked.push(ev)
            if (picked.length >= 6) break
          }
        }
      } else if (mode === 'zapped') {
        const nowSec = Math.floor(Date.now() / 1000)
        const since12h = nowSec - 12 * 3600
        const zappedRelays = [...new Set([...readRelays, ...CURATED_EXPLORE_RELAYS])].slice(0, 8)
        const [globalBundle, recentZaps] = await Promise.all([
          fetchGlobalTrendingEvents(4000).catch(() => ({
            hotNotes: [],
            trending24hNotes: [],
            profiles: [],
            zaps: [],
          })),
          nostrPool
            .query(zappedRelays, { kinds: [9735], since: since12h, limit: 120 }, 4000)
            .catch(() => []),
        ])
        get().ingestEventsBatch([...globalBundle.profiles, ...globalBundle.zaps, ...recentZaps])

        const zapTimeById = new Map<string, number>()
        for (const z of [...recentZaps, ...globalBundle.zaps]) {
          const item = parseLiveZapReceipt(z, nowSec)
          if (!item?.targetEventId) continue
          const prev = zapTimeById.get(item.targetEventId) ?? 0
          if (item.createdAt > prev) zapTimeById.set(item.targetEventId, item.createdAt)
        }

        const candidateMap = new Map<string, Event>()
        for (const ev of globalBundle.hotNotes) {
          if (ev.kind === 1 || ev.kind === 20 || ev.kind === 21 || ev.kind === 22) {
            candidateMap.set(ev.id, ev)
          }
        }
        const needNotes = [...zapTimeById.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([id]) => id)
          .filter((id) => !candidateMap.has(id))
          .slice(0, 40)
        if (needNotes.length > 0) {
          const cachedEvents = get().events
          const missingIds: string[] = []
          for (const id of needNotes) {
            const c = cachedEvents[id]
            if (c && (c.kind === 1 || c.kind === 20 || c.kind === 21 || c.kind === 22)) {
              candidateMap.set(c.id, c)
            } else {
              missingIds.push(id)
            }
          }
          if (missingIds.length > 0) {
            const fetchedNotes = await nostrPool
              .query(zappedRelays, { ids: missingIds }, 3500)
              .catch(() => [])
            for (const ev of fetchedNotes) {
              if (ev.kind === 1 || ev.kind === 20 || ev.kind === 21 || ev.kind === 22) {
                candidateMap.set(ev.id, ev)
              }
            }
          }
        }

        const sorted = [...candidateMap.values()].sort(
          (a, b) => (zapTimeById.get(b.id) ?? b.created_at) - (zapTimeById.get(a.id) ?? a.created_at),
        )
        for (const ev of sorted) {
          if (seenIds.has(ev.id) || !isTopLevelNote(ev) || get().isEventMuted(ev) || get().isEventDeleted(ev)) {
            continue
          }
          const pk = ev.pubkey.toLowerCase()
          if ((authorCounts.get(pk) || 0) >= 1) continue
          const verdict = evaluateNoteSpam(ev, { seenContentAuthors: seenContent, maxPerAuthor: 1 })
          if (verdict.isSpam) continue
          if (!hasReadableContent(ev, 16)) continue
          seenIds.add(ev.id)
          authorCounts.set(pk, 1)
          picked.push(ev)
          if (picked.length >= 6) break
        }
      } else {
        // Fire Wisp Relay (wss://relay.firewisp.de)
        const raw = await nostrPool.query([FIREWISP_RELAY], { kinds: [1], limit: 50 }, 4000)
        const sorted = [...raw].sort((a, b) => b.created_at - a.created_at)
        for (const ev of sorted) {
          if (seenIds.has(ev.id) || !isTopLevelNote(ev) || get().isEventMuted(ev)) continue
          const pk = ev.pubkey.toLowerCase()
          const count = authorCounts.get(pk) || 0
          if (count >= 2) continue
          if (!ev.content.trim()) continue
          seenIds.add(ev.id)
          authorCounts.set(pk, count + 1)
          picked.push(ev)
          if (picked.length >= 6) break
        }
      }

      if (picked.length > 0) {
        get().ingestEventsBatch(picked)
        const missingProfilePks = picked
          .map((e) => e.pubkey)
          .filter((pk) => !get().profiles[pk])
        if (missingProfilePks.length > 0) void get().fetchProfiles(missingProfilePks)
        const pickedIds = picked.map((e) => e.id)
        const metaRelays = [
          ...new Set([
            ...(mode === 'firewisp' ? [FIREWISP_RELAY] : []),
            ...readRelays,
          ]),
        ].slice(0, 6)
        void nostrPool
          .queryFast(metaRelays, [{ kinds: [1, 6, 7, 9735], '#e': pickedIds, limit: 200 }], {
            maxWaitMs: 3000,
            eoseGraceMs: 300,
          })
          .then((meta) => {
            get().ingestEventsBatch(meta as Event[])
          })
          .catch(() => {})
      }

      const nextIds = picked.map((e) => e.id)
      set((s) => {
        const eventsMap = { ...s.events }
        for (const ev of picked) eventsMap[ev.id] = ev
        const resolvedIds =
          nextIds.length > 0 ||
          mode === 'extended' ||
          mode === 'firewisp' ||
          isAnyCustomFeedKey(mode)
            ? nextIds
            : (s.sidebarFeedIds[mode] ?? [])
        return {
          events: eventsMap,
          sidebarFeedIds: { ...s.sidebarFeedIds, [mode]: resolvedIds },
        }
      })
    } finally {
      set((s) => ({
        sidebarFeedLoading: { ...s.sidebarFeedLoading, [mode]: false },
      }))
    }
  },

  loadOlderFeed: async (tab) => {
    if (get().loadingMore) return 0
    const s = get()
    const listDTag = getListFeedDTag(tab)
    const interestDTag = getInterestFeedDTag(tab)
    const relaySetDTag = getRelaySetFeedDTag(tab)
    const customStorageKey = isAnyCustomFeedKey(tab) ? getCustomFeedStorageKey(tab) : null
    const currentIds = customStorageKey
      ? (s.listFeedIds[customStorageKey] ?? [])
      : tab === 'foryou'
        ? s.forYouFeedIds
        : tab === 'firewisp'
          ? s.firewispFeedIds
          : tab === 'following'
            ? s.followingFeedIds
            : tab === 'extended'
              ? s.extendedFeedIds
              : tab === 'trending'
                ? s.trendingFeedIds
                : tab === 'zapped'
                  ? s.zappedFeedIds
                  : s.globalFeedIds
    if (currentIds.length === 0) return 0

    let cursor = s.oldestFetchedAtByTab[tab] || 0
    if (!cursor) {
      let oldest = Math.floor(Date.now() / 1000)
      for (const id of currentIds) {
        const ts = s.events[id]?.created_at
        if (ts && ts < oldest) oldest = ts
      }
      cursor = oldest
    }
    if (cursor <= 1) return 0

    const readRelays = useSettingsStore.getState().getReadRelays()
    const mergedFollowingRelays = [...new Set([...readRelays, ...s.userReadRelays])].slice(0, 10)
    const relaySetUrls = relaySetDTag
      ? capActiveRelaySetUrls(useListsStore.getState().relaySets[relaySetDTag]?.items ?? [])
      : []
    const targetRelays =
      tab === 'firewisp'
        ? [FIREWISP_RELAY]
        : tab === 'trending'
          ? [TRENDING_RELAY]
          : tab === 'global'
            ? CURATED_EXPLORE_RELAYS
            : relaySetDTag
              ? relaySetUrls
              : mergedFollowingRelays

    const myPubkey = useAuthStore.getState().pubkey
    const showReplies = s.showRepliesInFollows
    set({ loadingMore: true })
    try {
      const fetchAuthorChunksSerialized = async (
        authorsList: readonly string[],
        relaysList: readonly string[],
        untilTs: number,
        limitPerChunk: number,
      ): Promise<Event[]> => {
        const chunks: string[][] = []
        const capped = authorsList.slice(0, 2000)
        for (let i = 0; i < capped.length; i += FEED_AUTHOR_CHUNK_SIZE) {
          chunks.push(capped.slice(i, i + FEED_AUTHOR_CHUNK_SIZE))
        }
        if (chunks.length === 0) return []
        const outMap = new Map<string, Event>()
        let idx = 0
        const runWorker = async () => {
          while (idx < chunks.length) {
            const chunk = chunks[idx++]
            const evs = await nostrPool.queryFast(
              relaysList,
              { kinds: [1, 6, 20, 21, 22, 1068, 6969], authors: chunk, until: untilTs, limit: limitPerChunk },
              { maxWaitMs: 3_000, eoseGraceMs: 450 },
            )
            for (const ev of evs) {
              if (!outMap.has(ev.id)) outMap.set(ev.id, ev as Event)
            }
          }
        }
        await Promise.all(
          Array.from({ length: Math.min(2, chunks.length) }, () => runWorker()),
        )
        return [...outMap.values()]
      }

      const canAutoAdvanceReplies =
        tab === 'foryou' || tab === 'following' || Boolean(listDTag)

      if (canAutoAdvanceReplies && (tab !== 'foryou' || myPubkey)) {
        const olderRelays =
          activeFeedRelays.length > 0
            ? activeFeedRelays.slice(0, 6)
            : mergedFollowingRelays.slice(0, 6)
        let authorPool: string[] = []
        if (tab === 'foryou' && myPubkey) {
          const { forYouIncludeFollows, forYouIncludeExtended, forYouIncludeFavorites } =
            useSettingsStore.getState()
          const favMembers = forYouIncludeFavorites
            ? (useListsStore.getState().lists[FAVORITES_LIST_DTAG]?.members ?? [])
            : []
          authorPool = [
            ...new Set([
              ...(forYouIncludeFollows
                ? [myPubkey.toLowerCase(), ...s.follows.map((p) => p.toLowerCase())]
                : []),
              ...favMembers.map((p) => p.toLowerCase()),
              ...(forYouIncludeExtended
                ? s.extendedAuthors.slice(0, 150).map((p) => p.toLowerCase())
                : []),
            ]),
          ]
        } else if (tab === 'following') {
          authorPool = [
            ...new Set([
              ...(myPubkey ? [myPubkey.toLowerCase()] : []),
              ...s.follows.map((p) => p.toLowerCase()),
            ]),
          ]
        } else if (listDTag) {
          const listObj = useListsStore.getState().lists[listDTag]
          if (!listObj || listObj.members.length === 0) return 0
          authorPool = [...new Set(listObj.members.map((p) => p.toLowerCase()))]
        }

        if (authorPool.length === 0) return 0
        const allowed = new Set(authorPool)
        let totalAdded = 0
        let visibleAdded = 0
        let pagesFetched = 0

        while (pagesFetched < 2 && visibleAdded === 0 && cursor > 1) {
          pagesFetched++
          const until = cursor - 1
          const batch = (await fetchAuthorChunksSerialized(authorPool, olderRelays, until, 80)).filter(
            (ev) => allowed.has(ev.pubkey.toLowerCase()),
          )
          if (batch.length === 0) break

          const oldestInBatch = batch.reduce((min, ev) => Math.min(min, ev.created_at), cursor)
          cursor = oldestInBatch < cursor ? oldestInBatch : cursor - 3600

          get().ingestEventsBatch(batch)
          const authors = new Set<string>()
          for (const ev of batch) {
            authors.add(ev.pubkey)
            if (showReplies || ev.kind !== 1 || isTopLevelNote(ev)) {
              visibleAdded++
            }
          }
          if (authors.size > 0) void get().fetchProfiles([...authors])

          const olderIds = batch.slice(0, 40).map((e) => e.id)
          if (olderIds.length > 0) {
            void nostrPool
              .queryFast(
                olderRelays,
                [{ kinds: [1, 5, 6, 7, 1111, 9735], '#e': olderIds, limit: 250 }],
                { maxWaitMs: 3000, eoseGraceMs: 300 },
              )
              .then((metaEvents) => {
                get().ingestEventsBatch(metaEvents as Event[])
              })
              .catch(() => {})
          }

          let addedThisPage = 0
          set((st) => {
            const eventsMap = { ...st.events }
            for (const ev of batch) eventsMap[ev.id] = ev
            const mergeOlder = (ids: string[]) => {
              const existing = new Set(ids)
              const fresh = batch.map((e) => e.id).filter((id) => !existing.has(id))
              addedThisPage = fresh.length
              const merged = [...ids, ...fresh]
              merged.sort((a, b) => (eventsMap[b]?.created_at || 0) - (eventsMap[a]?.created_at || 0))
              return merged.slice(0, MAX_FEED_IDS_CAP)
            }
            const oldestPatch = {
              oldestFetchedAtByTab: { ...st.oldestFetchedAtByTab, [tab]: cursor },
            }
            if (customStorageKey) {
              return {
                events: eventsMap,
                ...oldestPatch,
                listFeedIds: {
                  ...st.listFeedIds,
                  [customStorageKey]: mergeOlder(st.listFeedIds[customStorageKey] ?? []),
                },
              }
            }
            if (tab === 'foryou') {
              return { events: eventsMap, ...oldestPatch, forYouFeedIds: mergeOlder(st.forYouFeedIds) }
            }
            return { events: eventsMap, ...oldestPatch, followingFeedIds: mergeOlder(st.followingFeedIds) }
          })
          totalAdded += addedThisPage
        }

        return totalAdded
      }

      const until = cursor - 1
      let fetched: Event[] = []
      if (tab === 'foryou') {
        fetched = await nostrPool.query(
          CURATED_EXPLORE_RELAYS,
          { kinds: [1, 6, 20, 21, 22, 1068, 6969], until, limit: 50 },
          4500,
        )
      } else if (interestDTag) {
        const setObj = useListsStore.getState().interestSets[interestDTag]
        if (!setObj || setObj.items.length === 0) return 0
        const allowedTags = new Set(setObj.items.map((t) => t.toLowerCase()))
        const res = await nostrPool.query(
          targetRelays,
          { kinds: [1, 6, 20, 21, 22, 1068, 6969], '#t': [...allowedTags].slice(0, 50), until, limit: 40 },
          4500,
        )
        fetched = res.filter((ev) => extractEventHashtags(ev).some((h) => allowedTags.has(h)))
      } else if (relaySetDTag) {
        if (targetRelays.length === 0) return 0
        fetched = await nostrPool.query(
          targetRelays,
          { kinds: [1, 6, 20, 21, 22, 1068, 6969], until, limit: 50 },
          4500,
        )
      } else if (tab === 'extended') {
        const allowed = new Set(s.extendedAuthors.map((p) => p.toLowerCase()))
        const res = await nostrPool.query(
          targetRelays,
          { kinds: [1, 20, 21, 22, 1068, 6969], authors: s.extendedAuthors.slice(0, 200), until, limit: 50 },
          4500,
        )
        fetched = res.filter((ev) => allowed.has(ev.pubkey.toLowerCase()))
      } else if (tab === 'zapped') {
        const zappedRelays = [...new Set([...mergedFollowingRelays, ...CURATED_EXPLORE_RELAYS])].slice(0, 8)
        const zaps = await nostrPool.query(zappedRelays, { kinds: [9735], until, limit: 150 }, 4500)
        const existingSet = new Set(currentIds)
        const candidateIds: string[] = []
        get().ingestEventsBatch(zaps)
        for (const z of zaps) {
          const parsed = parseLiveZapReceipt(z)
          if (parsed?.targetEventId && !existingSet.has(parsed.targetEventId)) {
            existingSet.add(parsed.targetEventId)
            candidateIds.push(parsed.targetEventId)
          }
        }
        if (candidateIds.length > 0) {
          const cached = get().events
          const missingIds: string[] = []
          const notes: Event[] = []
          for (const id of candidateIds.slice(0, 80)) {
            const c = cached[id]
            if (
              c &&
              (c.kind === 1 || c.kind === 20 || c.kind === 21 || c.kind === 22 || c.kind === 1068 || c.kind === 6969)
            ) {
              notes.push(c)
            } else {
              missingIds.push(id)
            }
          }
          if (missingIds.length > 0) {
            const res = await nostrPool.query(zappedRelays, { ids: missingIds }, 4000)
            for (const ev of res) {
              if (
                ev.kind === 1 ||
                ev.kind === 20 ||
                ev.kind === 21 ||
                ev.kind === 22 ||
                ev.kind === 1068 ||
                ev.kind === 6969
              ) {
                notes.push(ev)
              }
            }
          }
          fetched = notes
        }
      } else {
        fetched = await nostrPool.query(
          targetRelays,
          { kinds: tab === 'trending' ? [1] : [1, 6, 20, 21, 22], until, limit: 50 },
          4500,
        )
      }

      if (fetched.length > 0) {
        const oldestInBatch = fetched.reduce((min, ev) => Math.min(min, ev.created_at), cursor)
        cursor = oldestInBatch < cursor ? oldestInBatch : cursor - 3600
      }

      let added = 0
      const authors = new Set<string>()
      get().ingestEventsBatch(fetched)
      for (const ev of fetched) {
        authors.add(ev.pubkey)
      }
      if (authors.size > 0) void get().fetchProfiles([...authors])

      const olderIds = fetched.slice(0, 40).map((e) => e.id)
      if (olderIds.length > 0) {
        const engagementRelays = tab === 'trending' ? mergedFollowingRelays : targetRelays
        void nostrPool
          .queryFast(
            engagementRelays,
            [{ kinds: [1, 5, 6, 7, 1111, 9735], '#e': olderIds, limit: 250 }],
            { maxWaitMs: 3000, eoseGraceMs: 300 },
          )
          .then((metaEvents) => {
            get().ingestEventsBatch(metaEvents as Event[])
          })
          .catch(() => {})
      }

      set((st) => {
        const eventsMap = { ...st.events }
        for (const ev of fetched) eventsMap[ev.id] = ev
        const mergeOlder = (ids: string[]) => {
          const existing = new Set(ids)
          const fresh = fetched.map((e) => e.id).filter((id) => !existing.has(id))
          added = fresh.length
          const merged = [...ids, ...fresh]
          merged.sort((a, b) => (eventsMap[b]?.created_at || 0) - (eventsMap[a]?.created_at || 0))
          return merged.slice(0, MAX_FEED_IDS_CAP)
        }
        const oldestPatch = {
          oldestFetchedAtByTab: { ...st.oldestFetchedAtByTab, [tab]: cursor },
        }
        if (customStorageKey) {
          return {
            events: eventsMap,
            ...oldestPatch,
            listFeedIds: {
              ...st.listFeedIds,
              [customStorageKey]: mergeOlder(st.listFeedIds[customStorageKey] ?? []),
            },
          }
        }
        if (tab === 'foryou') return { events: eventsMap, ...oldestPatch, forYouFeedIds: mergeOlder(st.forYouFeedIds) }
        if (tab === 'firewisp') return { events: eventsMap, ...oldestPatch, firewispFeedIds: mergeOlder(st.firewispFeedIds) }
        if (tab === 'extended') return { events: eventsMap, ...oldestPatch, extendedFeedIds: mergeOlder(st.extendedFeedIds) }
        if (tab === 'trending') return { events: eventsMap, ...oldestPatch, trendingFeedIds: mergeOlder(st.trendingFeedIds) }
        if (tab === 'zapped') return { events: eventsMap, ...oldestPatch, zappedFeedIds: mergeOlder(st.zappedFeedIds) }
        return { events: eventsMap, ...oldestPatch, globalFeedIds: mergeOlder(st.globalFeedIds) }
      })

      return added
    } finally {
      set({ loadingMore: false })
    }
  },

  subscribeFeed: (tab, opts) => {
    const preserveFeed = Boolean(opts?.preserveFeed)
    const overrideSince = opts?.since
    if (activeFeedCleanup) {
      try {
        activeFeedCleanup()
      } catch {
        // ignore previous feed cleanup error
      }
      activeFeedCleanup = null
    }
    if (tab === 'conversations') {
      set({ loadingFeed: false })
      return () => {}
    }
    if (!preserveFeed) {
      set({ loadingFeed: true })
    }
    const readRelays = useSettingsStore.getState().getReadRelays()
    const userReadRelays = get().userReadRelays
    const mergedFollowingRelays = [...new Set([...readRelays, ...userReadRelays])].slice(
      0,
      MAX_FEED_RELAYS,
    )
    // S4: Prioritize user NIP-65 read relays ahead of defaults so fallback reads never starve on low-traffic defaults
    const fallbackReadCandidates = normalizeRelayUrls([...userReadRelays, ...readRelays])
    const follows = get().follows
    const followedHashtags = get().followedHashtags
    const extendedAuthors = get().extendedAuthors
    const myPubkey = useAuthStore.getState().pubkey
    const listDTag = getListFeedDTag(tab)
    const interestDTag = getInterestFeedDTag(tab)
    const relaySetDTag = getRelaySetFeedDTag(tab)
    const customStorageKey = isAnyCustomFeedKey(tab) ? getCustomFeedStorageKey(tab) : null
    const listState = useListsStore.getState()
    const relaySetUrls = relaySetDTag
      ? capActiveRelaySetUrls(listState.relaySets[relaySetDTag]?.items ?? [])
      : []
    const targetRelays =
      tab === 'firewisp'
        ? [FIREWISP_RELAY]
        : tab === 'trending'
          ? [TRENDING_RELAY]
          : tab === 'global'
            ? CURATED_EXPLORE_RELAYS
            : relaySetDTag
              ? relaySetUrls
              : mergedFollowingRelays

    if (tab === 'following' && !myPubkey) {
      set({ loadingFeed: false })
      return () => {}
    }

    if (listDTag) {
      if (!myPubkey) {
        set({ loadingFeed: false })
        return () => {}
      }
      const listObj = listState.lists[listDTag]
      if (!listObj && listState.loading) {
        return () => {}
      }
      if (!listObj || listObj.members.length === 0) {
        set({ loadingFeed: false })
        return () => {}
      }
    }

    if (interestDTag) {
      if (!myPubkey) {
        set({ loadingFeed: false })
        return () => {}
      }
      const setObj = listState.interestSets[interestDTag]
      if (!setObj && listState.loading) {
        return () => {}
      }
      if (!setObj || setObj.items.length === 0) {
        set({ loadingFeed: false })
        return () => {}
      }
    }

    if (relaySetDTag) {
      if (!myPubkey) {
        set({ loadingFeed: false })
        return () => {}
      }
      const setObj = listState.relaySets[relaySetDTag]
      if (!setObj && listState.loading) {
        return () => {}
      }
      if (!setObj || relaySetUrls.length === 0) {
        set({ loadingFeed: false })
        return () => {}
      }
    }

    if (tab === 'zapped') {
      const zappedAbort = new AbortController()
      const zappedSignal = zappedAbort.signal
      const zappedRelays = [...new Set([...mergedFollowingRelays, ...CURATED_EXPLORE_RELAYS])].slice(
        0,
        MAX_FEED_RELAYS,
      )
      activeFeedRelays = zappedRelays
      const nowSec = Math.floor(Date.now() / 1000)
      const since12h = typeof overrideSince === 'number' ? overrideSince : nowSec - 12 * 3600
      const zappedFallbackTimer = setTimeout(() => {
        if (!zappedSignal.aborted) set({ loadingFeed: false })
      }, FEED_LOADING_FALLBACK_MS)

      void (async () => {
        try {
          const [globalBundle, zapReceipts] = await Promise.all([
            fetchGlobalTrendingEvents(4500).catch(() => ({
              hotNotes: [],
              trending24hNotes: [],
              profiles: [],
              zaps: [],
            })),
            nostrPool
              .queryFast(zappedRelays, [{ kinds: [9735], since: since12h, limit: 180 }], {
                maxWaitMs: 3500,
                eoseGraceMs: 350,
                signal: zappedSignal,
              })
              .catch(() => []),
          ])
          if (zappedSignal.aborted) return

          const zapEventsList = zapReceipts.map((e) => e as Event)
          get().ingestEventsBatch([...globalBundle.profiles, ...globalBundle.zaps, ...zapEventsList])

          const zapTimeByNote = new Map<string, number>()
          for (const z of [...globalBundle.zaps, ...zapEventsList]) {
            const parsedZap = parseLiveZapReceipt(z, nowSec)
            if (!parsedZap?.targetEventId) continue
            const prev = zapTimeByNote.get(parsedZap.targetEventId) ?? 0
            if (parsedZap.createdAt > prev) zapTimeByNote.set(parsedZap.targetEventId, parsedZap.createdAt)
          }

          const candidateMap = new Map<string, Event>()
          for (const ev of globalBundle.hotNotes) {
            if (
              ev.kind === 1 ||
              ev.kind === 20 ||
              ev.kind === 21 ||
              ev.kind === 22 ||
              ev.kind === 1068 ||
              ev.kind === 6969
            ) {
              candidateMap.set(ev.id, ev)
            }
          }

          const needNotes = [...zapTimeByNote.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([id]) => id)
            .filter((id) => !candidateMap.has(id))
            .slice(0, 80)

          if (needNotes.length > 0) {
            const cachedEvents = get().events
            const missingIds: string[] = []
            for (const id of needNotes) {
              const cached = cachedEvents[id]
              if (
                cached &&
                (cached.kind === 1 ||
                  cached.kind === 20 ||
                  cached.kind === 21 ||
                  cached.kind === 22 ||
                  cached.kind === 1068 ||
                  cached.kind === 6969)
              ) {
                candidateMap.set(cached.id, cached)
              } else {
                missingIds.push(id)
              }
            }
            if (missingIds.length > 0) {
              const fetchedNotes = await nostrPool
                .queryFast(zappedRelays, [{ ids: missingIds }], {
                  maxWaitMs: 3000,
                  eoseGraceMs: 300,
                  signal: zappedSignal,
                })
                .catch(() => [])
              if (zappedSignal.aborted) return
              for (const ev of fetchedNotes) {
                if (
                  ev.kind === 1 ||
                  ev.kind === 20 ||
                  ev.kind === 21 ||
                  ev.kind === 22 ||
                  ev.kind === 1068 ||
                  ev.kind === 6969
                ) {
                  candidateMap.set(ev.id, ev as Event)
                }
              }
            }
          }

          const resolvedNotes = [...candidateMap.values()]
            .filter((ev) => !get().isEventMuted(ev) && !get().isEventDeleted(ev))
            .sort(
              (a, b) =>
                (zapTimeByNote.get(b.id) ?? b.created_at) -
                (zapTimeByNote.get(a.id) ?? a.created_at),
            )
            .slice(0, 200)

          get().ingestEventsBatch(resolvedNotes)
          const authors = [...new Set(resolvedNotes.map((ev) => ev.pubkey))]
          if (authors.length > 0) void get().fetchProfiles(authors)

          set((s) => {
            const eventsMap = { ...s.events }
            for (const ev of resolvedNotes) eventsMap[ev.id] = ev
            return {
              events: eventsMap,
              zappedFeedIds: resolvedNotes.map((e) => e.id),
              loadingFeed: false,
            }
          })

          const topIds = resolvedNotes.slice(0, 45).map((e) => e.id)
          if (topIds.length > 0) {
            void nostrPool
              .queryFast(
                zappedRelays,
                [{ kinds: [1, 5, 6, 7, 1111, 9735], '#e': topIds, limit: 250 }],
                { maxWaitMs: 3000, eoseGraceMs: 300, signal: zappedSignal },
              )
              .then((metaEvents) => {
                if (!zappedSignal.aborted) get().ingestEventsBatch(metaEvents as Event[])
              })
              .catch(() => {})
          }
        } finally {
          clearTimeout(zappedFallbackTimer)
          if (!zappedSignal.aborted) set({ loadingFeed: false })
        }
      })()

      const queuedNotes = new Set<string>()
      const sub = nostrPool.subscribeVerified(
        zappedRelays,
        { kinds: [9735], since: typeof overrideSince === 'number' ? overrideSince : nowSec },
        {
          signal: zappedSignal,
          onclose: (relayUrl) => livenessWatcher?.notifyRelayDrop('feed', relayUrl),
          onevent: (rawZapEv) => {
            const zapEv = rawZapEv as Event
            if (zappedSignal.aborted) return
            const parsedZap = parseLiveZapReceipt(zapEv)
            if (!parsedZap?.targetEventId) return
            enqueueStreamingEvent(zapEv, (batch) => get().ingestEventsBatch(batch))
            const targetId = parsedZap.targetEventId
            if (queuedNotes.has(targetId)) return
            queuedNotes.add(targetId)

            const enqueueNote = (noteEv: Event) => {
              if (
                zappedSignal.aborted ||
                (noteEv.kind !== 1 &&
                  noteEv.kind !== 20 &&
                  noteEv.kind !== 21 &&
                  noteEv.kind !== 22 &&
                  noteEv.kind !== 1068 &&
                  noteEv.kind !== 6969) ||
                get().isEventMuted(noteEv) ||
                get().isEventDeleted(noteEv)
              ) {
                return
              }
              get().ingestEventsBatch([noteEv])
              void get().fetchProfiles([noteEv.pubkey])
              set((s) => {
                const pending = s.pendingFeedIds.zapped ?? []
                if (s.zappedFeedIds.includes(noteEv.id) || pending.includes(noteEv.id)) {
                  return s
                }
                return {
                  events: { ...s.events, [noteEv.id]: noteEv },
                  pendingFeedIds: {
                    ...s.pendingFeedIds,
                    zapped: [noteEv.id, ...pending].slice(0, 100),
                  },
                }
              })
            }

            const existing = get().events[targetId]
            if (existing) {
              enqueueNote(existing)
            } else {
              void nostrPool
                .queryFast(zappedRelays, [{ ids: [targetId] }], {
                  maxWaitMs: 2500,
                  eoseGraceMs: 250,
                  signal: zappedSignal,
                })
                .then((evs) => {
                  if (!zappedSignal.aborted && evs[0]) enqueueNote(evs[0] as Event)
                })
                .catch(() => {})
            }
          },
        },
      )

      const cleanupZapped = () => {
        clearTimeout(zappedFallbackTimer)
        zappedAbort.abort()
        sub.close()
        if (activeFeedCleanup === cleanupZapped) {
          activeFeedCleanup = null
          activeFeedRelays = []
        }
      }
      activeFeedCleanup = cleanupZapped
      return cleanupZapped
    }

    // While signed in and still loading kind-3 follows, wait cleanly before subscribing;
    // once loaded, a 0-follow account still subscribes to its own notes (never stuck on skeleton!).
    if (
      (tab === 'foryou' || tab === 'following') &&
      myPubkey &&
      follows.length === 0 &&
      !get().followsLoaded
    ) {
      return () => {}
    }

    const {
      forYouIncludeFollows,
      forYouIncludeExtended,
      forYouIncludeFavorites,
      forYouIncludeWotZapped,
      forYouIncludeTrending,
    } = useSettingsStore.getState()
    // Per-hashtag For You topics: followed hashtags minus muted ones and minus per-topic overrides
    // switched off (the old aggregate forYouIncludeTopics pill is retired).
    const forYouTopicTags = tab === 'foryou' ? selectEnabledForYouTopicTags(followedHashtags) : []

    if (
      tab === 'foryou' &&
      myPubkey &&
      follows.length > 0 &&
      extendedAuthors.length === 0 &&
      !get().loadingExtendedGraph &&
      (forYouIncludeExtended || forYouIncludeWotZapped)
    ) {
      void get().loadExtendedNetwork()
    }

    if (tab === 'extended' && extendedAuthors.length === 0) {
      if (follows.length > 0) {
        void get()
          .loadExtendedNetwork()
          .finally(() => {
            if (get().activeFeedTab === 'extended' && get().extendedAuthors.length === 0) {
              set({ loadingFeed: false })
            }
          })
      } else {
        set({ loadingFeed: false })
      }
      return () => {}
    }

    const feedAbort = new AbortController()
    const feedSignal = feedAbort.signal

    const wotForYouAuthors =
      tab === 'foryou' && myPubkey && follows.length > 0
        ? new Set([
            myPubkey.toLowerCase(),
            ...follows.map((p) => p.toLowerCase()),
            ...extendedAuthors.slice(0, 150).map((p) => p.toLowerCase()),
          ])
        : null

    const forYouChunked =
      tab === 'foryou' && myPubkey
        ? prioritizeAndChunkAuthors({
            ownPubkey: forYouIncludeFollows ? myPubkey : null,
            directFollows: [
              ...(forYouIncludeFollows ? follows : []),
              ...(forYouIncludeFavorites ? (listState.lists[FAVORITES_LIST_DTAG]?.members ?? []) : []),
            ],
            extendedAuthors: forYouIncludeExtended ? extendedAuthors.slice(0, 150) : [],
          })
        : null

    const followingChunked =
      tab === 'following'
        ? prioritizeAndChunkAuthors({
            ownPubkey: myPubkey,
            directFollows: follows,
          })
        : null

    const listChunked = listDTag
      ? prioritizeAndChunkAuthors({
          directFollows: listState.lists[listDTag]?.members ?? [],
        })
      : null

    const allowedForYouAuthors = forYouChunked ? new Set(forYouChunked.prioritized) : null
    const allowedFollowingAuthors = followingChunked ? new Set(followingChunked.prioritized) : null
    const allowedExtendedAuthors =
      tab === 'extended'
        ? new Set(extendedAuthors.map((p) => p.toLowerCase()))
        : null
    const allowedListAuthors = listChunked ? new Set(listChunked.prioritized) : null
    const normalizedInterestTags = interestDTag
      ? normalizeHashtags(listState.interestSets[interestDTag]?.items ?? [], 50)
      : []
    const allowedInterestHashtags = interestDTag ? new Set(normalizedInterestTags) : null

    const authorBatcher = createAuthorProfileBatcher((list) => {
      if (!feedSignal.aborted) {
        void get().fetchProfiles(list)
      }
    })

    // Build live + one-shot filters (A6 & D3: max 3 live chunks of 400 authors = 1,200 live; remainder one-shot)
    const { liveFilters, oneShotFilters } = (() => {
      if (tab === 'foryou') {
        const since =
          typeof overrideSince === 'number'
            ? overrideSince
            : Math.floor(Date.now() / 1000) - getFollowWindowSeconds(follows.length)
        if (forYouChunked) {
          return {
            liveFilters: forYouChunked.liveChunks.map(
              (authors): Filter => ({ kinds: [1, 6, 20, 21, 22, 1068, 6969], authors, since, limit: 80 }),
            ),
            oneShotFilters: forYouChunked.oneShotChunks.map(
              (authors): Filter => ({ kinds: [1, 6, 20, 21, 22, 1068, 6969], authors, since, limit: 40 }),
            ),
          }
        }
        return {
          liveFilters: [
            typeof overrideSince === 'number'
              ? { kinds: [1, 6, 20, 21, 22, 1068, 6969], since: overrideSince, limit: 40 }
              : { kinds: [1, 6, 20, 21, 22, 1068, 6969], limit: 40 },
          ] as Filter[],
          oneShotFilters: [] as Filter[],
        }
      }
      if (tab === 'following') {
        if (!followingChunked || followingChunked.prioritized.length === 0) {
          return { liveFilters: [] as Filter[], oneShotFilters: [] as Filter[] }
        }
        const since =
          typeof overrideSince === 'number'
            ? overrideSince
            : Math.floor(Date.now() / 1000) - getFollowWindowSeconds(follows.length)
        return {
          liveFilters: followingChunked.liveChunks.map(
            (authors): Filter => ({ kinds: [1, 6, 20, 21, 22, 1068, 6969], authors, since, limit: 100 }),
          ),
          oneShotFilters: followingChunked.oneShotChunks.map(
            (authors): Filter => ({ kinds: [1, 6, 20, 21, 22, 1068, 6969], authors, since, limit: 60 }),
          ),
        }
      }
      if (listDTag) {
        if (!listChunked || listChunked.prioritized.length === 0) {
          return { liveFilters: [] as Filter[], oneShotFilters: [] as Filter[] }
        }
        const since =
          typeof overrideSince === 'number'
            ? overrideSince
            : Math.floor(Date.now() / 1000) - 7 * 86400
        return {
          liveFilters: listChunked.liveChunks.map(
            (authors): Filter => ({ kinds: [1, 6, 20, 21, 22, 1068, 6969], authors, since, limit: 80 }),
          ),
          oneShotFilters: listChunked.oneShotChunks.map(
            (authors): Filter => ({ kinds: [1, 6, 20, 21, 22, 1068, 6969], authors, since, limit: 60 }),
          ),
        }
      }
      if (interestDTag) {
        if (normalizedInterestTags.length === 0) {
          return { liveFilters: [] as Filter[], oneShotFilters: [] as Filter[] }
        }
        const since =
          typeof overrideSince === 'number'
            ? overrideSince
            : Math.floor(Date.now() / 1000) - 7 * 86400
        return {
          liveFilters: [{ kinds: [1, 6, 20, 21, 22, 1068, 6969], '#t': normalizedInterestTags, since, limit: 60 }] as Filter[],
          oneShotFilters: [] as Filter[],
        }
      }
      if (relaySetDTag) {
        return {
          liveFilters: [
            typeof overrideSince === 'number'
              ? { kinds: [1, 6, 20, 21, 22, 1068, 6969], since: overrideSince, limit: 60 }
              : { kinds: [1, 6, 20, 21, 22, 1068, 6969], limit: 60 },
          ] as Filter[],
          oneShotFilters: [] as Filter[],
        }
      }
      if (tab === 'extended') {
        return {
          liveFilters: [
            typeof overrideSince === 'number'
              ? { kinds: [1, 20, 21, 22, 1068, 6969], authors: extendedAuthors.slice(0, 400), since: overrideSince, limit: 80 }
              : { kinds: [1, 20, 21, 22, 1068, 6969], authors: extendedAuthors.slice(0, 400), limit: 80 },
          ] as Filter[],
          oneShotFilters: [] as Filter[],
        }
      }
      if (tab === 'trending') {
        const since48h =
          typeof overrideSince === 'number' ? overrideSince : Math.floor(Date.now() / 1000) - 48 * 3600
        return {
          liveFilters: [{ kinds: [1], since: since48h, limit: 80 }] as Filter[],
          oneShotFilters: [] as Filter[],
        }
      }
      return {
        liveFilters: [
          typeof overrideSince === 'number'
            ? { kinds: [1, 6, 20, 21, 22, 1068, 6969], since: overrideSince, limit: 60 }
            : { kinds: [1, 6, 20, 21, 22, 1068, 6969], limit: 60 },
        ] as Filter[],
        oneShotFilters: [] as Filter[],
      }
    })()

    const useOutboxModel =
      useSettingsStore.getState().outboxRoutingEnabled &&
      (tab === 'following' || (tab === 'foryou' && Boolean(myPubkey)) || Boolean(listDTag))

    let outboxSince =
      typeof overrideSince === 'number'
        ? overrideSince
        : Math.floor(Date.now() / 1000) - getFollowWindowSeconds(follows.length)
    let outboxLimitPerRelay = 80
    const favoriteFollows = listState.lists[FAVORITES_LIST_DTAG]?.members ?? []
    const outboxPlan = useOutboxModel
      ? (() => {
          if (tab === 'foryou') {
            outboxLimitPerRelay = 80
            return planOutboxFeedRouting({
              ownPubkey: forYouIncludeFollows ? myPubkey : null,
              favoriteFollows: forYouIncludeFavorites ? favoriteFollows : [],
              directFollows: forYouIncludeFollows ? follows : [],
              extendedAuthors: forYouIncludeExtended ? extendedAuthors.slice(0, 150) : [],
              mutedPubkeys: getCompiledMuteSets().mutedPubkeys,
              relayLists: get().relayLists,
              fallbackReadRelays: fallbackReadCandidates,
              connectedRelays: nostrPool.getConnectedRelays(),
              getHealthWeight: (u) => relayHealth.getHealthWeight(u),
              kinds: [1, 6, 20, 21, 22, 1068, 6969],
              since: outboxSince,
              limitPerRelay: outboxLimitPerRelay,
            })
          }
          if (tab === 'following') {
            outboxLimitPerRelay = 100
            return planOutboxFeedRouting({
              ownPubkey: myPubkey,
              favoriteFollows,
              directFollows: follows,
              extendedAuthors: [],
              mutedPubkeys: getCompiledMuteSets().mutedPubkeys,
              relayLists: get().relayLists,
              fallbackReadRelays: fallbackReadCandidates,
              connectedRelays: nostrPool.getConnectedRelays(),
              getHealthWeight: (u) => relayHealth.getHealthWeight(u),
              kinds: [1, 6, 20, 21, 22, 1068, 6969],
              since: outboxSince,
              limitPerRelay: outboxLimitPerRelay,
            })
          }
          // listDTag
          outboxSince =
            typeof overrideSince === 'number'
              ? overrideSince
              : Math.floor(Date.now() / 1000) - 7 * 86400
          outboxLimitPerRelay = 80
          const listMembers = listState.lists[listDTag!]?.members ?? []
          return planOutboxFeedRouting({
            ownPubkey: null,
            favoriteFollows: listDTag === FAVORITES_LIST_DTAG ? listMembers : favoriteFollows,
            directFollows: listMembers,
            extendedAuthors: [],
            mutedPubkeys: getCompiledMuteSets().mutedPubkeys,
            relayLists: get().relayLists,
            fallbackReadRelays: fallbackReadCandidates,
            connectedRelays: nostrPool.getConnectedRelays(),
            getHealthWeight: (u) => relayHealth.getHealthWeight(u),
            kinds: [1, 6, 20, 21, 22, 1068, 6969],
            since: outboxSince,
            limitPerRelay: outboxLimitPerRelay,
          })
        })()
      : null

    const hasPrimaryFeedQueries = outboxPlan
      ? outboxPlan.livePlanByRelay.size > 0 || outboxPlan.oneShotPlanByRelay.size > 0
      : liveFilters.length > 0 || oneShotFilters.length > 0

    const hasForYouSupp =
      tab === 'foryou' &&
      (!myPubkey ||
        (Boolean(wotForYouAuthors && wotForYouAuthors.size > 0) && forYouIncludeWotZapped) ||
        forYouIncludeTrending ||
        forYouTopicTags.length > 0)

    if (!hasPrimaryFeedQueries && !hasForYouSupp) {
      set({ loadingFeed: false })
      return () => {}
    }

    const primaryRelays =
      tab === 'foryou' && (!myPubkey || follows.length === 0) ? CURATED_EXPLORE_RELAYS : targetRelays

    const handleEventsBatch = (batch: Event[], { isPostEoseLive }: { isPostEoseLive: boolean }) => {
      if (feedSignal.aborted || batch.length === 0) return
      const accepted: Event[] = []
      const displayNotes: Event[] = []

      for (const ev of batch) {
        // STRICT AUTHOR / HASHTAG GATE: never allow buggy relays to leak unfollowed notes
        if (allowedForYouAuthors && !allowedForYouAuthors.has(ev.pubkey.toLowerCase())) continue
        if (allowedFollowingAuthors && !allowedFollowingAuthors.has(ev.pubkey.toLowerCase())) continue
        if (allowedExtendedAuthors && !allowedExtendedAuthors.has(ev.pubkey.toLowerCase())) continue
        if (allowedListAuthors && !allowedListAuthors.has(ev.pubkey.toLowerCase())) continue
        if (
          allowedInterestHashtags &&
          !extractEventHashtags(ev).some((h) => allowedInterestHashtags.has(h))
        ) {
          continue
        }
        accepted.push(ev)
        if (
          ev.kind === 1 ||
          ev.kind === 20 ||
          ev.kind === 21 ||
          ev.kind === 22 ||
          ev.kind === 6 ||
          ev.kind === 1068 ||
          ev.kind === 6969
        ) {
          displayNotes.push(ev)
        }
      }

      if (accepted.length === 0) return

      get().ingestEventsBatch(accepted)
      const liveAccepted = accepted.filter((ev) => ev.kind !== 5 && !get().isEventDeleted(ev) && !get().isEventMuted(ev))
      if (liveAccepted.length > 0) {
        authorBatcher.addMany(liveAccepted.map((ev) => ev.pubkey))
      }

      const liveDisplayNotes = displayNotes.filter((ev) => !get().isEventDeleted(ev) && !get().isEventMuted(ev))
      if (liveDisplayNotes.length === 0) return

      set((s) => {
        const eventsMap = { ...s.events }
        for (const ev of liveDisplayNotes) eventsMap[ev.id] = ev

        const existingList = customStorageKey
          ? (s.listFeedIds[customStorageKey] ?? [])
          : tab === 'foryou'
            ? s.forYouFeedIds
            : tab === 'firewisp'
              ? s.firewispFeedIds
              : tab === 'following'
                ? s.followingFeedIds
                : tab === 'extended'
                  ? s.extendedFeedIds
                  : tab === 'trending'
                    ? s.trendingFeedIds
                    : s.globalFeedIds

        const topTs = existingList.length > 0 ? eventsMap[existingList[0]]?.created_at || 0 : 0
        let nextFeedList = existingList
        let nextPendingList = s.pendingFeedIds[tab] || []
        let pendingChanged = false
        let feedChanged = false

        if (tab === 'trending') {
          const seen = new Set(existingList)
          const addedIds: string[] = []
          for (const ev of liveDisplayNotes) {
            if (isPostEoseLive && existingList.length > 0 && ev.created_at > topTs && !seen.has(ev.id)) {
              if (!nextPendingList.includes(ev.id)) {
                nextPendingList = [ev.id, ...nextPendingList].slice(0, 100)
                pendingChanged = true
              }
              continue
            }
            if (!seen.has(ev.id)) {
              seen.add(ev.id)
              addedIds.push(ev.id)
            }
          }
          if (addedIds.length > 0) {
            nextFeedList = [...existingList, ...addedIds].slice(0, 150)
            feedChanged = true
          }
          return {
            events: eventsMap,
            ...(feedChanged ? { trendingFeedIds: nextFeedList } : {}),
            ...(pendingChanged
              ? { pendingFeedIds: { ...s.pendingFeedIds, [tab]: nextPendingList } }
              : {}),
          }
        }

        const directNotes: Event[] = []
        const replyGated =
          !get().showRepliesInFollows &&
          (tab === 'following' ||
            tab === 'foryou' ||
            tab === 'extended' ||
            tab === 'firewisp' ||
            Boolean(customStorageKey))
        for (const ev of liveDisplayNotes) {
          if (isPostEoseLive && existingList.length > 0 && !existingList.includes(ev.id) && ev.created_at > topTs) {
            if (replyGated && ev.kind === 1 && !isTopLevelNote(ev)) {
              continue
            }
            if (!nextPendingList.includes(ev.id)) {
              nextPendingList = [ev.id, ...nextPendingList].slice(0, MAX_PENDING_FEED_IDS)
              pendingChanged = true
            }
          } else if (!existingList.includes(ev.id)) {
            directNotes.push(ev)
          }
        }

        if (directNotes.length > 0) {
          const seen = new Set(existingList)
          const merged = [...existingList]
          for (const ev of directNotes) {
            if (!seen.has(ev.id)) {
              seen.add(ev.id)
              merged.push(ev.id)
            }
          }
          merged.sort((a, b) => (eventsMap[b]?.created_at || 0) - (eventsMap[a]?.created_at || 0))
          nextFeedList = merged.slice(0, 500)
          feedChanged = true
        }

        const pendingPatch = pendingChanged
          ? { pendingFeedIds: { ...s.pendingFeedIds, [tab]: nextPendingList } }
          : {}

        if (!feedChanged) {
          return { events: eventsMap, ...pendingPatch }
        }
        if (customStorageKey) {
          return {
            events: eventsMap,
            ...pendingPatch,
            listFeedIds: {
              ...s.listFeedIds,
              [customStorageKey]: nextFeedList,
            },
          }
        }
        if (tab === 'foryou') return { events: eventsMap, ...pendingPatch, forYouFeedIds: nextFeedList }
        if (tab === 'firewisp') return { events: eventsMap, ...pendingPatch, firewispFeedIds: nextFeedList }
        if (tab === 'following') return { events: eventsMap, ...pendingPatch, followingFeedIds: nextFeedList }
        if (tab === 'extended') return { events: eventsMap, ...pendingPatch, extendedFeedIds: nextFeedList }
        return { events: eventsMap, ...pendingPatch, globalFeedIds: nextFeedList }
      })
    }

    const isAllowedFeedEvent = (ev: Event): boolean => {
      if (allowedForYouAuthors && !allowedForYouAuthors.has(ev.pubkey.toLowerCase())) return false
      if (allowedFollowingAuthors && !allowedFollowingAuthors.has(ev.pubkey.toLowerCase())) return false
      if (allowedExtendedAuthors && !allowedExtendedAuthors.has(ev.pubkey.toLowerCase())) return false
      if (allowedListAuthors && !allowedListAuthors.has(ev.pubkey.toLowerCase())) return false
      if (
        allowedInterestHashtags &&
        !extractEventHashtags(ev).some((h) => allowedInterestHashtags.has(h))
      ) {
        return false
      }
      return true
    }

    if (outboxPlan) {
      activeOutboxDeltaSession = {
        activeRelays: new Set(outboxPlan.livePlanByRelay.keys()),
        fallbackAuthors: outboxPlan.fallbackAuthors,
        since: outboxSince,
        limitPerRelay: outboxLimitPerRelay,
        signal: feedSignal,
        onDeltaEvents: (evs) => handleEventsBatch(evs, { isPostEoseLive: false }),
      }
    }

    activeFeedRelays = outboxPlan ? Array.from(outboxPlan.livePlanByRelay.keys()) : [...primaryRelays]

    const feedSub = outboxPlan
      ? startOutboxFeedSubscription({
          livePlanByRelay: outboxPlan.livePlanByRelay,
          oneShotPlanByRelay: outboxPlan.oneShotPlanByRelay,
          signal: feedSignal,
          pool: nostrPool,
          health: relayHealth,
          isAllowedEvent: isAllowedFeedEvent,
          isVisibleNote: (ev) => get().showRepliesInFollows || ev.kind !== 1 || isTopLevelNote(ev),
          onRelayDrop: (relayUrl) => livenessWatcher?.notifyRelayDrop('feed', relayUrl),
          onInitialBatchFlush: (evs, clearLoading) => {
            if (feedSignal.aborted) return
            handleEventsBatch(evs, { isPostEoseLive: preserveFeed })
            if (clearLoading && !preserveFeed) {
              authorBatcher.flushNow()
              set({ loadingFeed: false })
            }
          },
          onLivePostEoseEvent: (ev) => {
            if (!feedSignal.aborted) {
              handleEventsBatch([ev], { isPostEoseLive: true })
            }
          },
          onHydrateEngagements: (noteIds, originRelays, engSignal) => {
            if (engSignal.aborted || noteIds.length === 0) return
            const engagementRelays = selectEngagementRelays({
              userReadRelays: mergedFollowingRelays,
              noteOriginRelays: originRelays,
              getHealthWeight: (u) => relayHealth.getHealthWeight(u),
            })
            const fallbackRelays = engagementRelays.length > 0 ? engagementRelays : targetRelays
            void nostrPool
              .queryFast(
                fallbackRelays,
                [{ kinds: [1, 5, 6, 7, 1111, 9735], '#e': noteIds, limit: 300 }],
                { maxWaitMs: 3000, eoseGraceMs: 300, signal: engSignal },
              )
              .then((metaEvents) => {
                if (!engSignal.aborted) {
                  get().ingestEventsBatch(metaEvents as Event[])
                }
              })
              .catch(() => {})
          },
          onLoadingCleared: () => {
            if (feedSignal.aborted) return
            authorBatcher.flushNow()
            if (!preserveFeed) set({ loadingFeed: false })
          },
        })
      : startFeedSubscription({
          pool: nostrPool,
          relays: primaryRelays,
          liveFilters,
          oneShotFilters,
          signal: feedSignal,
          onEventsBatch: (batch, meta) =>
            handleEventsBatch(batch, { isPostEoseLive: preserveFeed || meta.isPostEoseLive }),
          onInitialSettled: () => {
            if (feedSignal.aborted) return
            authorBatcher.flushNow()
            if (!preserveFeed) set({ loadingFeed: false })
          },
          onHydrateEngagement: (noteIds, engSignal) => {
            if (engSignal.aborted || noteIds.length === 0) return
            const engagementRelays = tab === 'trending' ? mergedFollowingRelays : targetRelays
            void nostrPool
              .queryFast(
                engagementRelays,
                [{ kinds: [1, 5, 6, 7, 1111, 9735], '#e': noteIds, limit: 300 }],
                { maxWaitMs: 3000, eoseGraceMs: 300, signal: engSignal },
              )
              .then((metaEvents) => {
                if (!engSignal.aborted) {
                  get().ingestEventsBatch(metaEvents as Event[])
                }
              })
              .catch(() => {})
          },
        })

    // For Trending tab, also pull cryptographically verified global 4h most-zapped + 24h trending notes
    if (tab === 'trending') {
      void fetchGlobalTrendingEvents(4500)
        .then((bundle) => {
          if (feedSignal.aborted) return
          get().ingestEventsBatch([...bundle.profiles, ...bundle.zaps])

          const relayNotes = get()
            .trendingFeedIds.map((id) => get().events[id])
            .filter((e): e is Event => Boolean(e))
          const merged = mergeTrendingNotes({
            hotNotes: bundle.hotNotes,
            trending24hNotes: bundle.trending24hNotes,
            relayTrendingNotes: relayNotes,
            limit: 120,
          })
          if (merged.length === 0) return

          get().ingestEventsBatch(merged)
          const missingPks = merged
            .map((e) => e.pubkey)
            .filter((pk) => !get().profiles[pk])
          if (missingPks.length > 0) void get().fetchProfiles(missingPks)

          set((s) => {
            const eventsMap = { ...s.events }
            for (const ev of merged) eventsMap[ev.id] = ev
            return {
              events: eventsMap,
              trendingFeedIds: merged.map((e) => e.id),
              loadingFeed: false,
            }
          })

          const topIds = merged.slice(0, 45).map((e) => e.id)
          if (topIds.length > 0) {
            void nostrPool
              .queryFast(
                mergedFollowingRelays,
                [{ kinds: [1, 5, 6, 7, 1111, 9735], '#e': topIds, limit: 300 }],
                { maxWaitMs: 3000, eoseGraceMs: 300, signal: feedSignal },
              )
              .then((metaEvents) => {
                if (!feedSignal.aborted) get().ingestEventsBatch(metaEvents as Event[])
              })
              .catch(() => {})
          }
        })
        .catch(() => {})
    }

    // Wisp Android For You supplementary sources: modular toggles for WoT Zapped notes,
    // strictly spam-filtered Trending (24h, max 5), and followed NIP-51 hashtags (max 10)
    if (tab === 'foryou') {
      const nowSec = Math.floor(Date.now() / 1000)
      const since24h = nowSec - 86400
      const suppSeenContent = new Map<string, Set<string>>()
      const suppAuthorCounts = new Map<string, number>()
      const filterCleanSupp = (evs: readonly Event[], cap: number, minTextLen = 30) => {
        const out: Event[] = []
        for (const e of evs) {
          if (e.created_at < since24h) continue
          if (!isTopLevelNote(e)) continue
          if (get().isEventMuted(e) || get().isEventDeleted(e)) continue
          if (extractEventHashtags(e).length > 4) continue
          const textOnly = e.content
            .replace(/https?:\/\/[^\s]+/gi, '')
            .replace(/nostr:[0-9a-z]+/gi, '')
            .trim()
          if (
            textOnly.length < minTextLen &&
            !(minTextLen < 30 && /https?:\/\//i.test(e.content))
          ) {
            continue
          }
          const verdict = evaluateNoteSpam(e, {
            myPubkey,
            follows: wotForYouAuthors || undefined,
            seenContentAuthors: suppSeenContent,
            authorCounts: suppAuthorCounts,
            maxPerAuthor: 1,
          })
          // Zero-tolerance on supplementary non-follow picks (score must be <= 0)
          if (verdict.isSpam || verdict.score > 0) continue
          out.push(e)
          if (out.length >= cap) break
        }
        return out
      }

      const suppQueries: Promise<Event[]>[] = []

      if (
        myPubkey &&
        forYouIncludeWotZapped &&
        wotForYouAuthors &&
        wotForYouAuthors.size > 0
      ) {
        const wotAuthorsList = [...wotForYouAuthors].slice(0, 150)
        const wotZappedPromise = Promise.all([
          nostrPool
            .queryFast(
              mergedFollowingRelays,
              [{ kinds: [9735], '#p': wotAuthorsList, since: since24h, limit: 150 }],
              { maxWaitMs: 3200, eoseGraceMs: 300, signal: feedSignal },
            )
            .catch(() => []),
          nostrPool
            .queryFast(
              mergedFollowingRelays,
              [{ kinds: [9735], since: since24h, limit: 150 }],
              { maxWaitMs: 3200, eoseGraceMs: 300, signal: feedSignal },
            )
            .catch(() => []),
        ])
          .then(async ([receivedZaps, recentZaps]) => {
            if (feedSignal.aborted) return []
            const dedupZaps = new Map<string, Event>()
            for (const z of [...receivedZaps, ...recentZaps]) {
              if (!dedupZaps.has(z.id)) dedupZaps.set(z.id, z as Event)
            }
            const acceptedZaps: Event[] = []
            const byTarget = new Map<
              string,
              { satsTotal: number; latestAt: number; senderInWot: boolean }
            >()
            for (const z of dedupZaps.values()) {
              const parsedZap = parseLiveZapReceipt(z, nowSec)
              if (!parsedZap?.targetEventId) continue
              const senderInWot = wotForYouAuthors.has(parsedZap.senderPubkey)
              const recipientInWot = wotForYouAuthors.has(parsedZap.recipientPubkey)
              if (!senderInWot && !recipientInWot) continue
              acceptedZaps.push(z)
              const cur = byTarget.get(parsedZap.targetEventId) || {
                satsTotal: 0,
                latestAt: 0,
                senderInWot: false,
              }
              cur.satsTotal += parsedZap.sats
              if (parsedZap.createdAt > cur.latestAt) cur.latestAt = parsedZap.createdAt
              if (senderInWot) cur.senderInWot = true
              byTarget.set(parsedZap.targetEventId, cur)
            }
            if (acceptedZaps.length > 0) get().ingestEventsBatch(acceptedZaps)

            const targetIds = [...byTarget.entries()]
              .sort(
                (a, b) =>
                  Number(b[1].senderInWot) - Number(a[1].senderInWot) ||
                  b[1].satsTotal - a[1].satsTotal ||
                  b[1].latestAt - a[1].latestAt,
              )
              .slice(0, 25)
              .map(([id]) => id)
            if (targetIds.length === 0) return []

            const cached = get().events
            const notesById = new Map<string, Event>()
            const missingIds: string[] = []
            for (const id of targetIds) {
              const ev = cached[id]
              if (ev && isTopLevelNote(ev)) notesById.set(id, ev)
              else missingIds.push(id)
            }
            if (missingIds.length > 0) {
              const fetchedNotes = await nostrPool
                .queryFast(mergedFollowingRelays, [{ ids: missingIds }], {
                  maxWaitMs: 3000,
                  eoseGraceMs: 300,
                  signal: feedSignal,
                })
                .catch(() => [])
              if (feedSignal.aborted) return []
              for (const ev of fetchedNotes) {
                if (isTopLevelNote(ev)) notesById.set(ev.id, ev as Event)
              }
            }
            const orderedNotes = targetIds
              .map((id) => notesById.get(id))
              .filter((ev): ev is Event => Boolean(ev))
            return filterCleanSupp(orderedNotes, 12, 16)
          })
          .catch(() => [])
        suppQueries.push(wotZappedPromise)
      }

      if (!myPubkey || forYouIncludeTrending) {
        suppQueries.push(
          nostrPool
            .queryFast([TRENDING_RELAY], [{ kinds: [1], limit: 20 }], {
              maxWaitMs: 3200,
              eoseGraceMs: 300,
              signal: feedSignal,
            })
            .then((evs) => filterCleanSupp(evs, 5)),
        )
      }

      if (forYouTopicTags.length > 0) {
        // nostr.wine removed: it is paywalled with created_at_upper_limit: 300, so it
        // could not contribute to a since: since24h hashtag query anyway.
        // Query ALL enabled topic tags (was capped at the first 20 of 40).
        const curatedTagRelays = [FIREWISP_RELAY]
        for (let i = 0; i < forYouTopicTags.length; i += 10) {
          suppQueries.push(
            nostrPool
              .queryFast(
                curatedTagRelays,
                [{ kinds: [1], '#t': forYouTopicTags.slice(i, i + 10), since: since24h, limit: 20 }],
                { maxWaitMs: 3500, eoseGraceMs: 300, signal: feedSignal },
              )
              .then((evs) => filterCleanSupp(evs, 5)),
          )
        }
      }

      if (!myPubkey) {
        suppQueries.push(
          nostrPool
            .queryFast([FIREWISP_RELAY], [{ kinds: [1, 20, 21, 22, 1068, 6969], limit: 20 }], {
              maxWaitMs: 3000,
              eoseGraceMs: 300,
              signal: feedSignal,
            })
            .then((evs) => evs.map((e) => e as Event)),
        )
      }

      void Promise.allSettled(suppQueries).then((results) => {
        if (feedSignal.aborted) return
        const suppEvents: Event[] = []
        for (const r of results) {
          if (r.status === 'fulfilled') suppEvents.push(...r.value)
        }
        if (!hasPrimaryFeedQueries) {
          set({ loadingFeed: false })
        }
        if (suppEvents.length === 0) return
        get().ingestEventsBatch(suppEvents)
        const suppAuthors = [...new Set(suppEvents.map((ev) => ev.pubkey))]
        if (suppAuthors.length > 0) void get().fetchProfiles(suppAuthors)
        set((st) => {
          const eventsMap = { ...st.events }
          const nextSuppIds = { ...st.forYouSuppIds }
          let nextIds = st.forYouFeedIds
          for (const ev of suppEvents) {
            eventsMap[ev.id] = ev
            nextSuppIds[ev.id] = true
            nextIds = insertSortedUnique(nextIds, ev, eventsMap)
          }
          return { events: eventsMap, forYouFeedIds: nextIds, forYouSuppIds: nextSuppIds }
        })
      })
    }

    const cleanupFeed = () => {
      feedAbort.abort()
      authorBatcher.cancel()
      feedSub.close()
      if (activeOutboxDeltaSession?.signal === feedSignal) {
        activeOutboxDeltaSession = null
      }
      if (activeFeedCleanup === cleanupFeed) {
        activeFeedCleanup = null
        activeFeedRelays = []
      }
    }
    activeFeedCleanup = cleanupFeed
    return cleanupFeed
  },

  markNotificationRead: (pubkey, eventId) => {
    if (!eventId) return
    const state = get()
    if (state.readNotificationIds[eventId]) return
    const nextRead: Record<string, true> = { ...state.readNotificationIds, [eventId]: true }
    const keys = Object.keys(nextRead)
    if (keys.length > MAX_STORED_READ_NOTIF_IDS) {
      for (const oldKey of keys.slice(0, keys.length - MAX_STORED_READ_NOTIF_IDS)) {
        delete nextRead[oldKey]
      }
    }
    const baseSeen =
      state.notificationsLastSeenAt > 0
        ? state.notificationsLastSeenAt
        : loadNotifReadState(pubkey).lastSeenAt
    saveNotifReadState(pubkey, baseSeen, nextRead)
    set({ notificationsLastSeenAt: baseSeen, readNotificationIds: nextRead })
  },

  markNotificationsRead: (pubkey, latestSec) => {
    const nowSec = Math.floor(Date.now() / 1000)
    const next = Math.max(nowSec, latestSec || 0, get().notificationsLastSeenAt)
    saveNotifReadState(pubkey, next, {})
    set({ notificationsLastSeenAt: next, readNotificationIds: {} })
  },

  subscribeNotifications: (pubkey, opts) => {
    const preserveState = Boolean(opts?.preserveState)
    const overrideSince = opts?.since
    if (activeNotifCleanup) {
      try {
        activeNotifCleanup()
      } catch {
        // ignore previous notification cleanup
      }
      activeNotifCleanup = null
    }

    const cleanPk = pubkey.toLowerCase()
    if (!preserveState) {
      const stored = loadNotifReadState(cleanPk)
      set((s) => ({
        notificationsLastSeenAt:
          s.notificationsLastSeenAt > stored.lastSeenAt
            ? s.notificationsLastSeenAt
            : stored.lastSeenAt,
        readNotificationIds: { ...stored.readIds, ...s.readNotificationIds },
        noMoreOlderNotifications: false,
        oldestNotificationCursor: null,
      }))
    }
    const inboxQuery = buildNotificationsInboxQuery({
      ownPubkey: pubkey,
      userReadRelays: [...useSettingsStore.getState().getReadRelays(), ...get().userReadRelays],
      limit: preserveState ? 40 : 150,
    })
    if (typeof overrideSince === 'number') {
      inboxQuery.filter.since = overrideSince
    }
    activeNotifRelays = inboxQuery.relays
    const notifAbort = new AbortController()
    const pendingActors = new Set<string>()
    let actorTimer: ReturnType<typeof setTimeout> | null = null
    const queueActorProfile = (pk: string) => {
      pendingActors.add(pk)
      if (!actorTimer) {
        actorTimer = setTimeout(() => {
          actorTimer = null
          const batch = [...pendingActors]
          pendingActors.clear()
          if (batch.length > 0) void get().fetchProfiles(batch)
        }, 300)
      }
    }
    const sub = nostrPool.subscribeVerified(
      inboxQuery.relays,
      inboxQuery.filter,
      {
        signal: notifAbort.signal,
        onclose: (relayUrl) => livenessWatcher?.notifyRelayDrop('notifications', relayUrl),
        onevent: (rawEv) => {
          if (notifAbort.signal.aborted) return
          const ev = rawEv as Event
          if (!isNotificationAddressedToPubkey(ev, cleanPk)) return
          if (ev.kind === 9735) {
            // Forged/malformed/unsettled receipts never enter the notification inbox.
            // Batch D: bind the receipt to the signed-in recipient (cleanPk).
            const zapInfo = parseZapReceiptInfo(ev, { expectedRecipientPubkey: cleanPk })
            if (!zapInfo.sats || zapInfo.sats <= 0) return
          }
          if (ev.kind === 9323) {
            if (!isValidNotificationScrapReceipt(ev, cleanPk)) return
            if (!notificationScrapOutpointsSeeded) {
              for (const id of get().notificationIds) {
                const prior = get().events[id]
                if (prior?.kind === 9323) {
                  const key = scrapOutpointKeyOf(prior)
                  if (key) notificationScrapOutpoints.add(key)
                }
              }
              notificationScrapOutpointsSeeded = true
            }
            const outpoint = scrapOutpointKeyOf(ev)
            if (outpoint && notificationScrapOutpoints.has(outpoint)) return
            if (outpoint) notificationScrapOutpoints.add(outpoint)
          }
          const actorPubkey =
            ev.kind === 9735
              ? parseZapReceiptInfo(ev, { expectedRecipientPubkey: cleanPk }).senderPubkey
              : ev.pubkey.toLowerCase()
          if (actorPubkey === cleanPk) return
          if (get().isEventMuted(ev) || get().isEventDeleted(ev)) return
          enqueueStreamingEvent(ev, (batch) => get().ingestEventsBatch(batch))
          queueActorProfile(actorPubkey)
          set((s) => {
            if (s.notificationIds.includes(ev.id)) return s
            const eventsMap = { ...s.events, [ev.id]: ev }
            return {
              events: eventsMap,
              notificationIds: insertSortedUnique(s.notificationIds, ev, eventsMap),
            }
          })
        },
      },
    )
    const cleanupNotif = () => {
      notifAbort.abort()
      if (actorTimer) clearTimeout(actorTimer)
      sub.close()
      if (activeNotifCleanup === cleanupNotif) {
        activeNotifCleanup = null
        activeNotifRelays = []
      }
    }
    activeNotifCleanup = cleanupNotif
    return cleanupNotif
  },

  loadOlderNotifications: async (pubkey) => {
    const cleanPk = pubkey.trim().toLowerCase()
    if (!cleanPk || get().loadingOlderNotifications) return 0

    const stateNow = get()
    let oldest = stateNow.oldestNotificationCursor ?? Infinity
    for (const id of stateNow.notificationIds) {
      const ev = stateNow.events[id]
      if (ev && ev.created_at < oldest) {
        oldest = ev.created_at
      }
    }
    const until = Number.isFinite(oldest) ? oldest - 1 : Math.floor(Date.now() / 1000)
    if (until <= 0) {
      set({ noMoreOlderNotifications: true })
      return 0
    }

    const inboxQuery = buildNotificationsInboxQuery({
      ownPubkey: cleanPk,
      userReadRelays: [...useSettingsStore.getState().getReadRelays(), ...stateNow.userReadRelays],
      limit: 80,
    })

    set({ loadingOlderNotifications: true })
    try {
      const fetched = await nostrPool.query(inboxQuery.relays, { ...inboxQuery.filter, until }, 5000)
      const activeAuthPk = useAuthStore.getState().pubkey?.toLowerCase() ?? null
      if (activeAuthPk && activeAuthPk !== cleanPk) {
        return 0
      }

      if (fetched.length === 0) {
        set({ noMoreOlderNotifications: true })
        return 0
      }

      let minFetchedSec = Infinity
      const kept: Event[] = []
      const actorPubkeys = new Set<string>()
      for (const rawEv of fetched) {
        if (rawEv.created_at < minFetchedSec) minFetchedSec = rawEv.created_at
        if (!isNotificationAddressedToPubkey(rawEv, cleanPk)) continue
        if (rawEv.kind === 9735) {
          const zi = parseZapReceiptInfo(rawEv, { expectedRecipientPubkey: cleanPk })
          if (!zi.sats || zi.sats <= 0) continue
        }
        if (rawEv.kind === 9323) {
          if (!isValidNotificationScrapReceipt(rawEv, cleanPk)) continue
          if (!notificationScrapOutpointsSeeded) {
            for (const id of get().notificationIds) {
              const prior = get().events[id]
              if (prior?.kind === 9323) {
                const key = scrapOutpointKeyOf(prior)
                if (key) notificationScrapOutpoints.add(key)
              }
            }
            notificationScrapOutpointsSeeded = true
          }
          const outpoint = scrapOutpointKeyOf(rawEv)
          if (outpoint && notificationScrapOutpoints.has(outpoint)) continue
          if (outpoint) notificationScrapOutpoints.add(outpoint)
        }
        const actorPubkey =
          rawEv.kind === 9735
            ? parseZapReceiptInfo(rawEv, { expectedRecipientPubkey: cleanPk }).senderPubkey.toLowerCase()
            : rawEv.pubkey.toLowerCase()
        if (actorPubkey === cleanPk) continue
        if (get().isEventMuted(rawEv) || get().isEventDeleted(rawEv)) continue
        kept.push(rawEv)
        if (actorPubkey) actorPubkeys.add(actorPubkey)
      }

      if (kept.length > 0) {
        get().ingestEventsBatch(kept)
      }
      if (actorPubkeys.size > 0) {
        void get().fetchProfiles([...actorPubkeys])
      }

      let addedCount = 0
      set((s) => {
        const eventsMap = { ...s.events }
        const seen = new Set(s.notificationIds)
        let nextIds = s.notificationIds
        for (const ev of kept) {
          eventsMap[ev.id] = ev
          if (!seen.has(ev.id)) {
            seen.add(ev.id)
            nextIds = insertSortedUnique(nextIds, ev, eventsMap)
            addedCount++
          }
        }
        const nextCursor = Math.min(s.oldestNotificationCursor ?? Infinity, minFetchedSec)
        return {
          events: eventsMap,
          notificationIds: nextIds,
          oldestNotificationCursor: Number.isFinite(nextCursor) ? nextCursor : s.oldestNotificationCursor,
          noMoreOlderNotifications:
            addedCount === 0 && minFetchedSec >= until ? true : s.noMoreOlderNotifications,
        }
      })

      return addedCount
    } finally {
      set({ loadingOlderNotifications: false })
    }
  },

  subscribeDms: () => {
    const signer = useAuthStore.getState().signer
    if (!signer || !signer.canEncrypt) return () => {}
    const myPubkey = signer.pubkey.toLowerCase()

    if (activeDmSub && activeDmSub.ownerPubkey === myPubkey) {
      activeDmSub.refCount += 1
      const subRef = activeDmSub
      let released = false
      return () => {
        if (released) return
        released = true
        if (activeDmSub !== subRef) return
        subRef.refCount -= 1
        if (subRef.refCount <= 0) {
          activeDmSub = null
          subRef.cleanup()
        }
      }
    }

    if (activeDmSub) {
      try {
        activeDmSub.cleanup()
      } catch {
        // ignore stale DM cleanup
      }
      activeDmSub = null
    }

    const isMetadataOnlyDmHost = (url: string): boolean => {
      try {
        return new URL(url).hostname.toLowerCase() === 'purplepag.es'
      } catch {
        return false
      }
    }
    const DM_GIFT_WRAP_LIMIT = 500
    const DM_DECRYPT_CONCURRENCY = 4

    const strictOnlyInit = useSettingsStore.getState().strictRelayOnly
    const configuredRead = [
      ...new Set([...useSettingsStore.getState().getReadRelays(), ...get().userReadRelays]),
    ]
      .map((u) => sanitizeRelayUrl(u))
      .filter((u): u is string => u !== null && !isMetadataOnlyDmHost(u))
    const configuredReadSet = new Set(configuredRead)
    const initialDmRelays = get().userDmRelays
      .map((u) => sanitizeRelayUrl(u))
      .filter((u): u is string => u !== null && !isMetadataOnlyDmHost(u))
      .filter((u) => !strictOnlyInit || configuredReadSet.has(u))
    // Put own kind:10050 DM relays FIRST so general read relays can never push them past the cap.
    const baseRelays = [...new Set([...initialDmRelays, ...configuredRead])].slice(0, 14)
    const baseNormalizedSet = new Set(baseRelays)
    const authenticatedBaseSet = new Set(initialDmRelays)
    const filter = { kinds: [1059], '#p': [myPubkey], limit: DM_GIFT_WRAP_LIMIT }
    let active = true

    // Hydrate decrypted NIP-17 DMs and Firemail instantly from isolated per-pubkey IndexedDB
    void Promise.all([loadCachedNip17Dms(myPubkey), loadCachedFiremail(myPubkey)])
      .then(([cachedDms, cachedMails]) => {
        if (!active || useAuthStore.getState().pubkey?.toLowerCase() !== myPubkey) return
        set((s) => {
          let nextDms = s.dms
          for (const dm of cachedDms.dms) {
            nextDms = insertDmSorted(nextDms, dm)
          }
          const mailMap = new Map<string, FiremailMessage>()
          for (const m of [...s.firemails, ...cachedMails]) {
            if (!mailMap.has(m.id)) mailMap.set(m.id, m)
          }
          const nextMails = [...mailMap.values()].sort((a, b) => b.createdAt - a.createdAt)
          return {
            dms: nextDms,
            firemails: nextMails,
            oldestDmWrapCursor:
              cachedDms.oldestWrapCreatedAt !== null
                ? Math.min(s.oldestDmWrapCursor ?? Infinity, cachedDms.oldestWrapCreatedAt)
                : s.oldestDmWrapCursor,
          }
        })
      })
      .catch(() => {
        // IndexedDB hydration is best-effort
      })

    // Bounded newest-first decrypt queue so NIP-07 browser extensions and NIP-46 bunkers
    // are never flooded with 200+ concurrent nip44Decrypt IPC calls on initial sync.
    // Only record wrap.id in seenDmWraps AFTER unwrapGiftWrapPayload settles cleanly — transient
    // signer timeouts stay retryable via Refresh instead of poisoning seenDmWraps permanently.
    const pendingWraps: Event[] = []
    const queuedOrInFlightWraps = new Set<string>()
    let activeDecrypts = 0

    const pumpDecryptQueue = () => {
      while (active && activeDecrypts < DM_DECRYPT_CONCURRENCY && pendingWraps.length > 0) {
        const wrap = pendingWraps.shift()!
        activeDecrypts += 1
        void unwrapGiftWrapPayload(wrap, signer)
          .then((payload) => {
            // Structurally valid or invalid/spoofed — mark seen so we don't re-decrypt endlessly.
            recordSeenDmWrap(wrap.id)
            if (!active || !payload) return
            if (payload.type === 'dm') {
              const dm = payload.dm
              void get().fetchProfiles([dm.peerPubkey])
              set((s) => {
                const next = insertDmSorted(s.dms, dm)
                if (next !== s.dms) {
                  void persistNip17Dms(myPubkey, [dm], wrap.created_at)
                }
                const nextCursor = Math.min(s.oldestDmWrapCursor ?? Infinity, wrap.created_at)
                return {
                  ...(next === s.dms ? {} : { dms: next }),
                  oldestDmWrapCursor: Number.isFinite(nextCursor) ? nextCursor : s.oldestDmWrapCursor,
                }
              })
              return
            }
            if (payload.type === 'firemail') {
              const mail = payload.mail
              void get().fetchProfiles([mail.senderPubkey, mail.recipientPubkey])
              set((s) => {
                if (s.firemails.some((m) => m.id === mail.id)) return s
                const nextMails = [mail, ...s.firemails].sort((a, b) => b.createdAt - a.createdAt)
                void persistFiremailMessages(myPubkey, [mail])
                return { firemails: nextMails }
              })
              return
            }
            if (payload.type === 'marmotWelcome') {
              void import('./useMarmotStore')
                .then((m) => m.useMarmotStore.getState().receiveWelcomeRumor(payload.rumor))
                .catch(() => {})
              return
            }
            const reaction = payload.reaction
            set((s) => {
              const nextReactions = appendDmReactionBounded(s.dmReactions, reaction)
              return nextReactions ? { dmReactions: nextReactions } : s
            })
          })
          .catch(() => {
            // Transient signer failure/timeout — leave out of seenDmWraps so Refresh can retry.
          })
          .finally(() => {
            queuedOrInFlightWraps.delete(wrap.id)
            activeDecrypts -= 1
            if (active) pumpDecryptQueue()
          })
      }
    }

    const handleWrap = (wrap: Event) => {
      if (!active) return
      if (seenDmWraps.has(wrap.id) || queuedOrInFlightWraps.has(wrap.id)) return
      queuedOrInFlightWraps.add(wrap.id)
      // Insert newest-first so latest conversations decrypt and appear immediately.
      let idx = pendingWraps.length
      while (idx > 0 && pendingWraps[idx - 1].created_at < wrap.created_at) {
        idx -= 1
      }
      pendingWraps.splice(idx, 0, wrap)
      pumpDecryptQueue()
    }

    const baseOnAuth =
      initialDmRelays.length > 0
        ? createScopedRelayAuthHandler({
            allowedRelays: initialDmRelays,
            signer,
            getActivePubkey: () => useAuthStore.getState().pubkey,
          })
        : undefined
    const baseSub = nostrPool.subscribeVerified(baseRelays, [filter], {
      onevent: (ev) => handleWrap(ev as Event),
      ...(baseOnAuth ? { onauth: baseOnAuth } : {}),
    })
    let extraSub: { close: () => void } | null = null

    const refreshDmRelays = (nextRelays: string[]) => {
      if (!active) return
      extraSub?.close()
      extraSub = null
      const strictOnly = useSettingsStore.getState().strictRelayOnly
      const eligibleOwnRelays = strictOnly
        ? nextRelays.filter((url) => {
            const clean = sanitizeRelayUrl(url)
            return Boolean(clean && !isMetadataOnlyDmHost(clean) && baseNormalizedSet.has(clean))
          })
        : nextRelays.filter((url) => {
            const clean = sanitizeRelayUrl(url)
            return Boolean(clean && !isMetadataOnlyDmHost(clean))
          })
      const relaysNeedingSub = eligibleOwnRelays.filter((url) => {
        const clean = sanitizeRelayUrl(url)
        return Boolean(clean && !authenticatedBaseSet.has(clean))
      })
      if (relaysNeedingSub.length > 0 && active) {
        const dmOnAuth = createScopedRelayAuthHandler({
          allowedRelays: relaysNeedingSub,
          signer,
          getActivePubkey: () => useAuthStore.getState().pubkey,
        })
        extraSub = nostrPool.subscribeVerified(relaysNeedingSub, [filter], {
          onevent: (ev) => handleWrap(ev as Event),
          onauth: dmOnAuth,
        })
      }
    }

    void nostrPool
      .query(baseRelays, { kinds: [KIND_DM_RELAYS], authors: [myPubkey], limit: 2 }, 2500)
      .then((evs) => {
        if (!active) return
        const ownDmRelays = extractDmRelayUrls(evs)
        if (ownDmRelays.length === 0) return
        set({ userDmRelays: ownDmRelays })
        refreshDmRelays(ownDmRelays)
      })
      .catch(() => {
        // Own kind-10050 query is best-effort
      })

    const subEntry = {
      ownerPubkey: myPubkey,
      refCount: 1,
      refreshDmRelays,
      cleanup: () => {
        active = false
        pendingWraps.length = 0
        queuedOrInFlightWraps.clear()
        baseSub.close()
        extraSub?.close()
      },
    }
    activeDmSub = subEntry

    let released = false
    return () => {
      if (released) return
      released = true
      if (activeDmSub !== subEntry) return
      subEntry.refCount -= 1
      if (subEntry.refCount <= 0) {
        activeDmSub = null
        subEntry.cleanup()
      }
    }
  },

  refreshDms: async () => {
    const signer = useAuthStore.getState().signer
    if (!signer || !signer.canEncrypt) {
      return { foundCount: 0, relayCount: 0 }
    }
    const isMetadataOnlyDmHost = (url: string): boolean => {
      try {
        return new URL(url).hostname.toLowerCase() === 'purplepag.es'
      } catch {
        return false
      }
    }
    const DM_GIFT_WRAP_LIMIT = 500
    const DM_REFRESH_TIMEOUT_MS = 8_000
    const myPubkey = signer.pubkey.toLowerCase()
    const ownDmRelays = get().userDmRelays
    const strictOnly = useSettingsStore.getState().strictRelayOnly
    const baseRelays = [...useSettingsStore.getState().getReadRelays(), ...get().userReadRelays]
      .map((u) => sanitizeRelayUrl(u))
      .filter((u): u is string => u !== null && !isMetadataOnlyDmHost(u))
    const baseSet = new Set(baseRelays)
    const eligibleOwn = ownDmRelays
      .map((u) => sanitizeRelayUrl(u))
      .filter((u): u is string => u !== null && !isMetadataOnlyDmHost(u))
      .filter((u) => !strictOnly || baseSet.has(u))
    // Put own kind:10050 DM relays FIRST so general read relays never crowd them out.
    const targets = [...new Set([...eligibleOwn, ...baseRelays])].slice(0, 14)
    if (targets.length === 0) {
      return { foundCount: 0, relayCount: 0 }
    }

    for (const url of targets) {
      nostrPool.clearRelayCooldown(url)
    }
    const onauth =
      eligibleOwn.length > 0
        ? createScopedRelayAuthHandler({
            allowedRelays: eligibleOwn,
            signer,
            getActivePubkey: () => useAuthStore.getState().pubkey,
          })
        : undefined

    const wrapsById = new Map<string, Event>()
    let sub: { close: () => void } | null = null
    try {
      await new Promise<void>((resolve) => {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve()
        }
        const timer = setTimeout(finish, DM_REFRESH_TIMEOUT_MS)
        sub = nostrPool.subscribeVerified(targets, [{ kinds: [1059], '#p': [myPubkey], limit: DM_GIFT_WRAP_LIMIT }], {
          onevent: (ev) => {
            const wrap = ev as Event
            if (!wrapsById.has(wrap.id)) wrapsById.set(wrap.id, wrap)
          },
          oneose: finish,
          ...(onauth ? { onauth } : {}),
        })
        if (settled) {
          (sub as { close: () => void }).close()
        }
      })
    } finally {
      try {
        (sub as { close: () => void } | null)?.close()
      } catch {
        // ignore close error
      }
    }

    const wraps = [...wrapsById.values()].sort((a, b) => b.created_at - a.created_at)
    let foundCount = 0
    const peerPubkeys = new Set<string>()
    for (const wrap of wraps) {
      if (useAuthStore.getState().pubkey?.toLowerCase() !== myPubkey) {
        return { foundCount: 0, relayCount: targets.length }
      }
      if (seenDmWraps.has(wrap.id)) continue
      try {
        const payload = await unwrapGiftWrapPayload(wrap, signer)
        recordSeenDmWrap(wrap.id)
        if (useAuthStore.getState().pubkey?.toLowerCase() !== myPubkey) {
          return { foundCount: 0, relayCount: targets.length }
        }
        if (!payload) continue
        if (payload.type === 'dm') {
          const dm = payload.dm
          peerPubkeys.add(dm.peerPubkey)
          set((s) => {
            const next = insertDmSorted(s.dms, dm)
            if (next === s.dms) return s
            foundCount += 1
            void persistNip17Dms(myPubkey, [dm], wrap.created_at)
            const nextCursor = Math.min(s.oldestDmWrapCursor ?? Infinity, wrap.created_at)
            return {
              dms: next,
              oldestDmWrapCursor: Number.isFinite(nextCursor) ? nextCursor : s.oldestDmWrapCursor,
            }
          })
        } else if (payload.type === 'firemail') {
          const mail = payload.mail
          peerPubkeys.add(mail.senderPubkey)
          set((s) => {
            if (s.firemails.some((m) => m.id === mail.id)) return s
            foundCount += 1
            void persistFiremailMessages(myPubkey, [mail])
            return {
              firemails: [mail, ...s.firemails].sort((a, b) => b.createdAt - a.createdAt),
            }
          })
        } else if (payload.type === 'marmotWelcome') {
          void import('./useMarmotStore')
            .then((m) => m.useMarmotStore.getState().receiveWelcomeRumor(payload.rumor))
            .catch(() => {})
        } else {
          const reaction = payload.reaction
          set((s) => {
            const nextReactions = appendDmReactionBounded(s.dmReactions, reaction)
            return nextReactions ? { dmReactions: nextReactions } : s
          })
        }
      } catch {
        // Transient signer error — leave wrap.id unrecorded so the next Refresh retries it.
      }
    }
    if (peerPubkeys.size > 0) {
      void get().fetchProfiles([...peerPubkeys])
    }
    return { foundCount, relayCount: targets.length }
  },

  publishNote: async ({ content, extraTags = [], replyTo, kind = 1 }) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      throw new Error('Sign in with a signing method (NIP-07, Bunker, or key) to publish')
    }
    if (
      containsNsecSecret(content) ||
      extraTags.some((t) => Array.isArray(t) && t.some((v) => containsNsecSecret(v)))
    ) {
      throw new Error(NSEC_BLOCK_MESSAGE)
    }
    const cleanedContent = stripTrackingParamsInText(content).text
    const settings = useSettingsStore.getState()
    const tags: string[][] = [...extraTags]

    if (replyTo) {
      const parentRefs = extractReplyRefs(replyTo)
      if (parentRefs.rootId && parentRefs.rootId !== replyTo.id) {
        tags.push(['e', parentRefs.rootId, FIREWISP_RELAY, 'root'])
        tags.push(['e', replyTo.id, FIREWISP_RELAY, 'reply'])
      } else {
        tags.push(['e', replyTo.id, FIREWISP_RELAY, 'root'])
      }
      const pSet = new Set<string>([replyTo.pubkey.toLowerCase()])
      for (const pt of replyTo.tags) {
        if (pt[0] === 'p' && pt[1] && /^[0-9a-f]{64}$/i.test(pt[1])) {
          pSet.add(pt[1].toLowerCase())
          if (pSet.size >= 10) break
        }
      }
      for (const p of pSet) tags.push(['p', p])
    }

    // Extract NIP-18 `q` + `p` tags from inline `nostr:nevent1...` / `nostr:note1...` quotes (never emit reply `e` tags)
    const quoteRefs = extractQuoteTagsFromContent(cleanedContent, get().events, FIREWISP_RELAY)
    for (const ref of quoteRefs) {
      if (!tags.some((t) => t[0] === 'q' && t[1]?.toLowerCase() === ref.eventId)) {
        tags.push(ref.qTag)
      }
      if (
        ref.authorPubkey &&
        !tags.some((t) => t[0] === 'p' && t[1]?.toLowerCase() === ref.authorPubkey)
      ) {
        tags.push(['p', ref.authorPubkey])
      }
    }

    // Extract inline NIP-27 `nostr:npub1...` / `nostr:nprofile1...` mention `p` tags
    const mentionedPubkeys = extractMentionPubkeysFromContent(cleanedContent)
    for (const pk of mentionedPubkeys) {
      if (!tags.some((t) => t[0] === 'p' && t[1]?.toLowerCase() === pk)) {
        tags.push(['p', pk])
      }
    }

    // Extract #hashtags into `t` tags (strip URLs first so #fragments aren't tagged)
    const hashtags = cleanedContent.replace(/https?:\/\/\S+/gi, ' ').match(/#[a-zA-Z0-9_]{1,64}/g) || []
    const tSeen = new Set<string>()
    for (const h of hashtags) {
      const clean = h.slice(1).toLowerCase()
      if (!tSeen.has(clean)) {
        tSeen.add(clean)
        tags.push(['t', clean])
      }
    }

    // Attach NIP-30 `emoji` tags for built-in `:fw_*:` and user NIP-30 emoji packs in the note
    appendNip30EmojiTags(cleanedContent, tags, get().userEmojiLookup)

    if (settings.clientTagEnabled) {
      tags.push(['client', CLIENT_TAG_VALUE])
    }
    if (
      settings.blockHeightTagEnabled &&
      !tags.some((t) => t[0]?.toLowerCase() === 'blockheight')
    ) {
      const tip = await getBlockTipForTag()
      if (tip !== null) tags.push(buildBlockHeightTag(tip))
    }

    let unsigned: UnsignedEvent = {
      kind,
      pubkey: signer.pubkey,
      created_at: Math.floor(Date.now() / 1000),
      tags,
      content: cleanedContent.trim(),
    }

    if (settings.notePowEnabled && settings.notePowBits > 0) {
      set({ powBusyMessage: `Mining ${settings.notePowBits}-bit NIP-13 PoW…` })
      try {
        const mined = await minePowAsync(unsigned, settings.notePowBits)
        unsigned = mined.event
      } finally {
        set({ powBusyMessage: null })
      }
    }

    const signed = await signer.signEvent({
      kind: unsigned.kind,
      created_at: unsigned.created_at,
      tags: unsigned.tags,
      content: unsigned.content,
    })

    // Optimistic UI: surface the signed event immediately before waiting on slow relays
    get().ingestEvent(signed)
    set((s) => {
      const eventsMap = { ...s.events, [signed.id]: signed }
      return {
        events: eventsMap,
        forYouFeedIds: insertSortedUnique(s.forYouFeedIds, signed, eventsMap),
        firewispFeedIds: insertSortedUnique(s.firewispFeedIds, signed, eventsMap),
        followingFeedIds: insertSortedUnique(s.followingFeedIds, signed, eventsMap),
        globalFeedIds: insertSortedUnique(s.globalFeedIds, signed, eventsMap),
      }
    })

    const writeRelays = [...new Set([...settings.getWriteRelays(), ...get().userWriteRelays])]
    const hasRecipientP = signed.tags.some((t) => t[0] === 'p' && t[1])
    let okCount = 0
    let targetCount = writeRelays.length
    if (settings.outboxRoutingEnabled && hasRecipientP) {
      const fanout = await publishWithOutboxFanout({
        event: signed,
        ownPubkey: signer.pubkey,
        userWriteRelays: writeRelays,
        relayLists: get().relayLists,
        replyTargetPubkey: replyTo?.pubkey,
        pool: nostrPool,
        health: relayHealth,
      })
      okCount = fanout.confirmed ? 1 : 0
      targetCount = fanout.targetRelays.length || writeRelays.length
    } else {
      const results = await nostrPool.publish(writeRelays, signed, {
        fast: true,
        timeoutMs: 4500,
      })
      okCount = results.filter((r) => r.ok).length
    }

    set({
      toastMessage:
        okCount > 0
          ? settings.outboxRoutingEnabled && hasRecipientP
            ? `Published (outbox fan-out to ${targetCount} relays)`
            : `Published (${writeRelays.length} relays)`
          : 'Warning: relays did not confirm publish',
    })
    return signed
  },

  toggleLike: async (target, emoji = '+', customEmojiUrl) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      useAuthStore.getState().openAuthModal()
      return
    }
    const reactionKey = normalizeReactionEmoji(emoji) ?? '+'
    if (get().userReactions[target.id]?.[reactionKey]) return
    if (reactionKey === '+' && get().userLiked[target.id]) return
    const settings = useSettingsStore.getState()

    const tags: string[][] = [
      ['e', target.id],
      ['p', target.pubkey],
      ['k', String(target.kind)],
    ]
    const shortcode = extractShortcode(reactionKey)
    if (shortcode) {
      const builtin = getBuiltinEmoteByKey(reactionKey)
      const tagUrl = builtin
        ? builtin.publicUrl
        : sanitizePublicHttpsUrl(customEmojiUrl || get().reactionEmojiUrls[target.id]?.[reactionKey])
      if (tagUrl) {
        tags.push(['emoji', shortcode, tagUrl])
      }
    }
    if (settings.blockHeightTagEnabled) {
      const tip = await getBlockTipForTag()
      if (tip !== null) tags.push(buildBlockHeightTag(tip))
    }

    let unsigned: UnsignedEvent = {
      kind: 7,
      pubkey: signer.pubkey,
      created_at: Math.floor(Date.now() / 1000),
      tags,
      content: reactionKey,
    }

    if (settings.reactionPowEnabled && settings.reactionPowBits > 0) {
      set({ powBusyMessage: `Mining ${settings.reactionPowBits}-bit reaction PoW…` })
      try {
        const mined = await minePowAsync(unsigned, settings.reactionPowBits)
        unsigned = mined.event
      } finally {
        set({ powBusyMessage: null })
      }
    }

    try {
      const signed = await signer.signEvent({
        kind: unsigned.kind,
        created_at: unsigned.created_at,
        tags: unsigned.tags,
        content: unsigned.content,
      })
      get().ingestEvent(signed)
      const writeRelays = [...new Set([...settings.getWriteRelays(), ...get().userWriteRelays])]
      if (settings.outboxRoutingEnabled) {
        await publishWithOutboxFanout({
          event: signed,
          ownPubkey: signer.pubkey,
          userWriteRelays: writeRelays,
          relayLists: get().relayLists,
          replyTargetPubkey: target.pubkey,
          pool: nostrPool,
          health: relayHealth,
        })
      } else {
        await nostrPool.publish(writeRelays, signed)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not publish reaction'
      get().setToast(msg)
    }
  },

  toggleRepost: async (target) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      useAuthStore.getState().openAuthModal()
      return
    }
    const settings = useSettingsStore.getState()
    const writeRelays = [...new Set([...settings.getWriteRelays(), ...get().userWriteRelays])]
    const existingRepostIds = get().userRepostIds[target.id] || []

    // Undo repost via NIP-09 deletion (matching Fire Wisp Android #106!)
    if (existingRepostIds.length > 0) {
      const delEvent = await signer.signEvent({
        kind: 5,
        created_at: Math.floor(Date.now() / 1000),
        tags: [...existingRepostIds.map((id) => ['e', id]), ['k', '6']],
        content: 'Undo repost',
      })
      get().ingestEvent(delEvent)
      await nostrPool.publish(writeRelays, delEvent)
      set({ toastMessage: 'Repost removed' })
      return
    }

    const tags: string[][] = [
      ['e', target.id, FIREWISP_RELAY],
      ['p', target.pubkey],
    ]
    if (settings.clientTagEnabled) tags.push(['client', CLIENT_TAG_VALUE])
    if (settings.blockHeightTagEnabled) {
      const tip = await getBlockTipForTag()
      if (tip !== null) tags.push(buildBlockHeightTag(tip))
    }

    const repost = await signer.signEvent({
      kind: 6,
      created_at: Math.floor(Date.now() / 1000),
      tags,
      content: JSON.stringify(target),
    })
    get().ingestEvent(repost)
    if (settings.outboxRoutingEnabled) {
      await publishWithOutboxFanout({
        event: repost,
        ownPubkey: signer.pubkey,
        userWriteRelays: writeRelays,
        relayLists: get().relayLists,
        replyTargetPubkey: target.pubkey,
        pool: nostrPool,
        health: relayHealth,
      })
    } else {
      await nostrPool.publish(writeRelays, repost)
    }
    set({ toastMessage: 'Reposted' })
  },

  deleteOwnNote: async (target, reason = 'Deleted by author') => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      useAuthStore.getState().openAuthModal()
      return false
    }
    if (target.kind === 5) {
      set({ toastMessage: 'Deletion events cannot be deleted per NIP-09' })
      return false
    }
    if (target.pubkey.toLowerCase() !== signer.pubkey.toLowerCase()) {
      set({ toastMessage: 'Only the note author can request deletion' })
      return false
    }

    const tags: string[][] = [
      ['e', target.id],
      ['k', String(target.kind)],
    ]
    const coord = getEventAddressCoordinate(target)
    if (coord) {
      tags.push(['a', coord])
    }

    const signed = await signer.signEvent({
      kind: 5,
      created_at: Math.floor(Date.now() / 1000),
      tags,
      content: reason.trim(),
    })

    get().ingestEvent(signed)
    // Ensure target ID is purged from all feed slices & notifications even if it wasn't cached in `events`
    set((s) => {
      const nextConfirmed = s.confirmedDeletedIds[target.id]
        ? s.confirmedDeletedIds
        : { ...s.confirmedDeletedIds, [target.id]: true as const }
      const nextNotifications = s.notificationIds.includes(target.id)
        ? s.notificationIds.filter((id) => id !== target.id)
        : s.notificationIds
      return {
        confirmedDeletedIds: nextConfirmed,
        deletedEventIds: nextConfirmed,
        notificationIds: nextNotifications,
        ...filterAllFeedSlices(s, (id) => id !== target.id),
      }
    })

    const settings = useSettingsStore.getState()
    const writeRelays = normalizeRelayUrls(
      [
        ...settings.getWriteRelays(),
        ...get().userWriteRelays,
        ...(settings.strictRelayOnly ? [] : [FIREWISP_RELAY]),
      ],
      12,
    )
    const results = await nostrPool.publish(writeRelays, signed, {
      fast: true,
      timeoutMs: 4500,
    })
    const okCount = results.filter((r) => r.ok).length
    set({
      toastMessage:
        okCount > 0
          ? 'Deletion request sent to relays (relays may retain copies)'
          : 'Warning: relays did not confirm deletion request',
    })
    return okCount > 0
  },

  loadUserEmojiPacks: async (explicitPubkey) => {
    const targetPubkey = (explicitPubkey ?? useAuthStore.getState().pubkey ?? '').trim().toLowerCase()
    if (!isValidHex64(targetPubkey)) return
    const isSameAccount = () =>
      (useAuthStore.getState().pubkey?.trim().toLowerCase() ?? '') === targetPubkey

    set({ userEmojiPacksLoading: true })
    try {
      const settings = useSettingsStore.getState()
      const relays = normalizeRelayUrls(
        [
          ...(settings.strictRelayOnly ? [] : [FIREWISP_RELAY]),
          ...settings.getReadRelays(),
          ...get().userReadRelays,
        ],
        10,
      )
      if (relays.length === 0) return

      const initialEvents = await nostrPool.queryFast(
        relays,
        [
          { kinds: [KIND_USER_EMOJI_LIST], authors: [targetPubkey], limit: 3 },
          { kinds: [KIND_EMOJI_SET], authors: [targetPubkey], limit: MAX_USER_EMOJI_PACKS },
        ],
        { maxWaitMs: 3000, eoseGraceMs: 400, minEoseRelays: 1 },
      )
      if (!isSameAccount()) return

      const listEvents: Event[] = []
      const ownedSetEvents: Event[] = []
      for (const ev of initialEvents) {
        if (ev.kind === KIND_USER_EMOJI_LIST) listEvents.push(ev as Event)
        else if (ev.kind === KIND_EMOJI_SET) ownedSetEvents.push(ev as Event)
      }

      const latestList = pickLatestReplaceable(listEvents)
      const parsedList = latestList
        ? parseUserEmojiListEvent(latestList)
        : { inlineEmojis: [], setRefs: [] }

      const packsById = new Map<string, UserNip30Pack>()
      if (parsedList.inlineEmojis.length > 0) {
        const listPackId = `list:${targetPubkey}`
        packsById.set(listPackId, {
          id: listPackId,
          title: 'Personal Emojis',
          authorPubkey: targetPubkey,
          emojis: parsedList.inlineEmojis,
        })
      }

      for (const setEv of pickLatestParameterizedReplaceable(ownedSetEvents).values()) {
        const pack = parseEmojiSetEvent(setEv)
        if (pack) packsById.set(pack.id, pack)
      }

      const missingRefs = parsedList.setRefs.filter(
        (ref) => !packsById.has(`30030:${ref.pubkey}:${ref.dTag}`),
      )
      if (missingRefs.length > 0) {
        const extraRelays = normalizeRelayUrls(
          [
            ...relays,
            ...(settings.strictRelayOnly
              ? []
              : missingRefs.map((r) => r.relay).filter((r): r is string => Boolean(r))),
          ],
          12,
        )
        const setFilters: Filter[] = missingRefs.slice(0, MAX_USER_EMOJI_PACKS).map((ref) => ({
          kinds: [KIND_EMOJI_SET],
          authors: [ref.pubkey],
          '#d': [ref.dTag],
          limit: 2,
        }))
        const referencedEvents = await nostrPool.queryFast(extraRelays, setFilters, {
          maxWaitMs: 3000,
          eoseGraceMs: 400,
          minEoseRelays: 1,
        })
        if (!isSameAccount()) return
        for (const setEv of pickLatestParameterizedReplaceable(referencedEvents as Event[]).values()) {
          const pack = parseEmojiSetEvent(setEv)
          if (pack) packsById.set(pack.id, pack)
        }
      }

      const orderedPacks: UserNip30Pack[] = []
      const seenIds = new Set<string>()
      const listPack = packsById.get(`list:${targetPubkey}`)
      if (listPack) {
        orderedPacks.push(listPack)
        seenIds.add(listPack.id)
      }
      for (const ref of parsedList.setRefs) {
        const coord = `30030:${ref.pubkey}:${ref.dTag}`
        const pack = packsById.get(coord)
        if (pack && !seenIds.has(coord)) {
          orderedPacks.push(pack)
          seenIds.add(coord)
        }
      }
      for (const pack of packsById.values()) {
        if (orderedPacks.length >= MAX_USER_EMOJI_PACKS) break
        if (!seenIds.has(pack.id)) {
          orderedPacks.push(pack)
          seenIds.add(pack.id)
        }
      }

      const userEmojiLookup = buildUserNip30EmojiLookup(orderedPacks)
      if (!isSameAccount()) return
      set({ userEmojiPacks: orderedPacks, userEmojiLookup })
    } catch {
      // keep existing packs on transient relay failure
    } finally {
      if (isSameAccount()) {
        set({ userEmojiPacksLoading: false })
      }
    }
  },

  saveEmojiToUserList: async (shortcode, rawUrl) => {
    const auth = useAuthStore.getState()
    const signer = auth.signer
    const targetPubkey = auth.pubkey?.toLowerCase()
    if (!signer?.canSign || !targetPubkey) {
      set({ toastMessage: 'Sign in with a signing key to save custom emotes' })
      return false
    }

    const writeRelays = normalizeRelayUrls(
      [...get().userWriteRelays, ...useSettingsStore.getState().getWriteRelays(), FIREWISP_RELAY],
      10,
    )
    const readRelays = normalizeRelayUrls(
      [...get().userReadRelays, ...writeRelays, ...useSettingsStore.getState().getReadRelays()],
      10,
    )

    try {
      const existingEvents = await nostrPool.queryFast(
        readRelays,
        [{ kinds: [KIND_USER_EMOJI_LIST], authors: [targetPubkey], limit: 4 }],
        { maxWaitMs: 2500, eoseGraceMs: 300, minEoseRelays: 1 },
      )
      const latestList = pickLatestReplaceable(existingEvents as Event[])
      let baseTags: string[][] = latestList ? latestList.tags.map((t) => [...t]) : []

      // If relays returned no existing kind:10030 event, seed from currently cached packs so we never wipe local state.
      if (!latestList) {
        const cachedPacks = get().userEmojiPacks
        const personal = cachedPacks.find((p) => p.id === `list:${targetPubkey}`)
        if (personal) {
          for (const em of personal.emojis) {
            baseTags.push(['emoji', em.shortcode, em.url])
          }
        }
        for (const p of cachedPacks) {
          if (p.id.startsWith('30030:')) {
            baseTags.push(['a', p.id])
          }
        }
      }

      const updated = buildUpdatedUserEmojiListTags(baseTags, {
        action: 'add',
        shortcode,
        url: rawUrl,
      })
      if (updated.error) {
        set({ toastMessage: updated.error })
        return false
      }
      if (!updated.changed) {
        set({ toastMessage: `:${shortcode.replace(/^:+|:+$/g, '')}: is already in My Emotes` })
        return true
      }

      const created_at = computeNextReplaceableCreatedAt(latestList)
      const signed = await signer.signEvent({
        kind: KIND_USER_EMOJI_LIST,
        created_at,
        tags: updated.tags,
        content: latestList?.content ?? '',
      })
      const results = await nostrPool.publish(writeRelays, signed)
      const okCount = results.filter((r) => r.ok).length
      if (okCount === 0) {
        set({ toastMessage: 'Failed to publish updated My Emotes list to relays' })
        return false
      }

      const parsed = parseUserEmojiListEvent(signed)
      const listPackId = `list:${targetPubkey}`
      const otherPacks = get().userEmojiPacks.filter((p) => p.id !== listPackId)
      const nextPacks: UserNip30Pack[] =
        parsed.inlineEmojis.length > 0
          ? [
              {
                id: listPackId,
                title: 'Personal Emojis',
                authorPubkey: targetPubkey,
                emojis: parsed.inlineEmojis,
              },
              ...otherPacks,
            ]
          : otherPacks
      set({
        userEmojiPacks: nextPacks,
        userEmojiLookup: buildUserNip30EmojiLookup(nextPacks),
        toastMessage: `Added :${shortcode.replace(/^:+|:+$/g, '')}: to My Emotes`,
      })
      return true
    } catch (err) {
      set({
        toastMessage: err instanceof Error ? err.message : 'Failed to save emote to My Emotes',
      })
      return false
    }
  },

  removeEmojiFromUserList: async (shortcode) => {
    const auth = useAuthStore.getState()
    const signer = auth.signer
    const targetPubkey = auth.pubkey?.toLowerCase()
    if (!signer?.canSign || !targetPubkey) {
      set({ toastMessage: 'Sign in with a signing key to update My Emotes' })
      return false
    }

    const writeRelays = normalizeRelayUrls(
      [...get().userWriteRelays, ...useSettingsStore.getState().getWriteRelays(), FIREWISP_RELAY],
      10,
    )
    const readRelays = normalizeRelayUrls(
      [...get().userReadRelays, ...writeRelays, ...useSettingsStore.getState().getReadRelays()],
      10,
    )

    try {
      const existingEvents = await nostrPool.queryFast(
        readRelays,
        [{ kinds: [KIND_USER_EMOJI_LIST], authors: [targetPubkey], limit: 4 }],
        { maxWaitMs: 2500, eoseGraceMs: 300, minEoseRelays: 1 },
      )
      const latestList = pickLatestReplaceable(existingEvents as Event[])
      let baseTags: string[][] = latestList ? latestList.tags.map((t) => [...t]) : []
      if (!latestList) {
        const cachedPacks = get().userEmojiPacks
        const personal = cachedPacks.find((p) => p.id === `list:${targetPubkey}`)
        if (personal) {
          for (const em of personal.emojis) {
            baseTags.push(['emoji', em.shortcode, em.url])
          }
        }
        for (const p of cachedPacks) {
          if (p.id.startsWith('30030:')) {
            baseTags.push(['a', p.id])
          }
        }
      }

      const updated = buildUpdatedUserEmojiListTags(baseTags, {
        action: 'remove',
        shortcode,
      })
      if (!updated.changed) {
        return false
      }

      const created_at = computeNextReplaceableCreatedAt(latestList)
      const signed = await signer.signEvent({
        kind: KIND_USER_EMOJI_LIST,
        created_at,
        tags: updated.tags,
        content: latestList?.content ?? '',
      })
      const results = await nostrPool.publish(writeRelays, signed)
      const okCount = results.filter((r) => r.ok).length
      if (okCount === 0) {
        set({ toastMessage: 'Failed to publish updated My Emotes list to relays' })
        return false
      }

      const parsed = parseUserEmojiListEvent(signed)
      const listPackId = `list:${targetPubkey}`
      const otherPacks = get().userEmojiPacks.filter((p) => p.id !== listPackId)
      const nextPacks: UserNip30Pack[] =
        parsed.inlineEmojis.length > 0
          ? [
              {
                id: listPackId,
                title: 'Personal Emojis',
                authorPubkey: targetPubkey,
                emojis: parsed.inlineEmojis,
              },
              ...otherPacks,
            ]
          : otherPacks
      set({
        userEmojiPacks: nextPacks,
        userEmojiLookup: buildUserNip30EmojiLookup(nextPacks),
        toastMessage: `Removed :${shortcode.replace(/^:+|:+$/g, '')}: from My Emotes`,
      })
      return true
    } catch (err) {
      set({
        toastMessage: err instanceof Error ? err.message : 'Failed to remove emote from My Emotes',
      })
      return false
    }
  },

  toggleFollow: async (targetPubkey) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      useAuthStore.getState().openAuthModal()
      return
    }
    const clean = targetPubkey.toLowerCase()
    const wasFollowingAtTap = get().follows.some((p) => p.toLowerCase() === clean)
    const wantFollow = !wasFollowingAtTap
    try {
      // SAFETY: Always fetch latest kind-3 across read+write relays before modifying
      // so follows made on mobile or another tab are never clobbered.
      let baseEvent = get().rawFollowsEvent
      const syncRelays = [
        ...new Set([
          ...useSettingsStore.getState().getReadRelays(),
          ...useSettingsStore.getState().getWriteRelays(),
          ...get().userReadRelays,
          ...get().userWriteRelays,
        ]),
      ].slice(0, 10)
      if (syncRelays.length > 0) {
        const latest = await nostrPool.query(
          syncRelays,
          { kinds: [3], authors: [signer.pubkey], limit: 3 },
          baseEvent ? 2500 : 4000,
        )
        const remoteBest = [...latest]
          .filter((ev) => ev.kind === 3 && ev.pubkey.toLowerCase() === signer.pubkey.toLowerCase())
          .sort((a, b) => {
            if (b.created_at !== a.created_at) return b.created_at - a.created_at
            return (
              b.tags.filter((t) => t[0] === 'p' && t[1]).length -
              a.tags.filter((t) => t[0] === 'p' && t[1]).length
            )
          })[0]
        if (
          remoteBest &&
          (!baseEvent ||
            remoteBest.created_at > baseEvent.created_at ||
            (remoteBest.created_at === baseEvent.created_at &&
              remoteBest.tags.length > baseEvent.tags.length))
        ) {
          baseEvent = remoteBest
          const syncedFollows = [
            ...new Set(
              baseEvent.tags
                .filter((t) => t[0] === 'p' && t[1] && /^[0-9a-f]{64}$/i.test(t[1]))
                .map((t) => t[1].toLowerCase()),
            ),
          ]
          set({ rawFollowsEvent: baseEvent, follows: syncedFollows, followsLoaded: true })
        }
      }

      const existingTags = baseEvent ? baseEvent.tags.map((t) => [...t]) : get().follows.map((p) => ['p', p])
      const alreadyFollowing = existingTags.some(
        (t) => t[0] === 'p' && t[1]?.toLowerCase() === clean,
      )
      if (alreadyFollowing === wantFollow) {
        set({ toastMessage: wantFollow ? 'Already followed' : 'Already unfollowed' })
        return
      }
      const nextTags = !wantFollow
        ? existingTags.filter((t) => !(t[0] === 'p' && t[1]?.toLowerCase() === clean))
        : [...existingTags, ['p', clean]]
      const nextFollows = [
        ...new Set(
          nextTags
            .filter((t) => t[0] === 'p' && t[1] && /^[0-9a-f]{64}$/i.test(t[1]))
            .map((t) => t[1].toLowerCase()),
        ),
      ]

      const followWarning = checkReplaceableOverwrite(signer.pubkey, 3, nextFollows.length, {
        baselineCount: get().follows.length,
      })
      if (!confirmReplaceableOverwrite(followWarning)) {
        return
      }

      const ev = await signer.signEvent({
        kind: 3,
        created_at: computeNextReplaceableCreatedAt(baseEvent),
        tags: nextTags,
        content: baseEvent?.content || '',
      })
      recordReplaceableBaseline(signer.pubkey, 3, nextFollows.length)
      recordLocalListPublish(signer.pubkey.toLowerCase(), 3, ev.created_at, nextFollows)
      set({ follows: nextFollows, rawFollowsEvent: ev, followsLoaded: true })
      const writeRelays = [
        ...new Set([...useSettingsStore.getState().getWriteRelays(), ...get().userWriteRelays]),
      ]
      await nostrPool.publish(writeRelays, ev)
      set({ toastMessage: wantFollow ? 'Followed' : 'Unfollowed' })
    } catch (err) {
      set({
        toastMessage: err instanceof Error ? err.message : 'Failed to update follow list',
      })
    }
  },

  followMany: async (targetPubkeys) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      useAuthStore.getState().openAuthModal()
      return 0
    }
    const ownPk = signer.pubkey.toLowerCase()
    const wanted = [
      ...new Set(
        targetPubkeys
          .map((pk) => pk.trim().toLowerCase())
          .filter((pk) => isValidHex64(pk) && pk !== ownPk),
      ),
    ]
    if (wanted.length === 0) return 0

    try {
      let baseEvent = get().rawFollowsEvent
      const syncRelays = [
        ...new Set([
          ...useSettingsStore.getState().getReadRelays(),
          ...useSettingsStore.getState().getWriteRelays(),
          ...get().userReadRelays,
          ...get().userWriteRelays,
        ]),
      ].slice(0, 10)
      if (syncRelays.length > 0) {
        const latest = await nostrPool.query(
          syncRelays,
          { kinds: [3], authors: [signer.pubkey], limit: 3 },
          baseEvent ? 2500 : 4000,
        )
        const remoteBest = [...latest]
          .filter((ev) => ev.kind === 3 && ev.pubkey.toLowerCase() === signer.pubkey.toLowerCase())
          .sort((a, b) => {
            if (b.created_at !== a.created_at) return b.created_at - a.created_at
            return (
              b.tags.filter((t) => t[0] === 'p' && t[1]).length -
              a.tags.filter((t) => t[0] === 'p' && t[1]).length
            )
          })[0]
        if (
          remoteBest &&
          (!baseEvent ||
            remoteBest.created_at > baseEvent.created_at ||
            (remoteBest.created_at === baseEvent.created_at &&
              remoteBest.tags.length > baseEvent.tags.length))
        ) {
          baseEvent = remoteBest
          const syncedFollows = [
            ...new Set(
              baseEvent.tags
                .filter((t) => t[0] === 'p' && t[1] && isValidHex64(t[1]))
                .map((t) => t[1].toLowerCase()),
            ),
          ]
          set({ rawFollowsEvent: baseEvent, follows: syncedFollows, followsLoaded: true })
        }
      }

      const existingTags = baseEvent
        ? baseEvent.tags.map((t) => [...t])
        : get().follows.map((p) => ['p', p])
      const existingSet = new Set(
        existingTags
          .filter((t) => t[0] === 'p' && t[1] && isValidHex64(t[1]))
          .map((t) => t[1].toLowerCase()),
      )
      const toAdd = wanted.filter((pk) => !existingSet.has(pk))
      if (toAdd.length === 0) {
        set({ toastMessage: 'Already following everyone in this list' })
        return 0
      }

      const nextTags = [...existingTags, ...toAdd.map((pk) => ['p', pk])]
      const nextFollows = [
        ...new Set(
          nextTags
            .filter((t) => t[0] === 'p' && t[1] && isValidHex64(t[1]))
            .map((t) => t[1].toLowerCase()),
        ),
      ]

      const followWarning = checkReplaceableOverwrite(signer.pubkey, 3, nextFollows.length, {
        baselineCount: get().follows.length,
      })
      if (!confirmReplaceableOverwrite(followWarning)) {
        return 0
      }

      const ev = await signer.signEvent({
        kind: 3,
        created_at: computeNextReplaceableCreatedAt(baseEvent),
        tags: nextTags,
        content: baseEvent?.content || '',
      })
      recordReplaceableBaseline(signer.pubkey, 3, nextFollows.length)
      recordLocalListPublish(signer.pubkey.toLowerCase(), 3, ev.created_at, nextFollows)
      set({ follows: nextFollows, rawFollowsEvent: ev, followsLoaded: true })
      const writeRelays = [
        ...new Set([...useSettingsStore.getState().getWriteRelays(), ...get().userWriteRelays]),
      ]
      await nostrPool.publish(writeRelays, ev)
      set({
        toastMessage: `Followed ${toAdd.length} ${toAdd.length === 1 ? 'account' : 'accounts'}`,
      })
      return toAdd.length
    } catch (err) {
      set({
        toastMessage: err instanceof Error ? err.message : 'Failed to update follow list',
      })
      return 0
    }
  },

  toggleBookmark: async (eventId) => {
    const current = get().bookmarks
    const wasBookmarked = current.includes(eventId)
    const next = wasBookmarked
      ? current.filter((id) => id !== eventId)
      : [eventId, ...current]
    const activePk = useAuthStore.getState().pubkey
    set({ bookmarks: next })
    saveBookmarks(next, activePk)
    const signer = useAuthStore.getState().signer
    if (signer?.canSign) {
      try {
        let baseEvent = get().rawBookmarksEvent
        if (!baseEvent) {
          const readRelays = [
            ...new Set([...useSettingsStore.getState().getReadRelays(), ...get().userReadRelays]),
          ].slice(0, 10)
          const latest = await nostrPool.query(
            readRelays,
            { kinds: [10003], authors: [signer.pubkey], limit: 2 },
            3500,
          )
          if (latest.length > 0) {
            baseEvent = [...latest].sort((a, b) => b.created_at - a.created_at)[0]
          }
        }
        // Preserve non-`e` tags and any private encrypted content in kind-10003
        const preservedOtherTags = (baseEvent?.tags || []).filter((t) => t[0] !== 'e')
        const existingEIds = (baseEvent?.tags || [])
          .filter((t) => t[0] === 'e' && t[1])
          .map((t) => t[1])
        const mergedEIds = wasBookmarked
          ? [...new Set([...next, ...existingEIds])].filter((id) => id !== eventId)
          : [...new Set([eventId, ...next, ...existingEIds])]
        const nextTags = [...preservedOtherTags, ...mergedEIds.map((id) => ['e', id])]

        const ev = await signer.signEvent({
          kind: 10003,
          created_at: computeNextReplaceableCreatedAt(baseEvent),
          tags: nextTags,
          content: baseEvent?.content || '',
        })
        set({ bookmarks: mergedEIds, rawBookmarksEvent: ev })
        saveBookmarks(mergedEIds, activePk)
        const writeRelays = [
          ...new Set([...useSettingsStore.getState().getWriteRelays(), ...get().userWriteRelays]),
        ]
        await nostrPool.publish(writeRelays, ev)
      } catch {
        // Local bookmark still saved
      }
    }
  },

  blockPubkey: async (targetPubkey, displayName) => {
    const clean = normalizeMuteValue('p', targetPubkey)
    if (!clean) return { synced: false, okCount: 0, totalRelays: 0 }
    const label = displayName?.trim() || `${clean.slice(0, 8)}…`
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      useSettingsStore.getState().mutePubkey(clean)
      set({ toastMessage: `Blocked ${label} (local only — sign in to sync globally)` })
      return { synced: false, okCount: 0, totalRelays: 0 }
    }
    // Optimistically hide immediately in RAM (never leaked to plaintext localStorage while syncing)
    useSettingsStore.getState().addPrivateMute('p', clean)
    const res = await enqueueMuteMutation(() =>
      mutateNostrMuteList([{ op: 'add', type: 'p', value: clean }], get, set),
    )
    if (res.status === 'published') {
      set({
        toastMessage: `Blocked ${label} · Synced to Nostr (${res.okCount}/${res.totalRelays} relays)`,
      })
      return { synced: true, okCount: res.okCount, totalRelays: res.totalRelays }
    }
    if (res.status === 'unchanged') {
      set({ toastMessage: `${label} is already in your Nostr mute list` })
      return { synced: true, okCount: 0, totalRelays: 0 }
    }
    // Safety fallback: keep blocked locally so the user stays hidden on this device
    useSettingsStore.getState().mutePubkey(clean)
    if (res.status === 'locked') {
      set({
        toastMessage: `Blocked ${label} locally — approve Nostr decryption/signing in Settings to sync globally`,
      })
    } else if (res.status === 'no-encrypt') {
      set({
        toastMessage: `Blocked ${label} locally — ${res.error || 'signer cannot encrypt mute list'}`,
      })
    } else {
      set({ toastMessage: `Blocked ${label} locally — relays did not confirm Nostr sync` })
    }
    return { synced: false, okCount: 0, totalRelays: res.totalRelays }
  },

  unblockPubkey: async (targetPubkey, displayName) => {
    const clean = normalizeMuteValue('p', targetPubkey)
    if (!clean) return { synced: false, okCount: 0, totalRelays: 0 }
    const label = displayName?.trim() || `${clean.slice(0, 8)}…`
    useSettingsStore.getState().unmutePubkey(clean)
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      set({ toastMessage: `Unblocked ${label}` })
      return { synced: false, okCount: 0, totalRelays: 0 }
    }
    const res = await enqueueMuteMutation(() =>
      mutateNostrMuteList([{ op: 'remove', type: 'p', value: clean }], get, set),
    )
    if (res.status === 'published') {
      set({
        toastMessage: `Unblocked ${label} · Synced to Nostr (${res.okCount}/${res.totalRelays} relays)`,
      })
      return { synced: true, okCount: res.okCount, totalRelays: res.totalRelays }
    }
    if (res.status === 'unchanged') {
      set({ toastMessage: `Unblocked ${label}` })
      return { synced: true, okCount: 0, totalRelays: 0 }
    }
    if (res.status === 'locked') {
      set({
        toastMessage: `Unblocked ${label} for this session — approve decryption/signing to update Nostr mute list`,
      })
    } else {
      set({ toastMessage: `Unblocked ${label} locally — relays did not confirm Nostr sync` })
    }
    return { synced: false, okCount: 0, totalRelays: res.totalRelays }
  },

  muteHashtagGlobal: async (tag) => {
    const clean = normalizeMuteValue('t', tag)
    if (!clean) return { synced: false, okCount: 0, totalRelays: 0 }
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      useSettingsStore.getState().muteHashtag(clean)
      set({ toastMessage: `Muted #${clean} (local only)` })
      return { synced: false, okCount: 0, totalRelays: 0 }
    }
    useSettingsStore.getState().addPrivateMute('t', clean)
    const res = await enqueueMuteMutation(() =>
      mutateNostrMuteList([{ op: 'add', type: 't', value: clean }], get, set),
    )
    if (res.status === 'published') {
      set({
        toastMessage: `Muted #${clean} · Synced to Nostr (${res.okCount}/${res.totalRelays} relays)`,
      })
      return { synced: true, okCount: res.okCount, totalRelays: res.totalRelays }
    }
    if (res.status === 'unchanged') {
      set({ toastMessage: `#${clean} is already in your Nostr mute list` })
      return { synced: true, okCount: 0, totalRelays: 0 }
    }
    useSettingsStore.getState().muteHashtag(clean)
    set({ toastMessage: `Muted #${clean} locally — could not sync to Nostr` })
    return { synced: false, okCount: 0, totalRelays: res.totalRelays }
  },

  unmuteHashtagGlobal: async (tag) => {
    const clean = normalizeMuteValue('t', tag)
    if (!clean) return { synced: false, okCount: 0, totalRelays: 0 }
    useSettingsStore.getState().unmuteHashtag(clean)
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      set({ toastMessage: `Unmuted #${clean}` })
      return { synced: false, okCount: 0, totalRelays: 0 }
    }
    const res = await enqueueMuteMutation(() =>
      mutateNostrMuteList([{ op: 'remove', type: 't', value: clean }], get, set),
    )
    if (res.status === 'published') {
      set({
        toastMessage: `Unmuted #${clean} · Synced to Nostr (${res.okCount}/${res.totalRelays} relays)`,
      })
      return { synced: true, okCount: res.okCount, totalRelays: res.totalRelays }
    }
    if (res.status === 'unchanged') {
      set({ toastMessage: `Unmuted #${clean}` })
      return { synced: true, okCount: 0, totalRelays: 0 }
    }
    set({ toastMessage: `Unmuted #${clean} locally — could not sync to Nostr` })
    return { synced: false, okCount: 0, totalRelays: res.totalRelays }
  },

  muteWordGlobal: async (word) => {
    const clean = normalizeMuteValue('word', word)
    if (!clean) {
      set({ toastMessage: 'Muted words must be at least 2 characters' })
      return { synced: false, okCount: 0, totalRelays: 0 }
    }
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      useSettingsStore.getState().addMutedWord(clean)
      set({ toastMessage: `Muted word "${clean}" (local only)` })
      return { synced: false, okCount: 0, totalRelays: 0 }
    }
    useSettingsStore.getState().addPrivateMute('word', clean)
    const res = await enqueueMuteMutation(() =>
      mutateNostrMuteList([{ op: 'add', type: 'word', value: clean }], get, set),
    )
    if (res.status === 'published') {
      set({
        toastMessage: `Muted word "${clean}" · Synced to Nostr (${res.okCount}/${res.totalRelays} relays)`,
      })
      return { synced: true, okCount: res.okCount, totalRelays: res.totalRelays }
    }
    if (res.status === 'unchanged') {
      set({ toastMessage: `"${clean}" is already in your Nostr mute list` })
      return { synced: true, okCount: 0, totalRelays: 0 }
    }
    useSettingsStore.getState().addMutedWord(clean)
    set({ toastMessage: `Muted word "${clean}" locally — could not sync to Nostr` })
    return { synced: false, okCount: 0, totalRelays: res.totalRelays }
  },

  unmuteWordGlobal: async (word) => {
    const clean = normalizeMuteValue('word', word)
    if (!clean) return { synced: false, okCount: 0, totalRelays: 0 }
    useSettingsStore.getState().removeMutedWord(clean)
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      set({ toastMessage: `Removed muted word "${clean}"` })
      return { synced: false, okCount: 0, totalRelays: 0 }
    }
    const res = await enqueueMuteMutation(() =>
      mutateNostrMuteList([{ op: 'remove', type: 'word', value: clean }], get, set),
    )
    if (res.status === 'published') {
      set({
        toastMessage: `Removed muted word "${clean}" · Synced to Nostr (${res.okCount}/${res.totalRelays} relays)`,
      })
      return { synced: true, okCount: res.okCount, totalRelays: res.totalRelays }
    }
    if (res.status === 'unchanged') {
      set({ toastMessage: `Removed muted word "${clean}"` })
      return { synced: true, okCount: 0, totalRelays: 0 }
    }
    set({ toastMessage: `Removed muted word "${clean}" locally — could not sync to Nostr` })
    return { synced: false, okCount: 0, totalRelays: res.totalRelays }
  },

  pushLocalMutesToNostr: async () => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      useAuthStore.getState().openAuthModal()
      throw new Error('Sign in with a signing method (NIP-07, Bunker, or key) to sync mutes to Nostr')
    }
    const st = useSettingsStore.getState()
    const pubRemote = extractMuteItemsFromTags(get().rawMuteListEvent?.tags || [])
    const pubPkSet = new Set(pubRemote.pubkeys)
    const pubTagSet = new Set(pubRemote.hashtags)
    const pubWordSet = new Set(pubRemote.words)

    const localPubkeys = st.mutedPubkeys.filter((p) => !pubPkSet.has(p))
    const localTags = st.mutedHashtags.filter((t) => !pubTagSet.has(t))
    const localWords = st.mutedWords.filter((w) => !pubWordSet.has(w))
    const mutations: MuteListMutation[] = [
      ...localPubkeys.map((value) => ({ op: 'add' as const, type: 'p' as const, value })),
      ...localTags.map((value) => ({ op: 'add' as const, type: 't' as const, value })),
      ...localWords.map((value) => ({ op: 'add' as const, type: 'word' as const, value })),
    ]
    if (mutations.length === 0) {
      return { pushedCount: 0, okCount: 0, totalRelays: 0 }
    }
    const res = await enqueueMuteMutation(() => mutateNostrMuteList(mutations, get, set))
    if (res.status === 'published') {
      set({
        toastMessage: `Synced ${mutations.length} local ${mutations.length === 1 ? 'mute' : 'mutes'} to Nostr (${res.okCount}/${res.totalRelays} relays)`,
      })
      return { pushedCount: mutations.length, okCount: res.okCount, totalRelays: res.totalRelays }
    }
    if (res.status === 'unchanged') {
      return { pushedCount: 0, okCount: 0, totalRelays: 0 }
    }
    if (res.status === 'locked') {
      throw new Error('Approve decryption & signing in your Nostr signer first so your existing encrypted mute list is preserved')
    }
    if (res.status === 'no-encrypt') {
      throw new Error(res.error || 'Your signer does not support NIP-44 or NIP-04 encryption')
    }
    throw new Error('Relays did not confirm your updated kind-10000 mute list — try again')
  },

  publishRelayList: async (relays, opts) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      useAuthStore.getState().openAuthModal()
      throw new Error('Sign in with a signing method (NIP-07, Bunker, or key) to publish your relay list')
    }
    const { tags, readRelays, writeRelays } = buildNip65RelayListTags(relays)
    if (tags.length === 0) {
      throw new Error('Add at least one public wss:// relay with Read or Write enabled')
    }
    const prevReads = get().userReadRelays
    const prevWrites = get().userWriteRelays
    if (
      !opts?.force &&
      (prevReads.length > 0 || prevWrites.length > 0) &&
      areStringSetsEqual(readRelays, prevReads) &&
      areStringSetsEqual(writeRelays, prevWrites)
    ) {
      set({ toastMessage: 'Relay list already up to date' })
      return { okCount: 0, totalRelays: 0, publishedCount: tags.length, skipped: true }
    }
    const signed = await signer.signEvent({
      kind: KIND_RELAY_LIST,
      created_at: computeNextReplaceableCreatedAt(null),
      tags,
      content: '',
    })
    const prevWriteSet = new Set(prevWrites)
    const newlyAddedWrites = writeRelays.filter((r) => !prevWriteSet.has(r))
    const targets = [
      ...new Set([
        ...newlyAddedWrites,
        ...writeRelays,
        ...prevWrites,
        ...useSettingsStore.getState().getWriteRelays(),
        ...DEFAULT_RELAYS.map((r) => r.url),
      ]),
    ].slice(0, 14)
    const results = await nostrPool.publish(targets, signed)
    const okCount = results.filter((r) => r.ok).length
    if (okCount === 0) {
      throw new Error('Could not publish relay list to any relay — check your connection and try again')
    }
    set({
      userReadRelays: readRelays,
      userWriteRelays: writeRelays,
      toastMessage: `Published ${tags.length} relays (NIP-65) to ${okCount}/${targets.length} relays`,
    })
    return { okCount, totalRelays: targets.length, publishedCount: tags.length, skipped: false }
  },

  publishBlossomList: async (servers) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      useAuthStore.getState().openAuthModal()
      throw new Error('Sign in with a signing method (NIP-07, Bunker, or key) to publish your Blossom list')
    }
    const { tags, servers: cleanServers } = buildBud03BlossomListTags(servers)
    if (tags.length === 0) {
      throw new Error('Add at least one public https:// Blossom server first')
    }
    const signed = await signer.signEvent({
      kind: KIND_BLOSSOM_SERVER_LIST,
      created_at: computeNextReplaceableCreatedAt(null),
      tags,
      content: '',
    })
    const targets = [
      ...new Set([
        ...get().userWriteRelays,
        ...useSettingsStore.getState().getWriteRelays(),
        ...DEFAULT_RELAYS.map((r) => r.url),
      ]),
    ].slice(0, 12)
    const results = await nostrPool.publish(targets, signed)
    const okCount = results.filter((r) => r.ok).length
    if (okCount === 0) {
      throw new Error('Could not publish Blossom list to any relay — check your connection and try again')
    }
    set({
      toastMessage: `Published ${cleanServers.length} Blossom ${cleanServers.length === 1 ? 'server' : 'servers'} (BUD-03) to ${okCount}/${targets.length} relays`,
    })
    return { okCount, totalRelays: targets.length, publishedCount: cleanServers.length }
  },

  sendDm: async (recipientPubkeyOrRoom, plaintext, opts) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canEncrypt) {
      throw new Error('Your sign-in method does not support NIP-44 encrypted DMs')
    }
    const cleanRecipients = resolveDmTargetPubkeys(recipientPubkeyOrRoom)
    const cleanText = plaintext.trim()
    if (!cleanText) {
      throw new Error('Message cannot be empty')
    }
    if (containsNsecSecret(cleanText)) {
      throw new Error(NSEC_BLOCK_MESSAGE)
    }
    const myPubkey = signer.pubkey.toLowerCase()
    const emojiTags: string[][] = []
    appendNip30EmojiTags(cleanText, emojiTags, get().userEmojiLookup)

    let recipientWraps: Array<{ pubkey: string; wrap: Event }>
    let selfWrap: Event
    let dm: DecryptedDm
    if (cleanRecipients.length >= 2) {
      const wrapped = await createGiftWrappedGroupDm(signer, cleanRecipients, cleanText, {
        replyToId: opts?.replyToId,
        subject: opts?.subject,
        extraTags: emojiTags,
      })
      recipientWraps = wrapped.recipientWraps
      selfWrap = wrapped.selfWrap
      dm = wrapped.dm
    } else {
      const wrapped = await createGiftWrappedDm(signer, cleanRecipients[0], cleanText, {
        replyToId: opts?.replyToId,
        subject: opts?.subject,
        extraTags: emojiTags,
      })
      recipientWraps = [{ pubkey: cleanRecipients[0], wrap: wrapped.recipientWrap }]
      selfWrap = wrapped.selfWrap
      dm = wrapped.dm
    }

    const { relaysByRecipient, fallbackRelaysByRecipient, selfTargets, ownDmRelays, writeRelays } =
      await resolveDmPublishTargetsForRecipients({
        cleanRecipients,
        myPubkey,
        userWriteRelays: get().userWriteRelays,
        userReadRelays: get().userReadRelays,
        userDmRelays: get().userDmRelays,
        relayLists: get().relayLists,
        setUserDmRelays: (relays) => {
          if (useAuthStore.getState().pubkey?.toLowerCase() === myPubkey) {
            set({ userDmRelays: relays })
          }
        },
      })
    await publishWrappedDmEvents({
      recipientWraps,
      selfWrap,
      relaysByRecipient,
      fallbackRelaysByRecipient,
      writeRelays,
      selfTargets,
      ownDmRelays,
      signer,
      errorMessage: 'Could not deliver encrypted message to any relay',
    })
    if (useAuthStore.getState().pubkey?.toLowerCase() !== myPubkey) {
      return dm
    }
    recordSeenDmWrap(selfWrap.id)
    set((s) => {
      const next = insertDmSorted(s.dms, dm)
      return next === s.dms ? s : { dms: next }
    })
    return dm
  },

  sendDmFile: async (recipientPubkeyOrRoom, fileMeta, opts) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canEncrypt || !signer.canSign) {
      throw new Error('Your sign-in method does not support NIP-44 encrypted files')
    }
    const cleanRecipients = resolveDmTargetPubkeys(recipientPubkeyOrRoom)
    const myPubkey = signer.pubkey.toLowerCase()
    const { recipientWraps, selfWrap, dm } = await createGiftWrappedDmFile(
      signer,
      cleanRecipients,
      fileMeta,
      {
        replyToId: opts?.replyToId,
        subject: opts?.subject,
      },
    )
    const { relaysByRecipient, fallbackRelaysByRecipient, selfTargets, ownDmRelays, writeRelays } =
      await resolveDmPublishTargetsForRecipients({
        cleanRecipients,
        myPubkey,
        userWriteRelays: get().userWriteRelays,
        userReadRelays: get().userReadRelays,
        userDmRelays: get().userDmRelays,
        relayLists: get().relayLists,
        setUserDmRelays: (relays) => {
          if (useAuthStore.getState().pubkey?.toLowerCase() === myPubkey) {
            set({ userDmRelays: relays })
          }
        },
      })
    await publishWrappedDmEvents({
      recipientWraps,
      selfWrap,
      relaysByRecipient,
      fallbackRelaysByRecipient,
      writeRelays,
      selfTargets,
      ownDmRelays,
      signer,
      errorMessage: 'Could not deliver encrypted file message to any relay',
    })
    if (useAuthStore.getState().pubkey?.toLowerCase() !== myPubkey) {
      return dm
    }
    recordSeenDmWrap(selfWrap.id)
    set((s) => {
      const next = insertDmSorted(s.dms, dm)
      return next === s.dms ? s : { dms: next }
    })
    return dm
  },

  sendDmReaction: async (recipientPubkeyOrRoom, targetMessageId, emoji, emojiUrl) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canEncrypt || !signer.canSign) {
      throw new Error('Your sign-in method does not support NIP-44 encrypted DM reactions')
    }
    const cleanRecipients = resolveDmTargetPubkeys(recipientPubkeyOrRoom)
    const myPubkey = signer.pubkey.toLowerCase()

    let recipientWraps: Array<{ pubkey: string; wrap: Event }>
    let selfWrap: Event
    let reaction: DecryptedDmReaction
    if (cleanRecipients.length >= 2) {
      const wrapped = await createGiftWrappedGroupDmReaction(
        signer,
        cleanRecipients,
        targetMessageId,
        emoji,
        { emojiUrl },
      )
      recipientWraps = wrapped.recipientWraps
      selfWrap = wrapped.selfWrap
      reaction = wrapped.reaction
    } else {
      const wrapped = await createGiftWrappedDmReaction(
        signer,
        cleanRecipients[0],
        targetMessageId,
        emoji,
        { emojiUrl },
      )
      recipientWraps = [{ pubkey: cleanRecipients[0], wrap: wrapped.recipientWrap }]
      selfWrap = wrapped.selfWrap
      reaction = wrapped.reaction
    }

    const { relaysByRecipient, fallbackRelaysByRecipient, selfTargets, ownDmRelays, writeRelays } =
      await resolveDmPublishTargetsForRecipients({
        cleanRecipients,
        myPubkey,
        userWriteRelays: get().userWriteRelays,
        userReadRelays: get().userReadRelays,
        userDmRelays: get().userDmRelays,
        relayLists: get().relayLists,
        setUserDmRelays: (relays) => {
          if (useAuthStore.getState().pubkey?.toLowerCase() === myPubkey) {
            set({ userDmRelays: relays })
          }
        },
      })
    await publishWrappedDmEvents({
      recipientWraps,
      selfWrap,
      relaysByRecipient,
      fallbackRelaysByRecipient,
      writeRelays,
      selfTargets,
      ownDmRelays,
      signer,
      fast: true,
      errorMessage: 'Could not deliver encrypted reaction to any relay',
    })
    if (useAuthStore.getState().pubkey?.toLowerCase() !== myPubkey) {
      return reaction
    }
    recordSeenDmWrap(selfWrap.id)
    set((s) => {
      const nextReactions = appendDmReactionBounded(s.dmReactions, reaction)
      return nextReactions ? { dmReactions: nextReactions } : s
    })
    return reaction
  },

  fetchUserDmRelays: async () => {
    const pubkey = useAuthStore.getState().pubkey?.toLowerCase()
    if (!pubkey) return []
    const strictOnly = useSettingsStore.getState().strictRelayOnly
    const readRelays = [
      ...new Set([
        ...useSettingsStore.getState().getReadRelays(),
        ...get().userReadRelays,
        ...(strictOnly ? [] : get().userDmRelays),
      ]),
    ].slice(0, 10)
    if (readRelays.length === 0) return []
    const evs = await nostrPool
      .query(readRelays, { kinds: [KIND_DM_RELAYS], authors: [pubkey], limit: 2 }, 2500)
      .catch(() => [] as Event[])
    const ownDmRelays = extractDmRelayUrls(evs)
    if (ownDmRelays.length > 0 && useAuthStore.getState().pubkey?.toLowerCase() === pubkey) {
      set({ userDmRelays: ownDmRelays })
    }
    return ownDmRelays
  },

  publishDmRelayList: async (relayUrls) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      throw new Error('Sign in with a signing method (NIP-07, Bunker, or key) to publish DM relays')
    }
    const settings = useSettingsStore.getState()
    const defaults = [
      ...settings.getReadRelays(),
      ...get().userReadRelays,
      ...(settings.strictRelayOnly ? [] : [FIREWISP_RELAY]),
    ]
    const candidates = (relayUrls && relayUrls.length > 0 ? relayUrls : defaults)
      .map((u) => sanitizePublicRelayUrl(u))
      .filter((u): u is string => Boolean(u))
    const cleanRelays = [...new Set(candidates)].slice(0, 4)
    if (cleanRelays.length === 0) {
      throw new Error('No valid public wss:// DM relays provided')
    }

    const signed = await signer.signEvent({
      kind: KIND_DM_RELAYS,
      created_at: Math.floor(Date.now() / 1000),
      tags: cleanRelays.map((url) => ['relay', url]),
      content: '',
    })

    const writeRelays = [
      ...new Set([...settings.getWriteRelays(), ...get().userWriteRelays, ...cleanRelays]),
    ].slice(0, 10)
    const results = await nostrPool.publish(writeRelays, signed, { fast: true, timeoutMs: 4500 })
    const okCount = results.filter((r) => r.ok).length
    if (okCount === 0) {
      throw new Error('Relays did not accept your kind:10050 DM relay list')
    }
    set({ userDmRelays: cleanRelays })
    recordLocalListPublish(signer.pubkey.toLowerCase(), 10050, signed.created_at, cleanRelays)
    if (activeDmSub && activeDmSub.ownerPubkey === signer.pubkey.toLowerCase()) {
      activeDmSub.refreshDmRelays?.(cleanRelays)
    }
    return { okCount, totalRelays: writeRelays.length }
  },

  loadOlderDms: async () => {
    const signer = useAuthStore.getState().signer
    if (!signer || !signer.canEncrypt || get().loadingOlderDms) return 0
    const myPubkey = signer.pubkey.toLowerCase()
    const until =
      get().oldestDmWrapCursor ??
      (get().dms.length > 0 ? Math.min(...get().dms.map((d) => d.createdAt)) : Math.floor(Date.now() / 1000))
    if (!until || until <= 1) return 0

    const isMetadataOnlyDmHost = (url: string): boolean => {
      try {
        return new URL(url).hostname.toLowerCase() === 'purplepag.es'
      } catch {
        return false
      }
    }
    const ownDmRelays = get().userDmRelays
    const strictOnly = useSettingsStore.getState().strictRelayOnly
    const baseRelays = [...useSettingsStore.getState().getReadRelays(), ...get().userReadRelays]
      .map((u) => sanitizeRelayUrl(u))
      .filter((u): u is string => u !== null && !isMetadataOnlyDmHost(u))
    const baseSet = new Set(baseRelays)
    const eligibleOwn = ownDmRelays
      .map((u) => sanitizeRelayUrl(u))
      .filter((u): u is string => u !== null && !isMetadataOnlyDmHost(u))
      .filter((u) => !strictOnly || baseSet.has(u))
    const targets = [...new Set([...eligibleOwn, ...baseRelays])].slice(0, 14)
    if (targets.length === 0) return 0

    set({ loadingOlderDms: true })
    try {
      const onauth =
        eligibleOwn.length > 0
          ? createScopedRelayAuthHandler({
              allowedRelays: eligibleOwn,
              signer,
              getActivePubkey: () => useAuthStore.getState().pubkey,
            })
          : undefined
      const wrapsById = new Map<string, Event>()
      await new Promise<void>((resolve) => {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          sub.close()
          resolve()
        }
        const timer = setTimeout(finish, 7_000)
        const sub = nostrPool.subscribeVerified(
          targets,
          [{ kinds: [1059], '#p': [myPubkey], until: until - 1, limit: 250 }],
          {
            onevent: (ev) => {
              if (!wrapsById.has(ev.id)) wrapsById.set(ev.id, ev as Event)
            },
            oneose: finish,
            ...(onauth ? { onauth } : {}),
          },
        )
      })

      const wraps = [...wrapsById.values()].sort((a, b) => b.created_at - a.created_at)
      let added = 0
      let minWrapTs = until
      for (const wrap of wraps) {
        if (wrap.created_at < minWrapTs) minWrapTs = wrap.created_at
        if (seenDmWraps.has(wrap.id)) continue
        try {
          const payload = await unwrapGiftWrapPayload(wrap, signer)
          recordSeenDmWrap(wrap.id)
          if (!payload) continue
          if (payload.type === 'dm') {
            const dm = payload.dm
            set((s) => {
              const next = insertDmSorted(s.dms, dm)
              if (next === s.dms) return s
              added += 1
              void persistNip17Dms(myPubkey, [dm], wrap.created_at)
              return { dms: next }
            })
          } else if (payload.type === 'firemail') {
            const mail = payload.mail
            set((s) => {
              if (s.firemails.some((m) => m.id === mail.id)) return s
              added += 1
              void persistFiremailMessages(myPubkey, [mail])
              return { firemails: [mail, ...s.firemails].sort((a, b) => b.createdAt - a.createdAt) }
            })
          } else if (payload.type === 'marmotWelcome') {
            void import('./useMarmotStore')
              .then((m) => m.useMarmotStore.getState().receiveWelcomeRumor(payload.rumor))
              .catch(() => {})
          }
        } catch {
          // leave retryable
        }
      }
      set({ oldestDmWrapCursor: minWrapTs })
      return added
    } finally {
      set({ loadingOlderDms: false })
    }
  },

  sendFiremail: async (params) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canEncrypt || !signer.canSign) {
      throw new Error('Your sign-in method does not support NIP-44 encrypted Firemail')
    }
    const myPubkey = signer.pubkey.toLowerCase()
    const cleanRecipient = params.recipientPubkey.trim().toLowerCase()
    if (!isValidHex64(cleanRecipient)) {
      throw new Error('Invalid recipient pubkey for Firemail')
    }

    const blossomServers = useSettingsStore.getState().blossomServers
    const { recipientWrap, selfWrap, mail } = await createGiftWrappedFiremail({
      signer,
      recipientPubkey: cleanRecipient,
      subject: params.subject,
      bodyText: params.bodyText,
      fromAddress: params.fromAddress,
      toAddress: params.toAddress,
      inReplyTo: params.inReplyTo,
      attachments: params.attachments,
      uploadEncryptedBlob: async (bytes, sha256Hex) => {
        const server = blossomServers[0]
        if (!server) {
          throw new Error('Configure a Blossom server in Settings to send Firemail attachments.')
        }
        const blobFile = new File([new Uint8Array(bytes)], `${sha256Hex}.bin`, {
          type: 'application/octet-stream',
        })
        const res = await uploadToBlossom(
          blobFile,
          'application/octet-stream',
          signer,
          blossomServers,
        )
        return res.url
      },
    })

    const { relaysByRecipient, fallbackRelaysByRecipient, selfTargets, ownDmRelays, writeRelays } =
      await resolveDmPublishTargetsForRecipients({
        cleanRecipients: [cleanRecipient],
        myPubkey,
        userWriteRelays: get().userWriteRelays,
        userReadRelays: get().userReadRelays,
        userDmRelays: get().userDmRelays,
        relayLists: get().relayLists,
        setUserDmRelays: (relays) => {
          if (useAuthStore.getState().pubkey?.toLowerCase() === myPubkey) {
            set({ userDmRelays: relays })
          }
        },
      })
    await publishWrappedDmEvents({
      recipientWraps: [{ pubkey: cleanRecipient, wrap: recipientWrap }],
      selfWrap,
      relaysByRecipient,
      fallbackRelaysByRecipient,
      writeRelays,
      selfTargets,
      ownDmRelays,
      signer,
      errorMessage: 'Could not deliver encrypted Firemail to any relay',
    })

    recordSeenDmWrap(selfWrap.id)
    set((s) => {
      if (s.firemails.some((m) => m.id === mail.id)) return s
      void persistFiremailMessages(myPubkey, [mail])
      return {
        firemails: [mail, ...s.firemails].sort((a, b) => b.createdAt - a.createdAt),
        toastMessage: `Firemail sent: "${mail.subject}"`,
      }
    })
    return mail
  },

  updateFiremailDecrypted: (mailId, patch) => {
    const myPubkey = useAuthStore.getState().pubkey?.toLowerCase()
    set((s) => {
      const next = s.firemails.map((m) =>
        m.id === mailId
          ? {
              ...m,
              subject: patch.subject,
              bodyText: patch.bodyText,
              attachments: patch.attachments,
              requiresBlossomDecrypt: false,
            }
          : m,
      )
      const updated = next.find((m) => m.id === mailId)
      if (myPubkey && updated) {
        void persistFiremailMessages(myPubkey, [updated])
      }
      return { firemails: next }
    })
  },

  clearLocalMessagingState: async () => {
    const myPubkey = useAuthStore.getState().pubkey?.toLowerCase()
    if (myPubkey) {
      await wipeAccountMessagingDatabases(myPubkey)
    }
    seenDmWraps.clear()
    set({ dms: [], firemails: [], dmReactions: {}, oldestDmWrapCursor: null })
  },
}))
