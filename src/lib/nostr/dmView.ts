import * as nip19 from 'nostr-tools/nip19'
import { verifyEvent, type Event } from 'nostr-tools/pure'
import { isValidHex64, sanitizePublicRelayUrl } from '../sanitize'
import { KIND_DM_RELAYS, type DecryptedDm } from './nip17'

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
