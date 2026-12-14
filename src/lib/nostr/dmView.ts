import * as nip19 from 'nostr-tools/nip19'
import { verifyEvent, type Event } from 'nostr-tools/pure'
import { isValidHex64, sanitizePublicRelayUrl } from '../sanitize'
import {
  isValidDmConversationKey,
  KIND_DM_FILE,
  KIND_DM_RELAYS,
  parseDmRoomKey,
  type DecryptedDm,
} from './nip17'
import { classifySafeEncryptedPreview } from './nip17File'
import { evaluateWotStatus, type WotEntry } from './wot'

export type DmTrustBucket = 'inbox' | 'wot' | 'requests'

export interface ChatMetaState {
  lastReadByPeer: Record<string, number>
  acceptedPeers: string[]
  hiddenBeforeByPeer?: Record<string, number>
}

export interface ChatPrefsState {
  pinnedThreads: string[]
  mutedThreads: string[]
}

const CHAT_META_KEY_PREFIX = 'firewisp_chat_meta_v1:'
const CHAT_PREFS_KEY_PREFIX = 'firewisp_chat_prefs_v1:'
const MAX_ACCEPTED_PEERS = 500
const MAX_TRACKED_READ_PEERS = 500
const MAX_PINNED_THREADS = 200
const MAX_MUTED_THREADS = 500

export interface DmConversation {
  peerPubkey: string
  messages: DecryptedDm[]
  lastMessage: DecryptedDm
  latestAt: number
  isGroup?: boolean
  participants?: string[]
  subject?: string
}

/**
 * Groups decrypted NIP-17 DMs by conversation key (64-hex peer or canonical `room:...` group),
 * skipping muted peers/senders, sorting messages chronologically within each thread and
 * conversations newest-first.
 */
export function groupDmConversations(
  dms: readonly DecryptedDm[],
  mutedPubkeys: ReadonlySet<string>,
  hiddenBeforeByPeer?: Readonly<Record<string, number>>,
): DmConversation[] {
  const normalizedMuted = new Set<string>()
  for (const pk of mutedPubkeys) {
    if (pk) normalizedMuted.add(pk.toLowerCase())
  }

  const byPeer = new Map<string, DecryptedDm[]>()
  for (const dm of dms) {
    const rawPeer = dm.peerPubkey.trim().toLowerCase()
    const roomParts = parseDmRoomKey(rawPeer)
    const cleanPeer = roomParts ? `room:${roomParts.join(',')}` : rawPeer
    if (!isValidDmConversationKey(cleanPeer)) continue
    if (!roomParts && normalizedMuted.has(cleanPeer)) continue
    if (roomParts && normalizedMuted.has(dm.senderPubkey.toLowerCase())) continue
    const hiddenBefore = hiddenBeforeByPeer?.[cleanPeer] ?? 0
    if (hiddenBefore > 0 && dm.createdAt <= hiddenBefore) continue

    const list = byPeer.get(cleanPeer)
    if (list) {
      list.push(dm)
    } else {
      byPeer.set(cleanPeer, [dm])
    }
  }

  const conversations: DmConversation[] = []
  for (const [peerPubkey, messages] of byPeer.entries()) {
    const sorted = [...messages].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    )
    const lastMessage = sorted[sorted.length - 1]
    const roomParts = parseDmRoomKey(peerPubkey)
    let subject: string | undefined
    if (roomParts) {
      for (let i = sorted.length - 1; i >= 0; i--) {
        if (sorted[i].subject?.trim()) {
          subject = sorted[i].subject!.trim()
          break
        }
      }
    }
    conversations.push({
      peerPubkey,
      messages: sorted,
      lastMessage,
      latestAt: lastMessage.createdAt,
      ...(roomParts
        ? {
            isGroup: true,
            participants: roomParts,
            ...(subject ? { subject } : {}),
          }
        : {}),
    })
  }

  conversations.sort(
    (a, b) => b.latestAt - a.latestAt || a.peerPubkey.localeCompare(b.peerPubkey),
  )
  return conversations
}

/**
 * Parses a DM recipient or route parameter (`npub1...`, `nprofile1...`, optional `nostr:` prefix, or 64-char hex).
 */
