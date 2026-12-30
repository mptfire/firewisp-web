import { create } from 'zustand'
import * as nip19 from 'nostr-tools/nip19'
import {
  DEFAULT_BLOSSOM_SERVERS,
  DEFAULT_NOTE_POW_BITS,
  DEFAULT_REACTION_POW_BITS,
  DEFAULT_RELAYS,
  type RelayEntry,
} from '../constants'
import { isValidHex64, sanitizeBlossomUrl, sanitizePublicRelayUrl, sanitizeRelayUrl } from '../sanitize'
import { parseSWCUri } from '../nostr/swc-core'
import { isAppStateDTag, isListFeedKey, type ListFeedKey } from '../nostr/followSets'
import {
  isInterestFeedKey,
  isRelaySetFeedKey,
  type InterestFeedKey,
  type RelaySetFeedKey,
} from '../nostr/nip51Sets'
import {
  MAX_SUBSCRIBED_WORD_LISTS,
  type SubscribedWordList,
} from '../nostr/hiddenWordsLists'
import {
  DEFAULT_REPLY_BOT_MAX_SECONDS,
  MAX_REPLY_BOT_SECONDS,
} from '../nostr/spamFilter'
import {
  isValidPreferredScrapMethod,
  type PreferredScrapMethod,
} from '../nostr/scrupleProvider'
import {
  isValidExternalZapWalletId,
  isValidPreferredZapMethod,
  type ExternalZapWalletId,
  type PreferredZapMethod,
} from '../nostr/externalWallets'
import {
  applyThemeToDocument,
  DEFAULT_THEME_PREF,
  normalizeThemePreference,
  readStoredThemePreference,
  writeStoredThemePreference,
  type AccentId,
  type AvatarStyle,
  type FeedDensity,
  type FontScale,
  type LayoutMode,
  type LightSurface,
  type ThemeId,
  type ThemeMode,
  type ThemePreference,
} from '../theme'

const STORAGE_KEY = 'firewisp_settings_v1'
const NWC_STORAGE_KEY = 'firewisp_nwc_v1'
const SWC_STORAGE_KEY = 'firewisp_swc_v1'
const ACCOUNT_RELAYS_KEY = 'firewisp_account_relays_v1'
const ACCOUNT_ARCHIVAL_RELAY_KEY = 'firewisp_account_archival_relays_v1'
const ACCOUNT_MUTES_KEY = 'firewisp_account_mutes_v1'

export type BuiltinSidebarFeedMode = 'trending' | 'zapped' | 'extended' | 'global' | 'firewisp'
export type SidebarFeedMode =
  | BuiltinSidebarFeedMode
  | ListFeedKey
  | InterestFeedKey
  | RelaySetFeedKey
const VALID_SIDEBAR_FEED_MODES: readonly BuiltinSidebarFeedMode[] = [
  'trending',
  'zapped',
  'extended',
  'global',
  'firewisp',
]

function isValidSidebarFeedMode(mode: unknown): mode is SidebarFeedMode {
  return (
    (typeof mode === 'string' &&
      (VALID_SIDEBAR_FEED_MODES as readonly string[]).includes(mode)) ||
    isListFeedKey(mode) ||
    isInterestFeedKey(mode) ||
    isRelaySetFeedKey(mode)
  )
}

export type Pane3WidgetId =
  | 'hot-posts'
  | 'trending-tags'
  | 'live-zaps'
  | 'live-now'
  | 'spaces'
  | 'listening'
export const PANE3_WIDGET_IDS: readonly Pane3WidgetId[] = [
  'hot-posts',
  'trending-tags',
  'live-zaps',
  'live-now',
  'spaces',
  'listening',
]

export function isPane3WidgetId(value: unknown): value is Pane3WidgetId {
  return typeof value === 'string' && (PANE3_WIDGET_IDS as readonly string[]).includes(value)
}

export function sanitizePane3Widgets(raw: unknown): Pane3WidgetId[] {
  if (!Array.isArray(raw)) return ['hot-posts', 'trending-tags', 'live-now']
  const out: Pane3WidgetId[] = []
  for (const item of raw) {
    if (isPane3WidgetId(item) && !out.includes(item)) out.push(item)
  }
  return out.slice(0, PANE3_WIDGET_IDS.length)
}

function isValidPinnedTabKey(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  const clean = raw.trim()
  if (!clean) return false
  if (isInterestFeedKey(clean) || isRelaySetFeedKey(clean)) return true
  return !clean.includes(':') && !isAppStateDTag(clean)
}

export type EmotePackDefault = 'standard' | 'firewisp' | 'custom'

const VALID_EMOTE_PACK_DEFAULTS: ReadonlySet<EmotePackDefault> = new Set([
  'standard',
  'firewisp',
  'custom',
])

function isValidEmotePackDefault(raw: unknown): raw is EmotePackDefault {
  return typeof raw === 'string' && VALID_EMOTE_PACK_DEFAULTS.has(raw as EmotePackDefault)
}

export type ComposerSize = 'default' | 'md' | 'lg'

function normalizeComposerSize(raw: unknown): ComposerSize {
  return raw === 'md' || raw === 'lg' ? raw : 'default'
}

export type LiveBarMode = 'expanded' | 'compact' | 'minimal'
export type LiveBarPlacement = 'feed' | 'sidebar'
export type FeedViewMode = 'list' | 'grid' | 'masonry'

export function nextLiveBarMode(mode: LiveBarMode): LiveBarMode {
  if (mode === 'expanded') return 'compact'
  if (mode === 'compact') return 'minimal'
  return 'expanded'
}

const MUTE_LIST_NAME_RE = /(?:^|[\s:/_-])(mute|muted|mutes|block|blocked|blocks|spam|ignore|blacklist)(?:$|[\s:/_-])/i

/**
 * Returns true when a NIP-51 list/set d-tag or title clearly represents a mute/block list
 * so Fire Wisp excludes it from the feed switcher dropdown unless explicitly enabled.
 */
export function isLikelyMuteList(dTag: string, name?: string): boolean {
  const cleanTag = dTag.trim()
  const cleanName = (name ?? '').trim()
  return MUTE_LIST_NAME_RE.test(cleanTag) || (cleanName.length > 0 && MUTE_LIST_NAME_RE.test(cleanName))
}

/**
 * Resolves whether a list or set should appear in the sidebar feed dropdown.
 * Explicit user overrides take precedence; otherwise likely mute/block lists default to hidden.
 */
export function isListShownInFeedDropdown(
  feedKey: string,
  dTag: string,
  name: string | undefined,
  overrides: Record<string, boolean>,
): boolean {
  if (Object.prototype.hasOwnProperty.call(overrides, feedKey)) {
    return Boolean(overrides[feedKey])
  }
  return !isLikelyMuteList(dTag, name)
}

function scopedUriStorageKey(baseKey: string, pubkey?: string | null): string {
  const clean = pubkey?.trim().toLowerCase()
  return clean && isValidHex64(clean) ? `${baseKey}:${clean}` : baseKey
}

function loadStoredUri(baseKey: string, pubkey?: string | null): { uri: string; remember: boolean } {
  const scopedKey = scopedUriStorageKey(baseKey, pubkey)
  try {
    if (typeof localStorage !== 'undefined') {
      const persisted = localStorage.getItem(scopedKey)?.trim()
      if (persisted) return { uri: persisted, remember: true }
    }
    if (typeof sessionStorage !== 'undefined') {
      const session = sessionStorage.getItem(scopedKey)?.trim()
      if (session) return { uri: session, remember: false }
    }
  } catch {
    // ignore storage access errors
  }
  // Audit run-2 batch E (lb12.unscoped-secret-first-login-claim): an unscoped (signed-out) wallet
  // URI is NO LONGER silently claimed by the first account that logs in. The legacy value stays
  // in place until the user explicitly confirms it in Settings → Wallets (peek/claim helpers below).
  return { uri: '', remember: false }
}

/**
 * Reads a wallet URI saved while signed out (unscoped legacy key) WITHOUT claiming it.
 * The UI must ask the user before `claimUnscopedLegacyWalletUri` moves it under an account.
 */
export function peekUnscopedLegacyWalletUri(kind: 'nwc' | 'swc'): { uri: string; remember: boolean } | null {
  const baseKey = kind === 'nwc' ? NWC_STORAGE_KEY : SWC_STORAGE_KEY
  try {
    if (typeof localStorage !== 'undefined') {
      const persisted = localStorage.getItem(baseKey)?.trim()
      if (persisted) return { uri: persisted, remember: true }
    }
    if (typeof sessionStorage !== 'undefined') {
      const session = sessionStorage.getItem(baseKey)?.trim()
      if (session) return { uri: session, remember: false }
    }
  } catch {
    // ignore storage access errors
  }
  return null
}

/** Removes the unscoped legacy wallet URI (user explicitly discarded it or claimed it). */
export function clearUnscopedLegacyWalletUri(kind: 'nwc' | 'swc'): void {
  const baseKey = kind === 'nwc' ? NWC_STORAGE_KEY : SWC_STORAGE_KEY
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(baseKey)
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(baseKey)
  } catch {
    // ignore
  }
}

/** Moves an unscoped legacy wallet URI under the current account (after explicit user confirm). */
export function claimUnscopedLegacyWalletUri(kind: 'nwc' | 'swc', pubkey: string): boolean {
  const legacy = peekUnscopedLegacyWalletUri(kind)
  if (!legacy) return false
  const baseKey = kind === 'nwc' ? NWC_STORAGE_KEY : SWC_STORAGE_KEY
  const ok = saveStoredUri(baseKey, legacy.uri, legacy.remember, pubkey)
  if (ok) clearUnscopedLegacyWalletUri(kind)
  return ok
}

function storageSet(storage: Storage | undefined, key: string, value: string): boolean {
  if (!storage) return true
  try {
    storage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

function storageRemove(storage: Storage | undefined, key: string): boolean {
  if (!storage) return true
  try {
    storage.removeItem(key)
    return true
  } catch {
    return false
  }
}

/**
 * Persists a wallet URI and returns whether the operation fully succeeded.
 * Audit run-2 batch E (lb12.save-stored-uri-partial-failure-failopen): the stale copy in the OTHER
 * storage is removed FIRST and independently of the setItem, so a quota/private-mode failure can
 * never leave a persistent (localStorage) secret copy behind while the UI says "session only".
 */
function saveStoredUri(baseKey: string, uri: string, remember: boolean, pubkey?: string | null): boolean {
  const clean = uri.trim()
  const scopedKey = scopedUriStorageKey(baseKey, pubkey)
  const local = typeof localStorage !== 'undefined' ? localStorage : undefined
  const session = typeof sessionStorage !== 'undefined' ? sessionStorage : undefined
  if (!clean) {
    const a = storageRemove(local, scopedKey)
    const b = storageRemove(session, scopedKey)
    return a && b
  }
  if (remember) {
    const removed = storageRemove(session, scopedKey)
    const written = storageSet(local, scopedKey, clean)
    return removed && written
  }
  const removed = storageRemove(local, scopedKey)
  const written = storageSet(session, scopedKey, clean)
  return removed && written
}

/** Store-boundary NWC URI validation (mirrors parseNwcUri without importing nip57 — avoids a cycle). */
function isValidNwcUriShape(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('nostr+walletconnect://')) return false
  try {
    const url = new URL(trimmed.replace('nostr+walletconnect://', 'https://'))
    if (!isValidHex64(url.hostname.toLowerCase())) return false
    const secretHex = (url.searchParams.get('secret') || '').toLowerCase()
    if (!isValidHex64(secretHex)) return false
    return url.searchParams
      .getAll('relay')
      .some((r) => Boolean(sanitizePublicRelayUrl(r)))
  } catch {
    return false
  }
}

/** Store-boundary SWC URI validation: strict SWC parser (wss public relays only). */
function isValidSwcUriShape(raw: string): boolean {
  try {
    parseSWCUri(raw)
    return true
  } catch {
    return false
  }
}

function loadStoredNwc(pubkey?: string | null): { nwcUri: string; remember: boolean } {
  const stored = loadStoredUri(NWC_STORAGE_KEY, pubkey)
  return { nwcUri: stored.uri, remember: stored.remember }
}

function saveStoredNwc(uri: string, remember: boolean, pubkey?: string | null): boolean {
  return saveStoredUri(NWC_STORAGE_KEY, uri, remember, pubkey)
}

/** Separate Scruple Wallet Connect (SWC) URI — lets Lightning NWC and Scruple L1 live side by side. */
function loadStoredSwc(pubkey?: string | null): { swcUri: string; remember: boolean } {
  const stored = loadStoredUri(SWC_STORAGE_KEY, pubkey)
  return { swcUri: stored.uri, remember: stored.remember }
}

function saveStoredSwc(uri: string, remember: boolean, pubkey?: string | null): boolean {
  return saveStoredUri(SWC_STORAGE_KEY, uri, remember, pubkey)
}

function loadAllAccountRelays(): Record<string, RelayEntry[]> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(ACCOUNT_RELAYS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, RelayEntry[]>
  } catch {
    return {}
  }
}

