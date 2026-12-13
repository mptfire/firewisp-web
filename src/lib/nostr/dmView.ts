import * as nip19 from 'nostr-tools/nip19'
import { verifyEvent, type Event } from 'nostr-tools/pure'
import { isValidHex64, sanitizePublicRelayUrl } from '../sanitize'
import { KIND_DM_RELAYS, type DecryptedDm } from './nip17'
import { evaluateWotStatus, type WotEntry } from './wot'

export type DmTrustBucket = 'inbox' | 'wot' | 'requests'

export interface ChatMetaState {
  lastReadByPeer: Record<string, number>
  acceptedPeers: string[]
}

const CHAT_META_KEY_PREFIX = 'firewisp_chat_meta_v1:'
const MAX_ACCEPTED_PEERS = 500
const MAX_TRACKED_READ_PEERS = 500

export interface DmConversation {
  peerPubkey: string
  messages: DecryptedDm[]
  lastMessage: DecryptedDm
  latestAt: number
}

/**
 * Groups decrypted NIP-17 DMs by peer pubkey, skipping muted peers,
 * sorting messages chronologically within each thread and conversations newest-first.
 */
export function groupDmConversations(
  dms: readonly DecryptedDm[],
  mutedPubkeys: ReadonlySet<string>,
): DmConversation[] {
  const normalizedMuted = new Set<string>()
  for (const pk of mutedPubkeys) {
    if (pk) normalizedMuted.add(pk.toLowerCase())
  }

  const byPeer = new Map<string, DecryptedDm[]>()
  for (const dm of dms) {
    const peer = dm.peerPubkey.toLowerCase()
    if (!isValidHex64(peer) || normalizedMuted.has(peer)) continue
    const list = byPeer.get(peer)
    if (list) {
      list.push(dm)
    } else {
      byPeer.set(peer, [dm])
    }
  }

  const conversations: DmConversation[] = []
  for (const [peerPubkey, messages] of byPeer.entries()) {
    const sorted = [...messages].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    )
    const lastMessage = sorted[sorted.length - 1]
    conversations.push({
      peerPubkey,
      messages: sorted,
      lastMessage,
      latestAt: lastMessage.createdAt,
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
  const msgDate = new Date(timestampSec * 1000)
  const nowDate = new Date(nowMs)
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
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    ...(msgDate.getFullYear() !== nowDate.getFullYear() ? { year: 'numeric' } : {}),
  }).format(msgDate)
}

function chatMetaStorageKey(pubkey: string): string {
  return `${CHAT_META_KEY_PREFIX}${pubkey.trim().toLowerCase()}`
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
        const cleanPeer = peer.trim().toLowerCase()
        if (isValidHex64(cleanPeer) && typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
          lastReadByPeer[cleanPeer] = Math.floor(ts)
        }
      }
    }

    const acceptedPeers = Array.isArray(parsed.acceptedPeers)
      ? [
          ...new Set(
            parsed.acceptedPeers
              .filter((p): p is string => typeof p === 'string')
              .map((p) => p.trim().toLowerCase())
              .filter((p) => isValidHex64(p)),
          ),
        ].slice(0, MAX_ACCEPTED_PEERS)
      : []

    return { lastReadByPeer, acceptedPeers }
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
      const cleanPeer = peer.trim().toLowerCase()
      if (isValidHex64(cleanPeer) && Number.isFinite(ts) && ts > 0) {
        cleanRead[cleanPeer] = Math.floor(ts)
      }
    }
    const cleanAccepted = [
      ...new Set(
        meta.acceptedPeers
          .map((p) => p.trim().toLowerCase())
          .filter((p) => isValidHex64(p)),
      ),
    ].slice(0, MAX_ACCEPTED_PEERS)
    localStorage.setItem(
      chatMetaStorageKey(cleanPk),
      JSON.stringify({ lastReadByPeer: cleanRead, acceptedPeers: cleanAccepted }),
    )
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
      if (k && k.startsWith(CHAT_META_KEY_PREFIX)) localStorage.removeItem(k)
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fw-chat-meta-updated'))
    }
  } catch {
    // ignore storage errors
  }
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