export function parseDmPeerInput(raw: string): string | null {
  const clean = raw.trim().replace(/^nostr:/i, '')
  if (!clean) return null
  if (isValidHex64(clean)) return clean.toLowerCase()

  const lower = clean.toLowerCase()
  if (lower.startsWith('npub1') || lower.startsWith('nprofile1')) {
    try {
      const dec = nip19.decode(lower)
      if (dec.type === 'npub' && isValidHex64(dec.data)) {
        return dec.data.toLowerCase()
      }
      if (dec.type === 'nprofile' && isValidHex64(dec.data.pubkey)) {
        return dec.data.pubkey.toLowerCase()
      }
    } catch {
      return null
    }
  }
  return null
}

/**
 * Parses either a canonical NIP-17 group DM route (`room:<pk1>,<pk2>,...`)
 * or a 1-to-1 peer route (`npub1...`, `nprofile1...`, or 64-hex).
 */
export function parseDmConversationRoute(raw: string): string | null {
  const clean = raw.trim()
  if (!clean) return null
  const roomParts = parseDmRoomKey(clean)
  if (roomParts) return `room:${roomParts.join(',')}`
  return parseDmPeerInput(clean)
}

/**
 * Extracts validated public `wss://` DM inbox relays from the latest verified NIP-17 `kind: 10050` event.
 */
export function extractDmRelayUrls(events: readonly Event[]): string[] {
  let latest: Event | null = null
  for (const ev of events) {
    if (!ev || ev.kind !== KIND_DM_RELAYS || !verifyEvent(ev)) continue
    if (
      !latest ||
      ev.created_at > latest.created_at ||
      (ev.created_at === latest.created_at && ev.id < latest.id)
    ) {
      latest = ev
    }
  }
  if (!latest) return []

  const urls: string[] = []
  const seen = new Set<string>()
  for (const tag of latest.tags) {
    if ((tag[0] !== 'relay' && tag[0] !== 'r') || !tag[1]) continue
    const clean = sanitizePublicRelayUrl(tag[1])
    if (clean && !seen.has(clean)) {
      seen.add(clean)
      urls.push(clean)
      if (urls.length >= 6) break
    }
  }
  return urls
}

export function classifyDmConversation(params: {
  conv: DmConversation
  myPubkey: string
  favoritesSet: ReadonlySet<string>
  followsSet: ReadonlySet<string>
  acceptedPeers: ReadonlySet<string>
  wotEntries: Record<string, WotEntry>
  wotMinVouches: number
  muteCounts?: Readonly<Record<string, number>>
  collectiveMuteDownrank?: boolean
  collectiveMuteThreshold?: number
}): DmTrustBucket {
  const peer = params.conv.peerPubkey.toLowerCase()
  const cleanMe = params.myPubkey.trim().toLowerCase()

  if (params.conv.isGroup && params.conv.participants && params.conv.participants.length > 0) {
    if (
      params.acceptedPeers.has(peer) ||
      params.conv.messages.some((m) => m.senderPubkey.toLowerCase() === cleanMe) ||
      params.conv.participants.some(
        (pk) => params.favoritesSet.has(pk) || params.followsSet.has(pk),
      )
    ) {
      return 'inbox'
    }
    const anyTrusted = params.conv.participants.some((pk) => {
      const wot = evaluateWotStatus({
        targetPubkey: pk,
        myPubkey: cleanMe,
        followsSet: params.followsSet,
        favoritesSet: params.favoritesSet,
        entries: params.wotEntries,
        muteCounts: params.muteCounts,
        minVouches: params.wotMinVouches,
        collectiveMuteDownrank: params.collectiveMuteDownrank,
        collectiveMuteThreshold: params.collectiveMuteThreshold,
      })
      return wot.trusted
    })
    return anyTrusted ? 'wot' : 'requests'
  }

  if (
    params.favoritesSet.has(peer) ||
    params.followsSet.has(peer) ||
    params.acceptedPeers.has(peer) ||
    params.conv.messages.some((m) => m.senderPubkey.toLowerCase() === cleanMe)
  ) {
    return 'inbox'
  }

  const wot = evaluateWotStatus({
    targetPubkey: peer,
    myPubkey: cleanMe,
    followsSet: params.followsSet,
    favoritesSet: params.favoritesSet,
    entries: params.wotEntries,
    muteCounts: params.muteCounts,
    minVouches: params.wotMinVouches,
    collectiveMuteDownrank: params.collectiveMuteDownrank,
    collectiveMuteThreshold: params.collectiveMuteThreshold,
  })
  return wot.trusted ? 'wot' : 'requests'
}