function saveAccountRelays(pubkey: string | null, relays: RelayEntry[]): void {
  const clean = pubkey?.trim().toLowerCase()
  if (!clean || !isValidHex64(clean) || typeof localStorage === 'undefined') return
  try {
    const all = loadAllAccountRelays()
    all[clean] = relays
    localStorage.setItem(ACCOUNT_RELAYS_KEY, JSON.stringify(all))
  } catch {
    // ignore quota errors
  }
}

function loadAllAccountArchivalRelays(): Record<string, string> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(ACCOUNT_ARCHIVAL_RELAY_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, string>
  } catch {
    return {}
  }
}

function saveAccountArchivalRelay(pubkey: string | null, url: string): void {
  const clean = pubkey?.trim().toLowerCase()
  if (!clean || !isValidHex64(clean) || typeof localStorage === 'undefined') return
  try {
    const all = loadAllAccountArchivalRelays()
    if (url) {
      all[clean] = url
    } else {
      delete all[clean]
    }
    localStorage.setItem(ACCOUNT_ARCHIVAL_RELAY_KEY, JSON.stringify(all))
  } catch {
    // ignore quota errors
  }
}

interface AccountMutesEntry {
  pubkeys: string[]
  hashtags: string[]
  words: string[]
}

function loadAllAccountMutes(): Record<string, AccountMutesEntry> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(ACCOUNT_MUTES_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, AccountMutesEntry> = {}
    for (const [pk, val] of Object.entries(parsed as Record<string, unknown>)) {
      const cleanPk = pk.trim().toLowerCase()
      if (!isValidHex64(cleanPk) || !val || typeof val !== 'object' || Array.isArray(val)) continue
      const entry = val as Partial<AccountMutesEntry>
      out[cleanPk] = {
        pubkeys: Array.isArray(entry.pubkeys)
          ? [...new Set(entry.pubkeys.filter((p): p is string => typeof p === 'string').map((p) => p.trim().toLowerCase()).filter(Boolean))]
          : [],
        hashtags: Array.isArray(entry.hashtags)
          ? [...new Set(entry.hashtags.filter((t): t is string => typeof t === 'string').map((t) => t.trim().toLowerCase().replace(/^#+/, '')).filter(Boolean))]
          : [],
        words: Array.isArray(entry.words)
          ? [...new Set(entry.words.filter((w): w is string => typeof w === 'string').map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 2))]
          : [],
      }
    }
    return out
  } catch {
    return {}
  }
}

function saveAccountMutes(pubkey: string | null, mutes: AccountMutesEntry): void {
  const clean = pubkey?.trim().toLowerCase()
  if (!clean || !isValidHex64(clean) || typeof localStorage === 'undefined') return
  try {
    const all = loadAllAccountMutes()
    all[clean] = {
      pubkeys: [...new Set(mutes.pubkeys.map((p) => p.trim().toLowerCase()).filter(Boolean))],
      hashtags: [...new Set(mutes.hashtags.map((t) => t.trim().toLowerCase().replace(/^#+/, '')).filter(Boolean))],
      words: [...new Set(mutes.words.map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 2))],
    }
    localStorage.setItem(ACCOUNT_MUTES_KEY, JSON.stringify(all))
  } catch {
    // ignore quota errors
  }
}

function deleteAccountMutes(pubkey: string): void {
  const clean = pubkey.trim().toLowerCase()
  if (!isValidHex64(clean) || typeof localStorage === 'undefined') return
  try {
    const all = loadAllAccountMutes()
    if (!(clean in all)) return
    delete all[clean]
    if (Object.keys(all).length === 0) {
      localStorage.removeItem(ACCOUNT_MUTES_KEY)
    } else {
      localStorage.setItem(ACCOUNT_MUTES_KEY, JSON.stringify(all))
    }
  } catch {
    // ignore quota errors
  }
}

function deleteAccountRelays(pubkey: string): void {
  const clean = pubkey.trim().toLowerCase()
  if (!isValidHex64(clean) || typeof localStorage === 'undefined') return
  try {
    const all = loadAllAccountRelays()
    if (!(clean in all)) return
    delete all[clean]
    if (Object.keys(all).length === 0) {
      localStorage.removeItem(ACCOUNT_RELAYS_KEY)
    } else {
      localStorage.setItem(ACCOUNT_RELAYS_KEY, JSON.stringify(all))
    }
  } catch {
    // ignore quota errors
  }
}

function deleteAccountArchivalRelay(pubkey: string): void {
  const clean = pubkey.trim().toLowerCase()
  if (!isValidHex64(clean) || typeof localStorage === 'undefined') return
  try {
    const all = loadAllAccountArchivalRelays()
    if (!(clean in all)) return
    delete all[clean]
    if (Object.keys(all).length === 0) {
      localStorage.removeItem(ACCOUNT_ARCHIVAL_RELAY_KEY)
    } else {
      localStorage.setItem(ACCOUNT_ARCHIVAL_RELAY_KEY, JSON.stringify(all))
    }
  } catch {
    // ignore quota errors
  }
}

function sanitizeStoredRelayEntries(rawList: unknown): RelayEntry[] | null {
  if (!Array.isArray(rawList) || rawList.length === 0) return null
  const map = new Map<string, RelayEntry>()
  for (const r of rawList as Array<{ url?: unknown; read?: unknown; write?: unknown }>) {
    const url = sanitizeRelayUrl(typeof r?.url === 'string' ? r.url : undefined)
    if (!url) continue
    const existing = map.get(url)
    if (existing) {
      existing.read = existing.read || Boolean(r.read)
      existing.write = existing.write || Boolean(r.write)
    } else {
      map.set(url, { url, read: Boolean(r.read ?? true), write: Boolean(r.write ?? true) })
    }
  }
  return map.size > 0 ? [...map.values()] : null
}

export interface SettingsState {
  pane3Widgets: Pane3WidgetId[]
  relays: RelayEntry[]
  archivalRelay: string
  blossomServers: string[]
  blossomCustomized: boolean
  notePowEnabled: boolean
  notePowBits: number
  reactionPowEnabled: boolean
  reactionPowBits: number
  mutedPubkeys: string[]
  mutedHashtags: string[]
  mutedWords: string[]
  // In-memory only (decrypted NIP-44 kind-10000 tags — NEVER persisted to localStorage)
  privateMutedPubkeys: string[]
  privateMutedHashtags: string[]
  privateMutedWords: string[]
  dmAutoLoadMedia: boolean
  asciiEmoticonsEnabled: boolean
  defaultEmotePack: EmotePackDefault
  emotePackStandardEnabled: boolean
  emotePackFireWispEnabled: boolean
  emotePackUserNip30Enabled: boolean
  composerSize: ComposerSize
  externalZapWallet: ExternalZapWalletId
  preferredZapMethod: PreferredZapMethod
  preferredScrapMethod: PreferredScrapMethod
  clientTagEnabled: boolean
  blockHeightTagEnabled: boolean
  outboxRoutingEnabled: boolean
  spamFilterEnabled: boolean
  replyBotFilterEnabled: boolean
  replyBotMaxSeconds: number
  subscribedWordLists: SubscribedWordList[]
  hideRepliesInExplore: boolean
  requirePowInExplore: boolean
  showFireWispTab: boolean
  showExtendedTab: boolean
  showExploreTab: boolean
  showZappedTab: boolean
  forYouIncludeFollows: boolean
  forYouIncludeExtended: boolean
  forYouIncludeFavorites: boolean
  forYouIncludeTopics: boolean
  /** Per-hashtag For You topic toggles (false = user turned this topic off; absent/true = on unless muted). */
  forYouTopicOverrides: Record<string, boolean>
  forYouIncludeWotZapped: boolean
  forYouIncludeTrending: boolean
  showLiveNowBar: boolean
  liveBarMode: LiveBarMode
  liveBarPlacement: LiveBarPlacement
  liveBarExpanded: boolean
  feedViewMode: FeedViewMode
  showLiveZaps: boolean
  showTopZappers: boolean
  showBlockClock: boolean
  showGlobalAudio: boolean
  showBookmarksNav: boolean
  sidebarFeedMode: SidebarFeedMode
  pinnedListTabs: string[]
  feedDropdownListOverrides: Record<string, boolean>
  hoverProfilePreview: boolean
  hoverStreamPreview: boolean
  inlineMediaPlayback: boolean
  strictRelayOnly: boolean
  allowPublicNip50Search: boolean
  autoVerifyNip05: boolean
  mobileDataSaving: boolean
  mediaVolume: number
  mediaMuted: boolean
  wotMinVouches: number
  wotAutoRefreshHours: number
  wotFilterNotifications: boolean
  notificationsGrouped: boolean
  notificationsExpanded: boolean
  wotFilterSearch: boolean
  wotFilterZapped: boolean
  wotFilterExplore: boolean
  wotPrioritizeReplies: boolean
  wotUseNegentropy: boolean
  wotEnable3rdHop: boolean
  wotCollectiveMuteDownrank: boolean
  wotCollectiveMuteThreshold: number
  showListeningNowStrip: boolean
  nip85Enabled: boolean
  nip85ProviderPubkey: string
  nip85RelayUrl: string
  nip85MinRank: number
  nwcUri: string
  nwcRememberDevice: boolean
  /** Dedicated Scruple Wallet Connect URI (scruple_l1); independent of the Lightning NWC URI. */
  swcUri: string
  swcRememberDevice: boolean
  activeAccountPubkey: string | null
  themeId: ThemeId
  themeMode: ThemeMode
  themeAccent: AccentId
  themeOledBlack: boolean
  themeLightSurface: LightSurface
  themeFontScale: FontScale
  themeAvatarStyle: AvatarStyle
  themeLayoutMode: LayoutMode
  themeFeedDensity: FeedDensity

  setThemeId: (theme: ThemeId) => void
  setThemeMode: (mode: ThemeMode) => void
  setThemeAccent: (accent: AccentId) => void
  setThemeOledBlack: (oledBlack: boolean) => void
  setThemeLightSurface: (lightSurface: LightSurface) => void
  setThemeFontScale: (fontScale: FontScale) => void
  setThemeAvatarStyle: (avatarStyle: AvatarStyle) => void
  setThemeLayoutMode: (layoutMode: LayoutMode) => void
  setThemeFeedDensity: (feedDensity: FeedDensity) => void
  resetAppearance: () => void
  syncAppearanceFromStorage: (pref: ThemePreference) => void

  switchSettingsAccount: (nextPubkey: string | null) => void
  clearAccountNwc: (pubkey?: string | null) => void
  clearAccountSwc: (pubkey?: string | null) => void
  removeAccountSettings: (pubkey: string) => void
  clearAllAccountSettings: () => void

  addRelay: (url: string) => boolean
  removeRelay: (url: string) => void
  toggleRelayMode: (url: string, field: 'read' | 'write') => void
  importRelays: (entries: RelayEntry[]) => number
  resetRelays: () => void
  setArchivalRelay: (rawUrl: string) => boolean

  addBlossomServer: (url: string) => boolean
  removeBlossomServer: (url: string) => void
  setPrimaryBlossomServer: (url: string) => void
  mergeRemoteBlossomServers: (servers: string[]) => void

  setNotePowEnabled: (enabled: boolean) => void
  setNotePowBits: (bits: number) => void
  setReactionPowEnabled: (enabled: boolean) => void
  setReactionPowBits: (bits: number) => void

  mutePubkey: (pubkey: string) => void
  unmutePubkey: (pubkey: string) => void
  muteHashtag: (tag: string) => void
  unmuteHashtag: (tag: string) => void
  addMutedWord: (word: string) => void
  removeMutedWord: (word: string) => void
  mergeRemoteMutes: (mutes: { pubkeys?: string[]; hashtags?: string[]; words?: string[] }) => void
  mergePrivateMutes: (mutes: { pubkeys?: string[]; hashtags?: string[]; words?: string[] }) => void
  setPrivateMutes: (mutes: { pubkeys: string[]; hashtags: string[]; words: string[] }) => void
  addPrivateMute: (type: 'p' | 't' | 'word', value: string) => void
  removeLocalMutes: (mutes: { pubkeys?: string[]; hashtags?: string[]; words?: string[] }) => void
  clearPrivateSessionMutes: () => void

  setDmAutoLoadMedia: (enabled: boolean) => void
  setAsciiEmoticonsEnabled: (enabled: boolean) => void
  setDefaultEmotePack: (pack: EmotePackDefault) => void
  setEmotePackStandardEnabled: (enabled: boolean) => void
  setEmotePackFireWispEnabled: (enabled: boolean) => void
  setEmotePackUserNip30Enabled: (enabled: boolean) => void
  setComposerSize: (size: ComposerSize) => void
  setExternalZapWallet: (wallet: ExternalZapWalletId) => void
  setPreferredZapMethod: (method: PreferredZapMethod) => void
  setPreferredScrapMethod: (method: PreferredScrapMethod) => void
  setClientTagEnabled: (enabled: boolean) => void
  setBlockHeightTagEnabled: (enabled: boolean) => void
  setOutboxRoutingEnabled: (enabled: boolean) => void
  setSpamFilterEnabled: (enabled: boolean) => void
  setReplyBotFilterEnabled: (enabled: boolean) => void
  setReplyBotMaxSeconds: (seconds: number) => void
  upsertSubscribedWordList: (list: SubscribedWordList) => void
  removeSubscribedWordList: (coordinate: string) => void
  setHideRepliesInExplore: (enabled: boolean) => void
  setRequirePowInExplore: (enabled: boolean) => void
  setShowFireWispTab: (enabled: boolean) => void
  setShowExtendedTab: (enabled: boolean) => void
  setShowExploreTab: (enabled: boolean) => void
  setShowZappedTab: (enabled: boolean) => void
  setForYouIncludeFollows: (enabled: boolean) => void
  setForYouIncludeExtended: (enabled: boolean) => void
  setForYouIncludeFavorites: (enabled: boolean) => void
  setForYouIncludeTopics: (enabled: boolean) => void
  setForYouTopicOverride: (tag: string, enabled: boolean) => void
  setForYouIncludeWotZapped: (enabled: boolean) => void
  setForYouIncludeTrending: (enabled: boolean) => void
  setShowLiveNowBar: (enabled: boolean) => void
  setLiveBarMode: (mode: LiveBarMode) => void
  cycleLiveBarMode: () => void
  setLiveBarPlacement: (placement: LiveBarPlacement) => void
  toggleLiveBarPlacement: () => void
  setLiveBarExpanded: (expanded: boolean) => void
  setFeedViewMode: (mode: FeedViewMode) => void
  setShowLiveZaps: (enabled: boolean) => void
  setPane3Widgets: (ids: Pane3WidgetId[]) => void
  togglePane3Widget: (id: Pane3WidgetId) => void
  movePane3Widget: (id: Pane3WidgetId, delta: -1 | 1) => void
  setShowTopZappers: (enabled: boolean) => void
  setShowBlockClock: (show: boolean) => void
  setShowGlobalAudio: (enabled: boolean) => void
  setShowBookmarksNav: (enabled: boolean) => void
  setSidebarFeedMode: (mode: SidebarFeedMode) => void
  togglePinnedListTab: (dTag: string) => void
  unpinListTab: (dTag: string) => void
  setFeedDropdownListVisible: (feedKey: string, visible: boolean) => void
  toggleFeedDropdownListVisible: (feedKey: string, dTag: string, name?: string) => void
  setHoverProfilePreview: (enabled: boolean) => void
  setHoverStreamPreview: (enabled: boolean) => void
  setInlineMediaPlayback: (enabled: boolean) => void
  setStrictRelayOnly: (enabled: boolean) => void
  setAllowPublicNip50Search: (enabled: boolean) => void
  setAutoVerifyNip05: (enabled: boolean) => void
  setMobileDataSaving: (enabled: boolean) => void
  setMediaVolume: (volume: number) => void
  setMediaMuted: (muted: boolean) => void
  setWotMinVouches: (vouches: number) => void
  setWotAutoRefreshHours: (hours: number) => void
  setWotFilterNotifications: (enabled: boolean) => void
  setNotificationsGrouped: (enabled: boolean) => void
  setNotificationsExpanded: (enabled: boolean) => void
  setWotFilterSearch: (enabled: boolean) => void
  setWotFilterZapped: (enabled: boolean) => void
  setWotFilterExplore: (enabled: boolean) => void
  setWotPrioritizeReplies: (enabled: boolean) => void
  setWotUseNegentropy: (enabled: boolean) => void
  setWotEnable3rdHop: (enabled: boolean) => void
  setWotCollectiveMuteDownrank: (enabled: boolean) => void
  setWotCollectiveMuteThreshold: (threshold: number) => void
  setShowListeningNowStrip: (enabled: boolean) => void
  setNip85Enabled: (enabled: boolean) => void
  setNip85ProviderPubkey: (raw: string) => boolean
  setNip85RelayUrl: (raw: string) => boolean
  setNip85MinRank: (rank: number) => void
  setNwcUri: (uri: string, remember?: boolean) => boolean
  setNwcRememberDevice: (remember: boolean) => void
  setSwcUri: (uri: string, remember?: boolean) => boolean
  setSwcRememberDevice: (remember: boolean) => void

  getReadRelays: () => string[]
  getWriteRelays: () => string[]
}

interface PersistedSettings {
  pane3Widgets: Pane3WidgetId[]
  relays: RelayEntry[]
  archivalRelay: string
  blossomServers: string[]
  blossomCustomized: boolean
  notePowEnabled: boolean
  notePowBits: number
  reactionPowEnabled: boolean
  reactionPowBits: number
  mutedPubkeys: string[]
  mutedHashtags: string[]
  mutedWords: string[]
  dmAutoLoadMedia: boolean
  asciiEmoticonsEnabled: boolean
  defaultEmotePack: EmotePackDefault
  emotePackStandardEnabled: boolean
  emotePackFireWispEnabled: boolean
  emotePackUserNip30Enabled: boolean
  composerSize: ComposerSize
  externalZapWallet: ExternalZapWalletId
  preferredZapMethod: PreferredZapMethod
  preferredScrapMethod: PreferredScrapMethod
  clientTagEnabled: boolean
  blockHeightTagEnabled: boolean
  outboxRoutingEnabled: boolean
  spamFilterEnabled: boolean
  replyBotFilterEnabled: boolean
  replyBotMaxSeconds: number
  subscribedWordLists: SubscribedWordList[]
  hideRepliesInExplore: boolean
  requirePowInExplore: boolean
  showFireWispTab: boolean
  showExtendedTab: boolean
  showExploreTab: boolean
  showZappedTab: boolean
  forYouIncludeFollows: boolean
  forYouIncludeExtended: boolean
  forYouIncludeFavorites: boolean
  forYouIncludeTopics: boolean
  forYouTopicOverrides: Record<string, boolean>
  forYouIncludeWotZapped: boolean
  forYouIncludeTrending: boolean
  showLiveNowBar: boolean
  liveBarMode: LiveBarMode
  liveBarPlacement: LiveBarPlacement
  liveBarExpanded: boolean
  feedViewMode: FeedViewMode
  showLiveZaps: boolean
  showTopZappers: boolean
  showBlockClock: boolean
  showGlobalAudio: boolean
  showBookmarksNav: boolean
  sidebarFeedMode: SidebarFeedMode
  pinnedListTabs: string[]
  feedDropdownListOverrides: Record<string, boolean>
  hoverProfilePreview: boolean
  hoverStreamPreview: boolean
  inlineMediaPlayback: boolean
  strictRelayOnly: boolean
  allowPublicNip50Search: boolean
  autoVerifyNip05: boolean
  mobileDataSaving: boolean
  mediaVolume: number
  mediaMuted: boolean
  wotMinVouches: number
  wotAutoRefreshHours: number
  wotFilterNotifications: boolean
  notificationsGrouped: boolean
  notificationsExpanded: boolean
  wotFilterSearch: boolean
  wotFilterZapped: boolean
  wotFilterExplore: boolean
  wotPrioritizeReplies: boolean
  wotUseNegentropy: boolean
  wotEnable3rdHop: boolean
  wotCollectiveMuteDownrank: boolean
  wotCollectiveMuteThreshold: number
  showListeningNowStrip: boolean
  nip85Enabled: boolean
  nip85ProviderPubkey: string
  nip85RelayUrl: string
  nip85MinRank: number
  // SECURITY: privateMuted* stays strictly in RAM; nwcUri is session-only unless user opts into "Remember on this device".
}

function normalizeProviderPubkey(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (isValidHex64(trimmed)) return trimmed.toLowerCase()
  if (/^npub1[0-9a-z]+$/i.test(trimmed)) {
    try {
      const decoded = nip19.decode(trimmed)
      if (decoded.type === 'npub' && isValidHex64(decoded.data)) {
        return decoded.data.toLowerCase()
      }
    } catch {
      return null
    }
  }
  return null
}

function loadInitial(): PersistedSettings & {
  nwcUri: string
  nwcRememberDevice: boolean
  swcUri: string
  swcRememberDevice: boolean
  privateMutedPubkeys: string[]
  privateMutedHashtags: string[]
  privateMutedWords: string[]
} {
  const storedNwc = loadStoredNwc()
  const storedSwc = loadStoredSwc()
  const defaults: PersistedSettings & {
    nwcUri: string
    nwcRememberDevice: boolean
    swcUri: string
    swcRememberDevice: boolean
    privateMutedPubkeys: string[]
    privateMutedHashtags: string[]
    privateMutedWords: string[]
  } = {
    relays: DEFAULT_RELAYS,
    archivalRelay: '',
    blossomServers: DEFAULT_BLOSSOM_SERVERS,
    blossomCustomized: false,
    notePowEnabled: true,
    notePowBits: DEFAULT_NOTE_POW_BITS,
    reactionPowEnabled: true,
    reactionPowBits: DEFAULT_REACTION_POW_BITS,
    mutedPubkeys: [],
    mutedHashtags: [],
    mutedWords: [],
    privateMutedPubkeys: [],
    privateMutedHashtags: [],
    privateMutedWords: [],
    dmAutoLoadMedia: false,
    asciiEmoticonsEnabled: true,
    defaultEmotePack: 'standard',
    emotePackStandardEnabled: true,
    emotePackFireWispEnabled: true,
    emotePackUserNip30Enabled: true,
    composerSize: 'default',
    externalZapWallet: 'default',
    preferredZapMethod: 'auto',
    preferredScrapMethod: 'auto',
    clientTagEnabled: true,
    blockHeightTagEnabled: true,
    outboxRoutingEnabled: true,
    spamFilterEnabled: true,
    replyBotFilterEnabled: true,
    replyBotMaxSeconds: DEFAULT_REPLY_BOT_MAX_SECONDS,
    subscribedWordLists: [],
    hideRepliesInExplore: true,
    requirePowInExplore: false,
    showFireWispTab: false,
    showExtendedTab: false,
    showExploreTab: false,
    showZappedTab: false,
    forYouIncludeFollows: true,
    forYouIncludeExtended: true,
    forYouIncludeFavorites: true,
    forYouIncludeTopics: false,
    forYouTopicOverrides: {},
    forYouIncludeWotZapped: true,
    forYouIncludeTrending: true,
    showLiveNowBar: true,
    liveBarMode: 'expanded',
    liveBarPlacement: 'feed',
    liveBarExpanded: true,
    feedViewMode: 'list',
    showLiveZaps: false,
    showTopZappers: true,
    showBlockClock: true,
    showGlobalAudio: true,
    showBookmarksNav: false,
    sidebarFeedMode: 'trending',
    pane3Widgets: ['hot-posts', 'trending-tags', 'live-now'],
    pinnedListTabs: [],
    feedDropdownListOverrides: {},
    hoverProfilePreview: true,
    hoverStreamPreview: true,
    inlineMediaPlayback: true,
    strictRelayOnly: false,
    allowPublicNip50Search: false,
    autoVerifyNip05: false,
    mobileDataSaving: false,
    mediaVolume: 0.85,
    mediaMuted: false,
    wotMinVouches: 3,
    wotAutoRefreshHours: 24,
    wotFilterNotifications: false,
    notificationsGrouped: false,
    notificationsExpanded: false,
    wotFilterSearch: false,
    wotFilterZapped: false,
    wotFilterExplore: false,
    wotPrioritizeReplies: true,
    wotUseNegentropy: true,
    wotEnable3rdHop: false,
    wotCollectiveMuteDownrank: true,
    wotCollectiveMuteThreshold: 3,
    showListeningNowStrip: true,
    nip85Enabled: false,
    nip85ProviderPubkey: '',
    nip85RelayUrl: '',
    nip85MinRank: 20,
    nwcUri: storedNwc.nwcUri,
    nwcRememberDevice: storedNwc.remember,
    swcUri: storedSwc.swcUri,
    swcRememberDevice: storedSwc.remember,
  }
  if (typeof localStorage === 'undefined') return defaults
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<PersistedSettings & { nwcUri?: string }>
    // Scrub any legacy nwcUri that may have been stored before session-only hardening
    const hadLegacyNwc = Boolean(parsed.nwcUri)
    let blossomServers =
      Array.isArray(parsed.blossomServers) && parsed.blossomServers.length > 0
        ? [
            ...new Set(
              parsed.blossomServers
                .map((u) => sanitizeBlossomUrl(typeof u === 'string' ? u : ''))
                .filter((u): u is string => Boolean(u)),
            ),
          ]
        : DEFAULT_BLOSSOM_SERVERS

    if (blossomServers.length === 0) blossomServers = DEFAULT_BLOSSOM_SERVERS

    // Migrate old untouched default pair away from private firewisp.blossom.rtard.de
    if (
      blossomServers.length === 2 &&
      blossomServers[0] === 'https://firewisp.blossom.rtard.de' &&
      blossomServers[1] === 'https://blossom.primal.net'
    ) {
      blossomServers = DEFAULT_BLOSSOM_SERVERS
    }

    const sanitizedRelays = (() => {
      if (!Array.isArray(parsed.relays) || parsed.relays.length === 0) return DEFAULT_RELAYS
      const map = new Map<string, RelayEntry>()
      for (const r of parsed.relays) {
        const url = sanitizeRelayUrl(r?.url)
        if (!url) continue
        const existing = map.get(url)
        if (existing) {
          existing.read = existing.read || Boolean(r.read)
          existing.write = existing.write || Boolean(r.write)
        } else {
          map.set(url, { url, read: Boolean(r.read), write: Boolean(r.write) })
        }
      }
      return map.size > 0 ? [...map.values()] : DEFAULT_RELAYS
    })()

    const sidebarFeedMode: SidebarFeedMode = isValidSidebarFeedMode(parsed.sidebarFeedMode)
      ? parsed.sidebarFeedMode
      : 'trending'
    const parsedShowLiveZaps =
      typeof parsed.showLiveZaps === 'boolean' ? parsed.showLiveZaps : defaults.showLiveZaps
    const pane3Widgets: Pane3WidgetId[] = Array.isArray(parsed.pane3Widgets)
      ? sanitizePane3Widgets(parsed.pane3Widgets)
      : parsedShowLiveZaps
        ? sanitizePane3Widgets(['hot-posts', 'live-zaps', ...defaults.pane3Widgets])
        : defaults.pane3Widgets

    const pinnedListTabs: string[] = Array.isArray(parsed.pinnedListTabs)
      ? [
          ...new Set(
            parsed.pinnedListTabs
              .filter((d): d is string => isValidPinnedTabKey(d))
              .map((d) => d.trim()),
          ),
        ].slice(0, 12)
      : []

    const rawOverrides =
      parsed.feedDropdownListOverrides &&
      typeof parsed.feedDropdownListOverrides === 'object' &&
      !Array.isArray(parsed.feedDropdownListOverrides)
        ? (parsed.feedDropdownListOverrides as Record<string, unknown>)
        : null
    const feedDropdownListOverrides: Record<string, boolean> = {}
    if (rawOverrides) {
      for (const [k, v] of Object.entries(rawOverrides)) {
        const cleanKey = k.trim()
        if (cleanKey && typeof v === 'boolean') {
          feedDropdownListOverrides[cleanKey] = v
        }
      }
    }
    const hoverProfilePreview =
      typeof parsed.hoverProfilePreview === 'boolean'
        ? parsed.hoverProfilePreview
        : defaults.hoverProfilePreview
    const showBlockClock =
      typeof parsed.showBlockClock === 'boolean'
        ? parsed.showBlockClock
        : defaults.showBlockClock
    const asciiEmoticonsEnabled =
      typeof parsed.asciiEmoticonsEnabled === 'boolean'
        ? parsed.asciiEmoticonsEnabled
        : defaults.asciiEmoticonsEnabled
    let emotePackStandardEnabled =
      typeof parsed.emotePackStandardEnabled === 'boolean'
        ? parsed.emotePackStandardEnabled
        : defaults.emotePackStandardEnabled
    const emotePackFireWispEnabled =
      typeof parsed.emotePackFireWispEnabled === 'boolean'
        ? parsed.emotePackFireWispEnabled
        : defaults.emotePackFireWispEnabled
    if (!emotePackStandardEnabled && !emotePackFireWispEnabled) {
      emotePackStandardEnabled = true
    }
    const emotePackUserNip30Enabled =
      typeof parsed.emotePackUserNip30Enabled === 'boolean'
        ? parsed.emotePackUserNip30Enabled
        : defaults.emotePackUserNip30Enabled
    const defaultEmotePack = isValidEmotePackDefault(parsed.defaultEmotePack)
      ? parsed.defaultEmotePack
      : defaults.defaultEmotePack
    const externalZapWallet = isValidExternalZapWalletId(parsed.externalZapWallet)
      ? parsed.externalZapWallet
      : defaults.externalZapWallet
    const preferredZapMethod = isValidPreferredZapMethod(parsed.preferredZapMethod)
      ? parsed.preferredZapMethod
      : defaults.preferredZapMethod
    const preferredScrapMethod = isValidPreferredScrapMethod(parsed.preferredScrapMethod)
      ? parsed.preferredScrapMethod
      : defaults.preferredScrapMethod
    const blockHeightTagEnabled =
      typeof parsed.blockHeightTagEnabled === 'boolean'
        ? parsed.blockHeightTagEnabled
        : defaults.blockHeightTagEnabled

    const mediaVolume =
      typeof parsed.mediaVolume === 'number' && Number.isFinite(parsed.mediaVolume)
        ? Math.min(2, Math.max(0, parsed.mediaVolume))
        : defaults.mediaVolume
    const mediaMuted =
      typeof parsed.mediaMuted === 'boolean' ? parsed.mediaMuted : defaults.mediaMuted
    const wotMinVouches =
      typeof parsed.wotMinVouches === 'number' && Number.isFinite(parsed.wotMinVouches)
        ? Math.min(10, Math.max(1, Math.round(parsed.wotMinVouches)))
        : defaults.wotMinVouches
    const wotAutoRefreshHours =
      parsed.wotAutoRefreshHours === 0 ||
      parsed.wotAutoRefreshHours === 12 ||
      parsed.wotAutoRefreshHours === 24 ||
      parsed.wotAutoRefreshHours === 72
        ? parsed.wotAutoRefreshHours
        : defaults.wotAutoRefreshHours
    const wotUseNegentropy =
      typeof parsed.wotUseNegentropy === 'boolean'
        ? parsed.wotUseNegentropy
        : defaults.wotUseNegentropy
    const wotEnable3rdHop =
      typeof parsed.wotEnable3rdHop === 'boolean'
        ? parsed.wotEnable3rdHop
        : defaults.wotEnable3rdHop
    const wotCollectiveMuteDownrank =
      typeof parsed.wotCollectiveMuteDownrank === 'boolean'
        ? parsed.wotCollectiveMuteDownrank
        : defaults.wotCollectiveMuteDownrank
    const wotCollectiveMuteThreshold =
      typeof parsed.wotCollectiveMuteThreshold === 'number' &&
      Number.isFinite(parsed.wotCollectiveMuteThreshold)
        ? Math.min(10, Math.max(2, Math.round(parsed.wotCollectiveMuteThreshold)))
        : defaults.wotCollectiveMuteThreshold
    const showListeningNowStrip =
      typeof parsed.showListeningNowStrip === 'boolean'
        ? parsed.showListeningNowStrip
        : defaults.showListeningNowStrip
    const composerSize = normalizeComposerSize(parsed.composerSize)
    const nip85ProviderPubkey =
      typeof parsed.nip85ProviderPubkey === 'string'
        ? normalizeProviderPubkey(parsed.nip85ProviderPubkey) ?? ''
        : ''
    const nip85RelayUrl =
      typeof parsed.nip85RelayUrl === 'string'
        ? sanitizeRelayUrl(parsed.nip85RelayUrl) ?? ''
        : ''
    const archivalRelay =
      typeof parsed.archivalRelay === 'string'
        ? sanitizeRelayUrl(parsed.archivalRelay) ?? ''
        : ''
    const nip85MinRank =
      typeof parsed.nip85MinRank === 'number' && Number.isFinite(parsed.nip85MinRank)
        ? Math.min(100, Math.max(1, Math.round(parsed.nip85MinRank)))
        : defaults.nip85MinRank

    const allowPublicNip50Search =
      typeof parsed.allowPublicNip50Search === 'boolean'
        ? parsed.allowPublicNip50Search
        : defaults.allowPublicNip50Search
    const autoVerifyNip05 =
      typeof parsed.autoVerifyNip05 === 'boolean'
        ? parsed.autoVerifyNip05
        : defaults.autoVerifyNip05
    const forYouIncludeFollows =
      typeof parsed.forYouIncludeFollows === 'boolean'
        ? parsed.forYouIncludeFollows
        : defaults.forYouIncludeFollows
    const forYouIncludeExtended =
      typeof parsed.forYouIncludeExtended === 'boolean'
        ? parsed.forYouIncludeExtended
        : defaults.forYouIncludeExtended
    const forYouIncludeFavorites =
      typeof (parsed as { forYouIncludeFavorites?: unknown }).forYouIncludeFavorites === 'boolean'
        ? (parsed as { forYouIncludeFavorites: boolean }).forYouIncludeFavorites
        : defaults.forYouIncludeFavorites
    const replyBotFilterEnabled =
      typeof parsed.replyBotFilterEnabled === 'boolean'
        ? parsed.replyBotFilterEnabled
        : defaults.replyBotFilterEnabled
    const replyBotMaxSeconds =
      typeof parsed.replyBotMaxSeconds === 'number' && Number.isFinite(parsed.replyBotMaxSeconds)
        ? Math.min(MAX_REPLY_BOT_SECONDS, Math.max(0, Math.round(parsed.replyBotMaxSeconds)))
        : defaults.replyBotMaxSeconds
    const subscribedWordLists: SubscribedWordList[] = Array.isArray(parsed.subscribedWordLists)
      ? parsed.subscribedWordLists
          .filter(
            (item): item is SubscribedWordList =>
              Boolean(item) &&
              typeof item === 'object' &&
              typeof item.coordinate === 'string' &&
              typeof item.kind === 'number' &&
              typeof item.pubkey === 'string' &&
              isValidHex64(item.pubkey) &&
              typeof item.dTag === 'string' &&
              typeof item.title === 'string' &&
              Array.isArray(item.words) &&
              typeof item.updatedAt === 'number',
          )
          .slice(0, MAX_SUBSCRIBED_WORD_LISTS)
          .map((item) => ({
            ...item,
            pubkey: item.pubkey.toLowerCase(),
            words: [
              ...new Set(
                item.words
                  .filter((w): w is string => typeof w === 'string')
                  .map((w) => w.trim().toLowerCase())
                  .filter((w) => w.length >= 2),
              ),
            ],
          }))
      : []

    const liveBarMode: LiveBarMode =
      parsed.liveBarMode === 'expanded' ||
      parsed.liveBarMode === 'compact' ||
      parsed.liveBarMode === 'minimal'
        ? parsed.liveBarMode
        : parsed.liveBarExpanded === false
          ? 'compact'
          : defaults.liveBarMode
    const liveBarExpanded = liveBarMode === 'expanded'
    const liveBarPlacement: LiveBarPlacement =
      parsed.liveBarPlacement === 'sidebar' ? 'sidebar' : 'feed'
    const feedViewMode: FeedViewMode =
      parsed.feedViewMode === 'grid' || parsed.feedViewMode === 'masonry'
        ? parsed.feedViewMode
        : 'list'

    const forYouTopicOverrides: Record<string, boolean> = (() => {
      const raw = (parsed as { forYouTopicOverrides?: unknown }).forYouTopicOverrides
      const out: Record<string, boolean> = {}
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const tag = k.trim().toLowerCase()
        if (tag && v === false) out[tag] = false
      }
      return out
    })()
    const merged = {
      ...defaults,
      ...parsed,
      forYouTopicOverrides,
      relays: sanitizedRelays.length > 0 ? sanitizedRelays : DEFAULT_RELAYS,
      archivalRelay,
      blossomServers,
      sidebarFeedMode,
      pane3Widgets,
      pinnedListTabs,
      feedDropdownListOverrides,
      hoverProfilePreview,
      showBlockClock,
      asciiEmoticonsEnabled,
      defaultEmotePack,
      emotePackStandardEnabled,
      emotePackFireWispEnabled,
      emotePackUserNip30Enabled,
      composerSize,
      externalZapWallet,
      preferredZapMethod,
      preferredScrapMethod,
      blockHeightTagEnabled,
      forYouIncludeFollows,
      forYouIncludeExtended,
      forYouIncludeFavorites,
      replyBotFilterEnabled,
      replyBotMaxSeconds,
      subscribedWordLists,
      mediaVolume,
      mediaMuted,
      wotMinVouches,
      wotAutoRefreshHours,
      wotUseNegentropy,
      wotEnable3rdHop,
      wotCollectiveMuteDownrank,
      wotCollectiveMuteThreshold,
      showListeningNowStrip,
      liveBarMode,
      liveBarPlacement,
      liveBarExpanded,
      feedViewMode,
      allowPublicNip50Search,
      autoVerifyNip05,
      notificationsGrouped:
        typeof parsed.notificationsGrouped === 'boolean'
          ? parsed.notificationsGrouped
          : defaults.notificationsGrouped,
      notificationsExpanded:
        typeof parsed.notificationsExpanded === 'boolean'
          ? parsed.notificationsExpanded
          : defaults.notificationsExpanded,
      nip85ProviderPubkey,
      nip85RelayUrl,
      nip85MinRank,
      privateMutedPubkeys: [],
      privateMutedHashtags: [],
      privateMutedWords: [],
      nwcUri: storedNwc.nwcUri,
      nwcRememberDevice: storedNwc.remember,
      swcUri: storedSwc.swcUri,
      swcRememberDevice: storedSwc.remember,
    }
    if (hadLegacyNwc) {
      const {
        nwcUri: _drop,
        nwcRememberDevice: _dropRem,
        privateMutedPubkeys: _p1,
        privateMutedHashtags: _p2,
        privateMutedWords: _p3,
        ...cleanSnap
      } = merged
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cleanSnap))
    }
    return merged
  } catch {
    return defaults
  }
}

function persist(state: SettingsState) {
  if (typeof localStorage === 'undefined') return
  const hasScopedAccount = Boolean(state.activeAccountPubkey && isValidHex64(state.activeAccountPubkey))
  if (hasScopedAccount) {
    saveAccountMutes(state.activeAccountPubkey, {
      pubkeys: state.mutedPubkeys,
      hashtags: state.mutedHashtags,
      words: state.mutedWords,
    })
  }
  const snap: PersistedSettings = {
    relays: state.relays,
    archivalRelay: state.archivalRelay,
    blossomServers: state.blossomServers,
    blossomCustomized: state.blossomCustomized,
    notePowEnabled: state.notePowEnabled,
    notePowBits: state.notePowBits,
    reactionPowEnabled: state.reactionPowEnabled,
    reactionPowBits: state.reactionPowBits,
    mutedPubkeys: hasScopedAccount ? [] : state.mutedPubkeys,
    mutedHashtags: hasScopedAccount ? [] : state.mutedHashtags,
    mutedWords: hasScopedAccount ? [] : state.mutedWords,
    dmAutoLoadMedia: state.dmAutoLoadMedia,
    asciiEmoticonsEnabled: state.asciiEmoticonsEnabled,
    defaultEmotePack: state.defaultEmotePack,
    emotePackStandardEnabled: state.emotePackStandardEnabled,
    emotePackFireWispEnabled: state.emotePackFireWispEnabled,
    emotePackUserNip30Enabled: state.emotePackUserNip30Enabled,
    composerSize: state.composerSize,
    externalZapWallet: state.externalZapWallet,
    preferredZapMethod: state.preferredZapMethod,
    preferredScrapMethod: state.preferredScrapMethod,
    clientTagEnabled: state.clientTagEnabled,
    blockHeightTagEnabled: state.blockHeightTagEnabled,
    outboxRoutingEnabled: state.outboxRoutingEnabled,
    spamFilterEnabled: state.spamFilterEnabled,
    replyBotFilterEnabled: state.replyBotFilterEnabled,
    replyBotMaxSeconds: state.replyBotMaxSeconds,
    subscribedWordLists: state.subscribedWordLists,
    hideRepliesInExplore: state.hideRepliesInExplore,
    requirePowInExplore: state.requirePowInExplore,
    showFireWispTab: state.showFireWispTab,
    showExtendedTab: state.showExtendedTab,
    showExploreTab: state.showExploreTab,
    showZappedTab: state.showZappedTab,
    forYouIncludeFollows: state.forYouIncludeFollows,
    forYouIncludeExtended: state.forYouIncludeExtended,
    forYouIncludeFavorites: state.forYouIncludeFavorites,
    forYouIncludeTopics: state.forYouIncludeTopics,
    forYouTopicOverrides: state.forYouTopicOverrides,
    forYouIncludeWotZapped: state.forYouIncludeWotZapped,
    forYouIncludeTrending: state.forYouIncludeTrending,
    showLiveNowBar: state.showLiveNowBar,
    liveBarMode: state.liveBarMode,
    liveBarPlacement: state.liveBarPlacement,
    liveBarExpanded: state.liveBarExpanded,
    feedViewMode: state.feedViewMode,
    showLiveZaps: state.showLiveZaps,
    pane3Widgets: state.pane3Widgets,
    showTopZappers: state.showTopZappers,
    showBlockClock: state.showBlockClock,
    showGlobalAudio: state.showGlobalAudio,
    showBookmarksNav: state.showBookmarksNav,
    sidebarFeedMode: state.sidebarFeedMode,
    pinnedListTabs: state.pinnedListTabs,
    feedDropdownListOverrides: state.feedDropdownListOverrides,
    hoverProfilePreview: state.hoverProfilePreview,
    hoverStreamPreview: state.hoverStreamPreview,
    inlineMediaPlayback: state.inlineMediaPlayback,
    strictRelayOnly: state.strictRelayOnly,
    allowPublicNip50Search: state.allowPublicNip50Search,
    autoVerifyNip05: state.autoVerifyNip05,
    mobileDataSaving: state.mobileDataSaving,
    mediaVolume: state.mediaVolume,
    mediaMuted: state.mediaMuted,
    wotMinVouches: state.wotMinVouches,
    wotAutoRefreshHours: state.wotAutoRefreshHours,
    wotFilterNotifications: state.wotFilterNotifications,
    notificationsGrouped: state.notificationsGrouped,
    notificationsExpanded: state.notificationsExpanded,
    wotFilterSearch: state.wotFilterSearch,
    wotFilterZapped: state.wotFilterZapped,
    wotFilterExplore: state.wotFilterExplore,
    wotPrioritizeReplies: state.wotPrioritizeReplies,
    wotUseNegentropy: state.wotUseNegentropy,
    wotEnable3rdHop: state.wotEnable3rdHop,
    wotCollectiveMuteDownrank: state.wotCollectiveMuteDownrank,
    wotCollectiveMuteThreshold: state.wotCollectiveMuteThreshold,
    showListeningNowStrip: state.showListeningNowStrip,
    nip85Enabled: state.nip85Enabled,
    nip85ProviderPubkey: state.nip85ProviderPubkey,
    nip85RelayUrl: state.nip85RelayUrl,
    nip85MinRank: state.nip85MinRank,
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snap))
  } catch {
    // ignore quota errors
  }
}