export function countUnreadMessages(
  conv: DmConversation,
  myPubkey: string,
  lastReadAt: number,
): number {
  const cleanMe = myPubkey.trim().toLowerCase()
  const cutoff = Number.isFinite(lastReadAt) ? lastReadAt : 0
  let count = 0
  for (const m of conv.messages) {
    if (m.senderPubkey.toLowerCase() !== cleanMe && m.createdAt > cutoff) {
      count += 1
    }
  }
  return count
}

export function formatChatDayLabel(timestampSec: number, nowMs = Date.now()): string {
  if (!Number.isFinite(timestampSec) || !Number.isFinite(nowMs)) return 'Unknown date'
  const msgDate = new Date(timestampSec * 1000)
  const nowDate = new Date(nowMs)
  if (Number.isNaN(msgDate.getTime()) || Number.isNaN(nowDate.getTime())) {
    return 'Unknown date'
  }
  const msgDayStart = new Date(
    msgDate.getFullYear(),
    msgDate.getMonth(),
    msgDate.getDate(),
  ).getTime()
  const nowDayStart = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
  ).getTime()
  const diffDays = Math.round((nowDayStart - msgDayStart) / 86_400_000)
  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      ...(msgDate.getFullYear() !== nowDate.getFullYear() ? { year: 'numeric' } : {}),
    }).format(msgDate)
  } catch {
    return 'Unknown date'
  }
}

function chatMetaStorageKey(pubkey: string): string {
  return `${CHAT_META_KEY_PREFIX}${pubkey.trim().toLowerCase()}`
}

function normalizeChatMetaKey(raw: string): string | null {
  const clean = raw.trim().toLowerCase()
  const roomParts = parseDmRoomKey(clean)
  if (roomParts) return `room:${roomParts.join(',')}`
  return isValidHex64(clean) ? clean : null
}

export function loadChatMeta(pubkey: string): ChatMetaState {
  const cleanPk = pubkey.trim().toLowerCase()
  const empty: ChatMetaState = { lastReadByPeer: {}, acceptedPeers: [] }
  if (!isValidHex64(cleanPk) || typeof localStorage === 'undefined') return empty
  try {
    const raw = localStorage.getItem(chatMetaStorageKey(cleanPk))
    if (!raw) return empty
    const parsed = JSON.parse(raw) as Partial<ChatMetaState> | null
    if (!parsed || typeof parsed !== 'object') return empty

    const lastReadByPeer: Record<string, number> = {}
    if (parsed.lastReadByPeer && typeof parsed.lastReadByPeer === 'object') {
      const entries = Object.entries(parsed.lastReadByPeer).slice(-MAX_TRACKED_READ_PEERS)
      for (const [peer, ts] of entries) {
        const cleanPeer = normalizeChatMetaKey(peer)
        if (cleanPeer && typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
          lastReadByPeer[cleanPeer] = Math.floor(ts)
        }
      }
    }

    const acceptedPeers = Array.isArray(parsed.acceptedPeers)
      ? [
          ...new Set(
            parsed.acceptedPeers
              .filter((p): p is string => typeof p === 'string')
              .map((p) => normalizeChatMetaKey(p))
              .filter((p): p is string => Boolean(p)),
          ),
        ].slice(0, MAX_ACCEPTED_PEERS)
      : []

    const hiddenBeforeByPeer: Record<string, number> = {}
    if (parsed.hiddenBeforeByPeer && typeof parsed.hiddenBeforeByPeer === 'object') {
      const entries = Object.entries(parsed.hiddenBeforeByPeer).slice(-MAX_TRACKED_READ_PEERS)
      for (const [peer, ts] of entries) {
        const cleanPeer = normalizeChatMetaKey(peer)
        if (cleanPeer && typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
          hiddenBeforeByPeer[cleanPeer] = Math.floor(ts)
        }
      }
    }

    return {
      lastReadByPeer,
      acceptedPeers,
      ...(Object.keys(hiddenBeforeByPeer).length > 0 ? { hiddenBeforeByPeer } : {}),
    }
  } catch {
    return empty
  }
}

export function saveChatMeta(pubkey: string, meta: ChatMetaState): void {
  const cleanPk = pubkey.trim().toLowerCase()
  if (!isValidHex64(cleanPk) || typeof localStorage === 'undefined') return
  try {
    const cleanRead: Record<string, number> = {}
    for (const [peer, ts] of Object.entries(meta.lastReadByPeer).slice(-MAX_TRACKED_READ_PEERS)) {
      const cleanPeer = normalizeChatMetaKey(peer)
      if (cleanPeer && Number.isFinite(ts) && ts > 0) {
        cleanRead[cleanPeer] = Math.floor(ts)
      }
    }
    const cleanHidden: Record<string, number> = {}
    if (meta.hiddenBeforeByPeer && typeof meta.hiddenBeforeByPeer === 'object') {
      for (const [peer, ts] of Object.entries(meta.hiddenBeforeByPeer).slice(-MAX_TRACKED_READ_PEERS)) {
        const cleanPeer = normalizeChatMetaKey(peer)
        if (cleanPeer && Number.isFinite(ts) && ts > 0) {
          cleanHidden[cleanPeer] = Math.floor(ts)
        }
      }
    }
    const cleanAccepted = [
      ...new Set(
        meta.acceptedPeers
          .map((p) => normalizeChatMetaKey(p))
          .filter((p): p is string => Boolean(p)),
      ),
    ].slice(0, MAX_ACCEPTED_PEERS)
    localStorage.setItem(
      chatMetaStorageKey(cleanPk),
      JSON.stringify({
        lastReadByPeer: cleanRead,
        acceptedPeers: cleanAccepted,
        ...(Object.keys(cleanHidden).length > 0 ? { hiddenBeforeByPeer: cleanHidden } : {}),
      }),
    )
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fw-chat-meta-updated'))
    }
  } catch {
    // ignore storage errors
  }
}

function chatPrefsStorageKey(pubkey: string): string {
  return `${CHAT_PREFS_KEY_PREFIX}${pubkey.trim().toLowerCase()}`
}

export function normalizeThreadPrefKey(raw: string): string | null {
  const clean = raw.trim()
  if (!clean || clean.length > 2_000) return null
  const lower = clean.toLowerCase()
  const roomParts = parseDmRoomKey(lower)
  if (roomParts) return `room:${roomParts.join(',')}`
  if (isValidHex64(lower)) return lower
  if (clean.startsWith('group:') && clean.length > 6 && clean.length <= 256) {
    return clean
  }
  return null
}

function sanitizeThreadPrefList(raw: unknown, maxLen: number): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const clean = normalizeThreadPrefKey(item)
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= maxLen) break
  }
  return out
}

export function loadChatPrefs(pubkey: string): ChatPrefsState {
  const cleanPk = pubkey.trim().toLowerCase()
  const empty: ChatPrefsState = { pinnedThreads: [], mutedThreads: [] }
  if (!isValidHex64(cleanPk) || typeof localStorage === 'undefined') return empty
  try {
    const raw = localStorage.getItem(chatPrefsStorageKey(cleanPk))
    if (!raw) return empty
    const parsed = JSON.parse(raw) as Partial<ChatPrefsState> | null
    if (!parsed || typeof parsed !== 'object') return empty
    return {
      pinnedThreads: sanitizeThreadPrefList(parsed.pinnedThreads, MAX_PINNED_THREADS),
      mutedThreads: sanitizeThreadPrefList(parsed.mutedThreads, MAX_MUTED_THREADS),
    }
  } catch {
    return empty
  }
}

export function saveChatPrefs(pubkey: string, prefs: ChatPrefsState): void {
  const cleanPk = pubkey.trim().toLowerCase()
  if (!isValidHex64(cleanPk) || typeof localStorage === 'undefined') return
  try {
    const cleanPrefs: ChatPrefsState = {
      pinnedThreads: sanitizeThreadPrefList(prefs.pinnedThreads, MAX_PINNED_THREADS),
      mutedThreads: sanitizeThreadPrefList(prefs.mutedThreads, MAX_MUTED_THREADS),
    }
    localStorage.setItem(chatPrefsStorageKey(cleanPk), JSON.stringify(cleanPrefs))
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fw-chat-meta-updated'))
    }
  } catch {
    // ignore storage errors
  }
}

export function clearChatPrefs(pubkey: string): void {
  const cleanPk = pubkey.trim().toLowerCase()
  if (!isValidHex64(cleanPk) || typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(chatPrefsStorageKey(cleanPk))
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fw-chat-meta-updated'))
    }
  } catch {
    // ignore storage errors
  }
}

export function clearChatMeta(pubkey: string): void {
  const cleanPk = pubkey.trim().toLowerCase()
  if (!isValidHex64(cleanPk) || typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(chatMetaStorageKey(cleanPk))
    localStorage.removeItem(chatPrefsStorageKey(cleanPk))
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fw-chat-meta-updated'))
    }
  } catch {
    // ignore storage errors
  }
}