const initialAppearance = readStoredThemePreference()
const initial = {
  ...loadInitial(),
  activeAccountPubkey: null as string | null,
  themeId: initialAppearance.theme,
  themeMode: initialAppearance.mode,
  themeAccent: initialAppearance.accent,
  themeOledBlack: Boolean(initialAppearance.oledBlack),
  themeLightSurface: initialAppearance.lightSurface ?? 'white',
  themeFontScale: initialAppearance.fontScale ?? 'default',
  themeAvatarStyle: initialAppearance.avatarStyle ?? 'circle',
  themeLayoutMode: initialAppearance.layoutMode ?? 'two-column',
  themeFeedDensity: initialAppearance.feedDensity ?? 'full',
}

function buildAppearancePatch(next: ThemePreference) {
  return {
    themeId: next.theme,
    themeMode: next.mode,
    themeAccent: next.accent,
    themeOledBlack: Boolean(next.oledBlack),
    themeLightSurface: next.lightSurface ?? ('white' as LightSurface),
    themeFontScale: next.fontScale ?? ('default' as FontScale),
    themeAvatarStyle: next.avatarStyle ?? ('circle' as AvatarStyle),
    themeLayoutMode: next.layoutMode ?? ('two-column' as LayoutMode),
    themeFeedDensity: next.feedDensity ?? ('full' as FeedDensity),
  }
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  ...initial,

  setThemeId: (theme) => {
    const cur = get()
    const next = applyThemeToDocument(
      writeStoredThemePreference(
        normalizeThemePreference({
          theme,
          mode: cur.themeMode,
          accent: cur.themeAccent,
          oledBlack: cur.themeOledBlack,
          lightSurface: cur.themeLightSurface,
          fontScale: cur.themeFontScale,
          avatarStyle: cur.themeAvatarStyle,
          layoutMode: cur.themeLayoutMode,
          feedDensity: cur.themeFeedDensity,
        }),
      ),
    )
    set(buildAppearancePatch(next))
  },

  setThemeMode: (mode) => {
    const cur = get()
    const next = applyThemeToDocument(
      writeStoredThemePreference(
        normalizeThemePreference({
          theme: cur.themeId,
          mode,
          accent: cur.themeAccent,
          oledBlack: cur.themeOledBlack,
          lightSurface: cur.themeLightSurface,
          fontScale: cur.themeFontScale,
          avatarStyle: cur.themeAvatarStyle,
          layoutMode: cur.themeLayoutMode,
          feedDensity: cur.themeFeedDensity,
        }),
      ),
    )
    set(buildAppearancePatch(next))
  },

  setThemeAccent: (accent) => {
    const cur = get()
    const next = applyThemeToDocument(
      writeStoredThemePreference(
        normalizeThemePreference({
          theme: cur.themeId,
          mode: cur.themeMode,
          accent,
          oledBlack: cur.themeOledBlack,
          lightSurface: cur.themeLightSurface,
          fontScale: cur.themeFontScale,
          avatarStyle: cur.themeAvatarStyle,
          layoutMode: cur.themeLayoutMode,
          feedDensity: cur.themeFeedDensity,
        }),
      ),
    )
    set(buildAppearancePatch(next))
  },

  setThemeOledBlack: (oledBlack) => {
    const cur = get()
    const next = applyThemeToDocument(
      writeStoredThemePreference(
        normalizeThemePreference({
          theme: cur.themeId,
          mode: cur.themeMode,
          accent: cur.themeAccent,
          oledBlack,
          lightSurface: cur.themeLightSurface,
          fontScale: cur.themeFontScale,
          avatarStyle: cur.themeAvatarStyle,
          layoutMode: cur.themeLayoutMode,
          feedDensity: cur.themeFeedDensity,
        }),
      ),
    )
    set(buildAppearancePatch(next))
  },

  setThemeLightSurface: (lightSurface) => {
    const cur = get()
    const next = applyThemeToDocument(
      writeStoredThemePreference(
        normalizeThemePreference({
          theme: cur.themeId,
          mode: cur.themeMode,
          accent: cur.themeAccent,
          oledBlack: cur.themeOledBlack,
          lightSurface,
          fontScale: cur.themeFontScale,
          avatarStyle: cur.themeAvatarStyle,
          layoutMode: cur.themeLayoutMode,
          feedDensity: cur.themeFeedDensity,
        }),
      ),
    )
    set(buildAppearancePatch(next))
  },

  setThemeFontScale: (fontScale) => {
    const cur = get()
    const next = applyThemeToDocument(
      writeStoredThemePreference(
        normalizeThemePreference({
          theme: cur.themeId,
          mode: cur.themeMode,
          accent: cur.themeAccent,
          oledBlack: cur.themeOledBlack,
          lightSurface: cur.themeLightSurface,
          fontScale,
          avatarStyle: cur.themeAvatarStyle,
          layoutMode: cur.themeLayoutMode,
          feedDensity: cur.themeFeedDensity,
        }),
      ),
    )
    set(buildAppearancePatch(next))
  },

  setThemeAvatarStyle: (avatarStyle) => {
    const cur = get()
    const next = applyThemeToDocument(
      writeStoredThemePreference(
        normalizeThemePreference({
          theme: cur.themeId,
          mode: cur.themeMode,
          accent: cur.themeAccent,
          oledBlack: cur.themeOledBlack,
          lightSurface: cur.themeLightSurface,
          fontScale: cur.themeFontScale,
          avatarStyle,
          layoutMode: cur.themeLayoutMode,
          feedDensity: cur.themeFeedDensity,
        }),
      ),
    )
    set(buildAppearancePatch(next))
  },

  setThemeLayoutMode: (layoutMode) => {
    const cur = get()
    const next = applyThemeToDocument(
      writeStoredThemePreference(
        normalizeThemePreference({
          theme: cur.themeId,
          mode: cur.themeMode,
          accent: cur.themeAccent,
          oledBlack: cur.themeOledBlack,
          lightSurface: cur.themeLightSurface,
          fontScale: cur.themeFontScale,
          avatarStyle: cur.themeAvatarStyle,
          layoutMode,
          feedDensity: cur.themeFeedDensity,
        }),
      ),
    )
    set(buildAppearancePatch(next))
  },

  setThemeFeedDensity: (feedDensity) => {
    const cur = get()
    const next = applyThemeToDocument(
      writeStoredThemePreference(
        normalizeThemePreference({
          theme: cur.themeId,
          mode: cur.themeMode,
          accent: cur.themeAccent,
          oledBlack: cur.themeOledBlack,
          lightSurface: cur.themeLightSurface,
          fontScale: cur.themeFontScale,
          avatarStyle: cur.themeAvatarStyle,
          layoutMode: cur.themeLayoutMode,
          feedDensity,
        }),
      ),
    )
    set(buildAppearancePatch(next))
  },

  resetAppearance: () => {
    const next = applyThemeToDocument(writeStoredThemePreference(DEFAULT_THEME_PREF))
    set(buildAppearancePatch(next))
  },

  syncAppearanceFromStorage: (pref) => {
    const normalized = normalizeThemePreference(pref)
    set(buildAppearancePatch(normalized))
  },

  switchSettingsAccount: (nextPubkey) => {
    const cleanNext = nextPubkey?.trim().toLowerCase()
    const targetPk = cleanNext && isValidHex64(cleanNext) ? cleanNext : null
    const prevPk = get().activeAccountPubkey
    if (prevPk) {
      saveAccountRelays(prevPk, get().relays)
      saveAccountArchivalRelay(prevPk, get().archivalRelay)
      saveAccountMutes(prevPk, {
        pubkeys: get().mutedPubkeys,
        hashtags: get().mutedHashtags,
        words: get().mutedWords,
      })
    }
    const nextNwc = loadStoredNwc(targetPk)
    const nextSwc = loadStoredSwc(targetPk)
    let nextRelays: RelayEntry[] = DEFAULT_RELAYS.map((r) => ({ ...r }))
    if (targetPk) {
      const saved = sanitizeStoredRelayEntries(loadAllAccountRelays()[targetPk])
      if (saved) nextRelays = saved
    }
    const savedArchival = targetPk ? loadAllAccountArchivalRelays()[targetPk] : ''
    const nextArchivalRelay = savedArchival ? (sanitizeRelayUrl(savedArchival) ?? '') : ''
    const savedMutes = targetPk ? loadAllAccountMutes()[targetPk] : undefined
    set({
      activeAccountPubkey: targetPk,
      mutedPubkeys: savedMutes?.pubkeys ?? [],
      mutedHashtags: savedMutes?.hashtags ?? [],
      mutedWords: savedMutes?.words ?? [],
      privateMutedPubkeys: [],
      privateMutedHashtags: [],
      privateMutedWords: [],
      nwcUri: nextNwc.nwcUri,
      nwcRememberDevice: nextNwc.remember,
      swcUri: nextSwc.swcUri,
      swcRememberDevice: nextSwc.remember,
      relays: nextRelays,
      archivalRelay: nextArchivalRelay,
    })
  },

  clearAccountNwc: (pubkey) => {
    const targetPk = pubkey !== undefined ? pubkey : get().activeAccountPubkey
    saveStoredNwc('', true, targetPk)
    if (targetPk) saveStoredNwc('', true, null)
    set({ nwcUri: '' })
  },

  clearAccountSwc: (pubkey) => {
    const targetPk = pubkey !== undefined ? pubkey : get().activeAccountPubkey
    saveStoredSwc('', true, targetPk)
    if (targetPk) saveStoredSwc('', true, null)
    set({ swcUri: '' })
  },

  removeAccountSettings: (pubkey) => {
    const cleanPk = pubkey.trim().toLowerCase()
    if (!isValidHex64(cleanPk)) return
    deleteAccountRelays(cleanPk)
    deleteAccountArchivalRelay(cleanPk)
    deleteAccountMutes(cleanPk)
    get().clearAccountNwc(cleanPk)
    get().clearAccountSwc(cleanPk)
  },

  clearAllAccountSettings: () => {
    const prefix = `${NWC_STORAGE_KEY}:`
    const swcPrefix = `${SWC_STORAGE_KEY}:`
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(ACCOUNT_RELAYS_KEY)
        localStorage.removeItem(ACCOUNT_ARCHIVAL_RELAY_KEY)
        localStorage.removeItem(ACCOUNT_MUTES_KEY)
        localStorage.removeItem(NWC_STORAGE_KEY)
        localStorage.removeItem(SWC_STORAGE_KEY)
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i)
          if (k && (k.startsWith(prefix) || k.startsWith(swcPrefix))) localStorage.removeItem(k)
        }
      }
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(NWC_STORAGE_KEY)
        sessionStorage.removeItem(SWC_STORAGE_KEY)
        for (let i = sessionStorage.length - 1; i >= 0; i--) {
          const k = sessionStorage.key(i)
          if (k && (k.startsWith(prefix) || k.startsWith(swcPrefix))) sessionStorage.removeItem(k)
        }
      }
    } catch {
      // ignore storage errors
    }
    set({
      activeAccountPubkey: null,
      relays: DEFAULT_RELAYS.map((r) => ({ ...r })),
      blossomServers: [...DEFAULT_BLOSSOM_SERVERS],
      blossomCustomized: false,
      mutedPubkeys: [],
      mutedHashtags: [],
      mutedWords: [],
      privateMutedPubkeys: [],
      privateMutedHashtags: [],
      privateMutedWords: [],
      subscribedWordLists: [],
      pinnedListTabs: [],
      feedDropdownListOverrides: {},
      nip85Enabled: false,
      nip85ProviderPubkey: '',
      nip85RelayUrl: '',
      nwcUri: '',
      swcUri: '',
      archivalRelay: '',
    })
    persist(get())
  },

  addRelay: (rawUrl) => {
    const url = sanitizeRelayUrl(rawUrl)
    if (!url) return false
    const existing = get().relays
    if (existing.some((r) => r.url === url)) return false
    const nextRelays = [...existing, { url, read: true, write: true }]
    set({ relays: nextRelays })
    saveAccountRelays(get().activeAccountPubkey, nextRelays)
    persist(get())
    return true
  },

  removeRelay: (url) => {
    const nextRelays = get().relays.filter((r) => r.url !== url)
    set({ relays: nextRelays })
    saveAccountRelays(get().activeAccountPubkey, nextRelays)
    persist(get())
  },

  toggleRelayMode: (url, field) => {
    const nextRelays = get().relays.map((r) =>
      r.url === url ? { ...r, [field]: !r[field] } : r,
    )
    set({ relays: nextRelays })
    saveAccountRelays(get().activeAccountPubkey, nextRelays)
    persist(get())
  },

  importRelays: (entries) => {
    const current = get().relays
    const map = new Map<string, RelayEntry>()
    for (const r of current) map.set(r.url, { ...r })
    let added = 0
    for (const raw of entries) {
      const url = sanitizeRelayUrl(raw.url)
      if (!url) continue
      const existing = map.get(url)
      if (existing) {
        existing.read = existing.read || raw.read
        existing.write = existing.write || raw.write
      } else {
        map.set(url, { url, read: raw.read, write: raw.write })
        added++
      }
    }
    const nextRelays = [...map.values()]
    set({ relays: nextRelays })
    saveAccountRelays(get().activeAccountPubkey, nextRelays)
    persist(get())
    return added
  },

  resetRelays: () => {
    set({ relays: DEFAULT_RELAYS })
    saveAccountRelays(get().activeAccountPubkey, DEFAULT_RELAYS)
    persist(get())
  },

  setArchivalRelay: (rawUrl) => {
    const trimmed = rawUrl.trim()
    if (!trimmed) {
      set({ archivalRelay: '' })
      saveAccountArchivalRelay(get().activeAccountPubkey, '')
      persist(get())
      return true
    }
    const clean = sanitizeRelayUrl(trimmed)
    if (!clean) return false
    set({ archivalRelay: clean })
    saveAccountArchivalRelay(get().activeAccountPubkey, clean)
    persist(get())
    return true
  },

  addBlossomServer: (rawUrl) => {
    const url = sanitizeBlossomUrl(rawUrl)
    if (!url) return false
    const existing = get().blossomServers
    if (existing.includes(url)) return false
    set({ blossomServers: [url, ...existing], blossomCustomized: true })
    persist(get())
    return true
  },

  removeBlossomServer: (url) => {
    set((s) => ({
      blossomServers: s.blossomServers.filter((u) => u !== url),
      blossomCustomized: true,
    }))
    persist(get())
  },

  setPrimaryBlossomServer: (rawUrl) => {
    const url = sanitizeBlossomUrl(rawUrl)
    if (!url) return
    set((s) => ({
      blossomServers: [url, ...s.blossomServers.filter((u) => u !== url)],
      blossomCustomized: true,
    }))
    persist(get())
  },

  mergeRemoteBlossomServers: (servers) => {
    const cleaned = [
      ...new Set(
        servers
          .map((u) => sanitizeBlossomUrl(u))
          .filter((u): u is string => Boolean(u)),
      ),
    ]
    if (cleaned.length === 0) return
    set((s) => {
      if (!s.blossomCustomized) {
        // Adopt the user's published BUD-03 server priority order before local fallbacks
        const rest = s.blossomServers.filter((u) => !cleaned.includes(u))
        return { blossomServers: [...cleaned, ...rest] }
      }
      // User locally customized primary server — append any unseen remote servers without overriding primary
      const unseen = cleaned.filter((u) => !s.blossomServers.includes(u))
      if (unseen.length === 0) return s
      return {
        blossomServers: [...s.blossomServers, ...unseen],
      }
    })
    persist(get())
  },

  setNotePowEnabled: (notePowEnabled) => {
    set({ notePowEnabled })
    persist(get())
  },
  setNotePowBits: (bits) => {
    set({ notePowBits: Math.min(24, Math.max(8, Math.round(bits))) })
    persist(get())
  },
  setReactionPowEnabled: (reactionPowEnabled) => {
    set({ reactionPowEnabled })
    persist(get())
  },
  setReactionPowBits: (bits) => {
    set({ reactionPowBits: Math.min(24, Math.max(8, Math.round(bits))) })
    persist(get())
  },

  mutePubkey: (pubkey) => {
    const clean = pubkey.toLowerCase()
    set((s) => ({
      mutedPubkeys: s.mutedPubkeys.includes(clean)
        ? s.mutedPubkeys
        : [...s.mutedPubkeys, clean],
    }))
    persist(get())
  },
  unmutePubkey: (pubkey) => {
    const clean = pubkey.toLowerCase()
    set((s) => ({
      mutedPubkeys: s.mutedPubkeys.filter((p) => p !== clean),
      privateMutedPubkeys: s.privateMutedPubkeys.filter((p) => p !== clean),
    }))
    persist(get())
  },

  muteHashtag: (tag) => {
    const clean = tag.trim().toLowerCase().replace(/^#/, '')
    if (!clean) return
    set((s) => ({
      mutedHashtags: s.mutedHashtags.includes(clean)
        ? s.mutedHashtags
        : [...s.mutedHashtags, clean],
    }))
    persist(get())
  },
  unmuteHashtag: (tag) => {
    const clean = tag.trim().toLowerCase().replace(/^#/, '')
    set((s) => ({
      mutedHashtags: s.mutedHashtags.filter((t) => t !== clean),
      privateMutedHashtags: s.privateMutedHashtags.filter((t) => t !== clean),
    }))
    persist(get())
  },
  addMutedWord: (word) => {
    const clean = word.trim().toLowerCase()
    if (clean.length < 2) return
    set((s) => ({
      mutedWords: s.mutedWords.includes(clean)
        ? s.mutedWords
        : [...s.mutedWords, clean],
    }))
    persist(get())
  },
  removeMutedWord: (word) => {
    const clean = word.trim().toLowerCase()
    set((s) => ({
      mutedWords: s.mutedWords.filter((w) => w !== clean),
      privateMutedWords: s.privateMutedWords.filter((w) => w !== clean),
    }))
    persist(get())
  },
  mergeRemoteMutes: ({ pubkeys = [], hashtags = [], words = [] }) => {
    set((s) => ({
      mutedPubkeys: [
        ...new Set([...s.mutedPubkeys, ...pubkeys.map((p) => p.toLowerCase()).filter(Boolean)]),
      ],
      mutedHashtags: [
        ...new Set([
          ...s.mutedHashtags,
          ...hashtags.map((t) => t.trim().toLowerCase().replace(/^#/, '')).filter(Boolean),
        ]),
      ],
      mutedWords: [
        ...new Set([
          ...s.mutedWords,
          ...words.map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 2),
        ]),
      ],
    }))
    persist(get())
  },
  mergePrivateMutes: ({ pubkeys = [], hashtags = [], words = [] }) => {
    // SECURITY: Decrypted NIP-44 private mutes stay strictly in RAM — never persisted to localStorage.
    set((s) => ({
      privateMutedPubkeys: [
        ...new Set([
          ...s.privateMutedPubkeys,
          ...pubkeys.map((p) => p.toLowerCase()).filter(Boolean),
        ]),
      ],
      privateMutedHashtags: [
        ...new Set([
          ...s.privateMutedHashtags,
          ...hashtags.map((t) => t.trim().toLowerCase().replace(/^#/, '')).filter(Boolean),
        ]),
      ],
      privateMutedWords: [
        ...new Set([
          ...s.privateMutedWords,
          ...words.map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 2),
        ]),
      ],
    }))
  },
  setPrivateMutes: ({ pubkeys, hashtags, words }) => {
    // SECURITY: Replaces RAM-only snapshot from authoritative decrypted Nostr kind-10000.
    set({
      privateMutedPubkeys: [...new Set(pubkeys.map((p) => p.toLowerCase()).filter(Boolean))],
      privateMutedHashtags: [
        ...new Set(hashtags.map((t) => t.trim().toLowerCase().replace(/^#+/, '')).filter(Boolean)),
      ],
      privateMutedWords: [
        ...new Set(words.map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 2)),
      ],
    })
  },
  addPrivateMute: (type, value) => {
    // Optimistically hide in RAM while Nostr kind-10000 publish completes (never written to localStorage).
    if (type === 'p') {
      const clean = value.trim().toLowerCase()
      if (!clean) return
      set((s) => ({
        privateMutedPubkeys: s.privateMutedPubkeys.includes(clean)
          ? s.privateMutedPubkeys
          : [...s.privateMutedPubkeys, clean],
      }))
    } else if (type === 't') {
      const clean = value.trim().toLowerCase().replace(/^#+/, '')
      if (!clean) return
      set((s) => ({
        privateMutedHashtags: s.privateMutedHashtags.includes(clean)
          ? s.privateMutedHashtags
          : [...s.privateMutedHashtags, clean],
      }))
    } else {
      const clean = value.trim().toLowerCase()
      if (clean.length < 2) return
      set((s) => ({
        privateMutedWords: s.privateMutedWords.includes(clean)
          ? s.privateMutedWords
          : [...s.privateMutedWords, clean],
      }))
    }
  },
  removeLocalMutes: ({ pubkeys = [], hashtags = [], words = [] }) => {
    const pkSet = new Set(pubkeys.map((p) => p.toLowerCase()))
    const tagSet = new Set(hashtags.map((t) => t.trim().toLowerCase().replace(/^#+/, '')))
    const wordSet = new Set(words.map((w) => w.trim().toLowerCase()))
    set((s) => ({
      mutedPubkeys: pkSet.size > 0 ? s.mutedPubkeys.filter((p) => !pkSet.has(p)) : s.mutedPubkeys,
      mutedHashtags:
        tagSet.size > 0 ? s.mutedHashtags.filter((t) => !tagSet.has(t)) : s.mutedHashtags,
      mutedWords: wordSet.size > 0 ? s.mutedWords.filter((w) => !wordSet.has(w)) : s.mutedWords,
    }))
    persist(get())
  },
  clearPrivateSessionMutes: () => {
    set({
      privateMutedPubkeys: [],
      privateMutedHashtags: [],
      privateMutedWords: [],
    })
  },

  setDmAutoLoadMedia: (dmAutoLoadMedia) => {
    set({ dmAutoLoadMedia })
    persist(get())
  },
  setAsciiEmoticonsEnabled: (asciiEmoticonsEnabled) => {
    set({ asciiEmoticonsEnabled })
    persist(get())
  },
  setDefaultEmotePack: (defaultEmotePack) => {
    if (!isValidEmotePackDefault(defaultEmotePack)) return
    set({ defaultEmotePack })
    persist(get())
  },
  setEmotePackStandardEnabled: (enabled) => {
    const cur = get()
    if (!enabled && !cur.emotePackFireWispEnabled) return
    set({ emotePackStandardEnabled: enabled })
    persist(get())
  },
  setEmotePackFireWispEnabled: (enabled) => {
    const cur = get()
    if (!enabled && !cur.emotePackStandardEnabled) return
    set({ emotePackFireWispEnabled: enabled })
    persist(get())
  },
  setEmotePackUserNip30Enabled: (emotePackUserNip30Enabled) => {
    set({ emotePackUserNip30Enabled })
    persist(get())
  },
  setComposerSize: (rawSize) => {
    if (rawSize !== 'default' && rawSize !== 'md' && rawSize !== 'lg') return
    set({ composerSize: rawSize })
    persist(get())
  },
  setExternalZapWallet: (externalZapWallet) => {
    if (!isValidExternalZapWalletId(externalZapWallet)) return
    set({ externalZapWallet })
    persist(get())
  },
  setPreferredZapMethod: (preferredZapMethod) => {
    if (!isValidPreferredZapMethod(preferredZapMethod)) return
    set({ preferredZapMethod })
    persist(get())
  },
  setPreferredScrapMethod: (preferredScrapMethod) => {
    if (!isValidPreferredScrapMethod(preferredScrapMethod)) return
    set({ preferredScrapMethod })
    persist(get())
  },
  setClientTagEnabled: (clientTagEnabled) => {
    set({ clientTagEnabled })
    persist(get())
  },
  setBlockHeightTagEnabled: (blockHeightTagEnabled) => {
    set({ blockHeightTagEnabled })
    persist(get())
  },
  setOutboxRoutingEnabled: (outboxRoutingEnabled) => {
    set({ outboxRoutingEnabled })
    persist(get())
  },
  setSpamFilterEnabled: (spamFilterEnabled) => {
    set({ spamFilterEnabled })
    persist(get())
  },
  setReplyBotFilterEnabled: (replyBotFilterEnabled) => {
    set({ replyBotFilterEnabled })
    persist(get())
  },
  setReplyBotMaxSeconds: (seconds) => {
    const clean = Number.isFinite(seconds)
      ? Math.min(MAX_REPLY_BOT_SECONDS, Math.max(0, Math.round(seconds)))
      : DEFAULT_REPLY_BOT_MAX_SECONDS
    set({ replyBotMaxSeconds: clean })
    persist(get())
  },
  upsertSubscribedWordList: (list) => {
    set((s) => {
      const rest = s.subscribedWordLists.filter((l) => l.coordinate !== list.coordinate)
      return {
        subscribedWordLists: [list, ...rest].slice(0, MAX_SUBSCRIBED_WORD_LISTS),
      }
    })
    persist(get())
  },
  removeSubscribedWordList: (coordinate) => {
    set((s) => ({
      subscribedWordLists: s.subscribedWordLists.filter((l) => l.coordinate !== coordinate),
    }))
    persist(get())
  },
  setHideRepliesInExplore: (hideRepliesInExplore) => {
    set({ hideRepliesInExplore })
    persist(get())
  },
  setRequirePowInExplore: (requirePowInExplore) => {
    set({ requirePowInExplore })
    persist(get())
  },
  setShowFireWispTab: (showFireWispTab) => {
    set({ showFireWispTab })
    persist(get())
  },
  setShowExtendedTab: (showExtendedTab) => {
    set({ showExtendedTab })
    persist(get())
  },
  setShowExploreTab: (showExploreTab) => {
    set({ showExploreTab })
    persist(get())
  },
  setShowZappedTab: (showZappedTab) => {
    set({ showZappedTab })
    persist(get())
  },
  setForYouIncludeFollows: (forYouIncludeFollows) => {
    set({ forYouIncludeFollows })
    persist(get())
  },
  setForYouIncludeExtended: (forYouIncludeExtended) => {
    set({ forYouIncludeExtended })
    persist(get())
  },
  setForYouIncludeFavorites: (forYouIncludeFavorites) => {
    set({ forYouIncludeFavorites })
    persist(get())
  },
  setForYouTopicOverride: (tag, enabled) => {
    const key = tag.trim().toLowerCase()
    if (!key) return
    set((s) => {
      const next = { ...s.forYouTopicOverrides }
      if (enabled) delete next[key]
      else next[key] = false
      return { forYouTopicOverrides: next }
    })
    persist(get())
  },
  setForYouIncludeTopics: (forYouIncludeTopics) => {
    set({ forYouIncludeTopics })
    persist(get())
  },
  setForYouIncludeWotZapped: (forYouIncludeWotZapped) => {
    set({ forYouIncludeWotZapped })
    persist(get())
  },
  setForYouIncludeTrending: (forYouIncludeTrending) => {
    set({ forYouIncludeTrending })
    persist(get())
  },
  setWotMinVouches: (vouches) => {
    set({ wotMinVouches: Math.min(10, Math.max(1, Math.round(vouches))) })
    persist(get())
  },
  setWotAutoRefreshHours: (hours) => {
    const clean = hours === 0 || hours === 12 || hours === 24 || hours === 72 ? hours : 24
    set({ wotAutoRefreshHours: clean })
    persist(get())
  },
  setWotFilterNotifications: (wotFilterNotifications) => {
    set({ wotFilterNotifications })
    persist(get())
  },
  setNotificationsGrouped: (notificationsGrouped) => {
    set({ notificationsGrouped })
    persist(get())
  },
  setNotificationsExpanded: (notificationsExpanded) => {
    set({ notificationsExpanded })
    persist(get())
  },
  setWotFilterSearch: (wotFilterSearch) => {
    set({ wotFilterSearch })
    persist(get())
  },
  setWotFilterZapped: (wotFilterZapped) => {
    set({ wotFilterZapped })
    persist(get())
  },
  setWotFilterExplore: (wotFilterExplore) => {
    set({ wotFilterExplore })
    persist(get())
  },
  setWotPrioritizeReplies: (wotPrioritizeReplies) => {
    set({ wotPrioritizeReplies })
    persist(get())
  },
  setWotUseNegentropy: (wotUseNegentropy) => {
    set({ wotUseNegentropy })
    persist(get())
  },
  setWotEnable3rdHop: (wotEnable3rdHop) => {
    set({ wotEnable3rdHop })
    persist(get())
  },
  setWotCollectiveMuteDownrank: (wotCollectiveMuteDownrank) => {
    set({ wotCollectiveMuteDownrank })
    persist(get())
  },
  setWotCollectiveMuteThreshold: (threshold) => {
    set({ wotCollectiveMuteThreshold: Math.min(10, Math.max(2, Math.round(threshold))) })
    persist(get())
  },
  setShowListeningNowStrip: (showListeningNowStrip) => {
    set({ showListeningNowStrip })
    persist(get())
  },
  setNip85Enabled: (nip85Enabled) => {
    set({ nip85Enabled })
    persist(get())
  },
  setNip85ProviderPubkey: (raw) => {
    const normalized = normalizeProviderPubkey(raw)
    if (normalized === null) return false
    set({ nip85ProviderPubkey: normalized })
    persist(get())
    return true
  },
  setNip85RelayUrl: (raw) => {
    const trimmed = raw.trim()
    if (!trimmed) {
      set({ nip85RelayUrl: '' })
      persist(get())
      return true
    }
    const clean = sanitizeRelayUrl(trimmed)
    if (!clean) return false
    set({ nip85RelayUrl: clean })
    persist(get())
    return true
  },
  setNip85MinRank: (rank) => {
    set({ nip85MinRank: Math.min(100, Math.max(1, Math.round(rank))) })
    persist(get())
  },
  setShowLiveNowBar: (showLiveNowBar) => {
    set({ showLiveNowBar })
    persist(get())
  },
  setLiveBarMode: (liveBarMode) => {
    if (liveBarMode !== 'expanded' && liveBarMode !== 'compact' && liveBarMode !== 'minimal') return
    set({ liveBarMode, liveBarExpanded: liveBarMode === 'expanded' })
    persist(get())
  },
  cycleLiveBarMode: () => {
    const next = nextLiveBarMode(get().liveBarMode)
    set({ liveBarMode: next, liveBarExpanded: next === 'expanded' })
    persist(get())
  },
  setLiveBarPlacement: (liveBarPlacement) => {
    if (liveBarPlacement !== 'feed' && liveBarPlacement !== 'sidebar') return
    set({ liveBarPlacement })
    persist(get())
  },
  toggleLiveBarPlacement: () => {
    const next: LiveBarPlacement = get().liveBarPlacement === 'sidebar' ? 'feed' : 'sidebar'
    set({ liveBarPlacement: next })
    persist(get())
  },
  setLiveBarExpanded: (liveBarExpanded) => {
    set({ liveBarExpanded, liveBarMode: liveBarExpanded ? 'expanded' : 'compact' })
    persist(get())
  },
  setFeedViewMode: (feedViewMode) => {
    if (feedViewMode !== 'list' && feedViewMode !== 'grid' && feedViewMode !== 'masonry') return
    set({ feedViewMode })
    persist(get())
  },
  setShowLiveZaps: (showLiveZaps) => {
    const cur = get().pane3Widgets
    const nextWidgets: Pane3WidgetId[] = showLiveZaps
      ? cur.includes('live-zaps')
        ? cur
        : cur[0] === 'hot-posts'
          ? ['hot-posts', 'live-zaps', ...cur.slice(1)]
          : ['live-zaps', ...cur]
      : cur.filter((id) => id !== 'live-zaps')
    const clean = sanitizePane3Widgets(nextWidgets)
    set({ showLiveZaps: clean.includes('live-zaps'), pane3Widgets: clean })
    persist(get())
  },
  setPane3Widgets: (ids) => {
    const clean = sanitizePane3Widgets(ids)
    set({ pane3Widgets: clean, showLiveZaps: clean.includes('live-zaps') })
    persist(get())
  },
  togglePane3Widget: (id) => {
    if (!isPane3WidgetId(id)) return
    const cur = get().pane3Widgets
    const next = sanitizePane3Widgets(cur.includes(id) ? cur.filter((w) => w !== id) : [...cur, id])
    set({ pane3Widgets: next, showLiveZaps: next.includes('live-zaps') })
    persist(get())
  },
  movePane3Widget: (id, delta) => {
    const cur = [...get().pane3Widgets]
    const idx = cur.indexOf(id)
    const to = idx + delta
    if (idx < 0 || to < 0 || to >= cur.length) return
    const tmp = cur[idx]
    cur[idx] = cur[to]
    cur[to] = tmp
    set({ pane3Widgets: cur })
    persist(get())
  },
  setShowTopZappers: (showTopZappers) => {
    set({ showTopZappers })
    persist(get())
  },
  setShowBlockClock: (showBlockClock) => {
    set({ showBlockClock })
    persist(get())
  },
  setShowGlobalAudio: (showGlobalAudio) => {
    set({ showGlobalAudio })
    persist(get())
  },
  setShowBookmarksNav: (showBookmarksNav) => {
    set({ showBookmarksNav })
    persist(get())
  },
  setSidebarFeedMode: (sidebarFeedMode) => {
    if (!isValidSidebarFeedMode(sidebarFeedMode)) return
    set({ sidebarFeedMode })
    persist(get())
  },
  togglePinnedListTab: (rawDTag) => {
    const clean = rawDTag.trim()
    if (!isValidPinnedTabKey(clean)) return
    const cur = get().pinnedListTabs
    const next = cur.includes(clean)
      ? cur.filter((d) => d !== clean)
      : [...cur, clean].slice(0, 12)
    set({ pinnedListTabs: next })
    persist(get())
  },
  unpinListTab: (rawDTag) => {
    const clean = rawDTag.trim()
    if (!clean) return
    const cur = get().pinnedListTabs
    if (!cur.includes(clean)) return
    set({ pinnedListTabs: cur.filter((d) => d !== clean) })
    persist(get())
  },
  setFeedDropdownListVisible: (rawKey, visible) => {
    const clean = rawKey.trim()
    if (!clean) return
    const next = { ...get().feedDropdownListOverrides, [clean]: visible }
    set({ feedDropdownListOverrides: next })
    persist(get())
  },
  toggleFeedDropdownListVisible: (rawKey, dTag, name) => {
    const clean = rawKey.trim()
    if (!clean) return
    const cur = get().feedDropdownListOverrides
    const currentlyShown = isListShownInFeedDropdown(clean, dTag, name, cur)
    const next = { ...cur, [clean]: !currentlyShown }
    set({ feedDropdownListOverrides: next })
    persist(get())
  },
  setHoverProfilePreview: (hoverProfilePreview) => {
    set({ hoverProfilePreview })
    persist(get())
  },
  setHoverStreamPreview: (hoverStreamPreview) => {
    set({ hoverStreamPreview })
    persist(get())
  },
  setInlineMediaPlayback: (inlineMediaPlayback) => {
    set({ inlineMediaPlayback })
    persist(get())
  },
  setStrictRelayOnly: (strictRelayOnly) => {
    set({ strictRelayOnly })
    persist(get())
  },
  setAllowPublicNip50Search: (allowPublicNip50Search) => {
    set({ allowPublicNip50Search })
    persist(get())
  },
  setAutoVerifyNip05: (autoVerifyNip05) => {
    set({ autoVerifyNip05 })
    persist(get())
  },
  setMobileDataSaving: (mobileDataSaving) => {
    set({ mobileDataSaving })
    persist(get())
  },
  setMediaVolume: (rawVolume) => {
    const mediaVolume = Number.isFinite(rawVolume)
      ? Math.round(Math.min(2, Math.max(0, rawVolume)) * 100) / 100
      : 0.85
    set({ mediaVolume })
    persist(get())
  },
  setMediaMuted: (mediaMuted) => {
    set({ mediaMuted })
    persist(get())
  },
  setNwcUri: (nwcUri, remember) => {
    const clean = nwcUri.trim()
    // Audit run-2 batch E (lb12.setnwcuri-unvalidated-store-api): validate at the store boundary.
    if (clean && !isValidNwcUriShape(clean)) return false
    const shouldRemember = remember !== undefined ? remember : get().nwcRememberDevice
    const saved = saveStoredNwc(clean, shouldRemember, get().activeAccountPubkey)
    set({ nwcUri: clean, nwcRememberDevice: shouldRemember })
    return saved
  },
  setNwcRememberDevice: (remember) => {
    const currentUri = get().nwcUri
    if (currentUri) {
      saveStoredNwc(currentUri, remember, get().activeAccountPubkey)
    }
    set({ nwcRememberDevice: remember })
  },
  setSwcUri: (swcUri, remember) => {
    const clean = swcUri.trim()
    // Audit run-2 batch E: SWC URIs are validated with the strict SWC/SSRF parser (wss public
    // relays only), not the lenient Lightning NWC parser.
    if (clean && !isValidSwcUriShape(clean)) return false
    const shouldRemember = remember !== undefined ? remember : get().swcRememberDevice
    const saved = saveStoredSwc(clean, shouldRemember, get().activeAccountPubkey)
    set({ swcUri: clean, swcRememberDevice: shouldRemember })
    return saved
  },
  setSwcRememberDevice: (remember) => {
    const currentUri = get().swcUri
    if (currentUri) {
      saveStoredSwc(currentUri, remember, get().activeAccountPubkey)
    }
    set({ swcRememberDevice: remember })
  },

  getReadRelays: () => get().relays.filter((r) => r.read).map((r) => r.url),
  getWriteRelays: () => get().relays.filter((r) => r.write).map((r) => r.url),
}))

/**
 * Enabled For You topic tags: followed hashtags minus muted hashtags (public + private mutes)
 * and minus per-hashtag overrides the user switched off (forYouTopicOverrides[tag] === false).
 * Default: a followed hashtag is ON unless muted or explicitly disabled.
 */
export function selectEnabledForYouTopicTags(followedHashtags: readonly string[]): string[] {
  const s = useSettingsStore.getState()
  const muted = new Set(
    [...s.mutedHashtags, ...s.privateMutedHashtags]
      .map((t) => String(t || '').trim().toLowerCase())
      .filter(Boolean),
  )
  const out: string[] = []
  for (const raw of followedHashtags) {
    const tag = String(raw || '').trim().toLowerCase()
    if (!tag || muted.has(tag)) continue
    if (s.forYouTopicOverrides[tag] === false) continue
    if (!out.includes(tag)) out.push(tag)
  }
  return out
}