export function clearAllChatMeta(): void {
  if (typeof localStorage === 'undefined') return
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i)
      if (k && (k.startsWith(CHAT_META_KEY_PREFIX) || k.startsWith(CHAT_PREFS_KEY_PREFIX))) {
        localStorage.removeItem(k)
      }
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fw-chat-meta-updated'))
    }
  } catch {
    // ignore storage errors
  }
}

export function formatDmLastMessagePreview(dm: DecryptedDm): string {
  if (dm.kind === KIND_DM_FILE && dm.encryptedFile) {
    const kind = classifySafeEncryptedPreview(dm.encryptedFile.mimeType)
    if (kind === 'image') return '🔒 Encrypted image'
    if (kind === 'video') return '🔒 Encrypted video'
    if (kind === 'audio') return '🔒 Encrypted audio'
    return dm.encryptedFile.fileName ? `🔒 ${dm.encryptedFile.fileName}` : '🔒 Encrypted file'
  }
  return dm.content
}

export function formatGroupDmTitle(
  participants: readonly string[],
  profiles: Readonly<Record<string, { name?: string; display_name?: string } | undefined>>,
  subject?: string,
): string {
  const cleanSubject = subject?.trim()
  if (cleanSubject) return cleanSubject
  const names = participants.slice(0, 3).map((pk) => {
    const prof = profiles[pk.toLowerCase()]
    return prof?.display_name?.trim() || prof?.name?.trim() || pk.slice(0, 8)
  })
  const overflow = participants.length - names.length
  if (overflow > 0) return `${names.join(', ')} +${overflow}`
  return names.join(', ') || 'Encrypted Group'
}

export interface ChatContactItem {
  pubkey: string
  isFavorite: boolean
  lastContactAt: number
  lastActiveAt: number
}

export interface SortChatContactsInput {
  myPubkey: string | null
  favoritePubkeys: readonly string[]
  followPubkeys: readonly string[]
  mutedSet: ReadonlySet<string>
  lastContactByPeer: Readonly<Record<string, number>>
  lastActiveByPubkey: Readonly<Record<string, number>>
  profiles: Readonly<Record<string, { name?: string; display_name?: string } | undefined>>
}

/**
 * Orders chat contacts with Fire Wisp Favorites first, then Following.
 * Within each group: most recently contacted DM peer -> most recently active on Nostr -> cached name -> pubkey.
 */
export function sortChatContacts({
  myPubkey,
  favoritePubkeys,
  followPubkeys,
  mutedSet,
  lastContactByPeer,
  lastActiveByPubkey,
  profiles,
}: SortChatContactsInput): ChatContactItem[] {
  const myPkLower = myPubkey?.trim().toLowerCase() ?? ''
  const seen = new Set<string>()
  const favEntries: ChatContactItem[] = []
  const followEntries: ChatContactItem[] = []

  const pushUnique = (rawPk: string, isFavorite: boolean, target: ChatContactItem[]) => {
    const cleanPk = rawPk.trim().toLowerCase()
    if (!cleanPk || cleanPk === myPkLower || mutedSet.has(cleanPk) || seen.has(cleanPk)) return
    seen.add(cleanPk)
    target.push({
      pubkey: cleanPk,
      isFavorite,
      lastContactAt: lastContactByPeer[cleanPk] ?? 0,
      lastActiveAt: lastActiveByPubkey[cleanPk] ?? 0,
    })
  }

  for (const pk of favoritePubkeys) pushUnique(pk, true, favEntries)
  for (const pk of followPubkeys) pushUnique(pk, false, followEntries)

  const compareEntries = (a: ChatContactItem, b: ChatContactItem): number => {
    if (b.lastContactAt !== a.lastContactAt) return b.lastContactAt - a.lastContactAt
    if (b.lastActiveAt !== a.lastActiveAt) return b.lastActiveAt - a.lastActiveAt
    const pa = profiles[a.pubkey]
    const pb = profiles[b.pubkey]
    const hasA = Boolean(pa?.display_name?.trim() || pa?.name?.trim()) ? 0 : 1
    const hasB = Boolean(pb?.display_name?.trim() || pb?.name?.trim()) ? 0 : 1
    if (hasA !== hasB) return hasA - hasB
    const nameA = (pa?.display_name?.trim() || pa?.name?.trim() || a.pubkey).toLowerCase()
    const nameB = (pb?.display_name?.trim() || pb?.name?.trim() || b.pubkey).toLowerCase()
    return nameA.localeCompare(nameB)
  }

  favEntries.sort(compareEntries)
  followEntries.sort(compareEntries)
  return [...favEntries, ...followEntries]
}
