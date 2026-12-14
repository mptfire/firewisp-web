import type { Event } from 'nostr-tools/pure'
import { isValidHex64, sanitizePublicHttpsUrl, sanitizePublicRelayUrl } from '../sanitize'

export const KIND_GROUP_LIST = 10009
export const KIND_GROUP_METADATA = 39000
export const KIND_GROUP_CHAT_MESSAGE = 9
export const KIND_GROUP_THREAD = 11
export const KIND_GROUP_REACTION = 7

export const MAX_SUBSCRIBED_GROUPS = 50
const GROUP_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/

export interface Nip29GroupRef {
  id: string
  relay: string
  name?: string
}

export interface Nip29GroupMetadata {
  id: string
  relay: string
  name: string
  picture?: string
  about?: string
  isPrivate: boolean
  isClosed: boolean
  updatedAt: number
}

export interface Nip29GroupMessage {
  id: string
  groupId: string
  relay: string
  pubkey: string
  content: string
  createdAt: number
  tags: string[][]
  replyToId?: string
}

export interface Nip29GroupReaction {
  id: string
  groupId: string
  relay: string
  pubkey: string
  targetMessageId: string
  emoji: string
  emojiUrl?: string
  createdAt: number
}

export function normalizeGroupId(raw: string): string | null {
  const clean = raw.trim()
  return GROUP_ID_RE.test(clean) ? clean : null
}

export function makeGroupKey(relay: string, groupId: string): string {
  return `${relay.trim().toLowerCase()}'${groupId.trim()}`
}

function normalizeCandidateRelay(rawRelay: string): string | null {
  const trimmed = rawRelay.trim()
  if (!trimmed) return null
  const candidate = /^[a-zA-Z]+:\/\//.test(trimmed) ? trimmed : `wss://${trimmed}`
  return sanitizePublicRelayUrl(candidate)
}

export function parseGroupInput(raw: string, fallbackRelay?: string): Nip29GroupRef | null {
  const clean = raw.trim()
  if (!clean) return null

  const tickIdx = clean.indexOf("'")
  if (tickIdx > 0) {
    const relayPart = clean.slice(0, tickIdx)
    const idPart = clean.slice(tickIdx + 1)
    const relay = normalizeCandidateRelay(relayPart)
    const id = normalizeGroupId(idPart)
    if (!relay || !id) return null
    return { id, relay }
  }

  if (fallbackRelay) {
    const relay = normalizeCandidateRelay(fallbackRelay)
    const id = normalizeGroupId(clean)
    if (!relay || !id) return null
    return { id, relay }
  }

  return null
}

export function parseGroupListEvent(ev: Event | null | undefined): Nip29GroupRef[] {
  if (!ev || ev.kind !== KIND_GROUP_LIST || !Array.isArray(ev.tags)) return []
  const out: Nip29GroupRef[] = []
  const seen = new Set<string>()
  for (const tag of ev.tags) {
    if (!Array.isArray(tag) || tag[0] !== 'group') continue
    const id = typeof tag[1] === 'string' ? normalizeGroupId(tag[1]) : null
    const relay = typeof tag[2] === 'string' ? sanitizePublicRelayUrl(tag[2]) : null
    if (!id || !relay) continue
    const key = makeGroupKey(relay, id)
    if (seen.has(key)) continue
    seen.add(key)
    const name = typeof tag[3] === 'string' && tag[3].trim() ? tag[3].trim().slice(0, 80) : undefined
    out.push({ id, relay, ...(name ? { name } : {}) })
    if (out.length >= MAX_SUBSCRIBED_GROUPS) break
  }
  return out
}

export function buildGroupListTags(
  groups: readonly Nip29GroupRef[],
  baseTags?: readonly string[][],
): string[][] {
  const preserved = (baseTags || [])
    .filter((t) => Array.isArray(t) && t[0] !== 'group')
    .map((t) => [...t])

  const seen = new Set<string>()
  const groupTags: string[][] = []
  for (const g of groups) {
    const id = normalizeGroupId(g.id)
    const relay = sanitizePublicRelayUrl(g.relay)
    if (!id || !relay) continue
    const key = makeGroupKey(relay, id)
    if (seen.has(key)) continue
    seen.add(key)
    const cleanName = g.name?.trim().slice(0, 80)
    groupTags.push(cleanName ? ['group', id, relay, cleanName] : ['group', id, relay])
    if (groupTags.length >= MAX_SUBSCRIBED_GROUPS) break
  }

  return [...preserved, ...groupTags]
}

export function parseGroupMetadataEvent(
  ev: Event | null | undefined,
  relay: string,
): Nip29GroupMetadata | null {
  const cleanRelay = sanitizePublicRelayUrl(relay)
  if (!ev || ev.kind !== KIND_GROUP_METADATA || !cleanRelay || !Array.isArray(ev.tags)) {
    return null
  }
  const dRaw = ev.tags.find((t) => t[0] === 'd' && typeof t[1] === 'string')?.[1]
  const id = dRaw ? normalizeGroupId(dRaw) : null
  if (!id) return null

  const name =
    ev.tags.find((t) => t[0] === 'name' && typeof t[1] === 'string')?.[1]?.trim().slice(0, 80) ||
    id
  const rawPic = ev.tags.find((t) => t[0] === 'picture' && typeof t[1] === 'string')?.[1]
  const picture = rawPic ? sanitizePublicHttpsUrl(rawPic) ?? undefined : undefined
  const about =
    ev.tags.find((t) => t[0] === 'about' && typeof t[1] === 'string')?.[1]?.trim().slice(0, 300) ||
    undefined
  const isPrivate = ev.tags.some((t) => t[0] === 'private')
  const isClosed = ev.tags.some((t) => t[0] === 'closed')

  return {
    id,
    relay: cleanRelay,
    name,
    ...(picture ? { picture } : {}),
    ...(about ? { about } : {}),
    isPrivate,
    isClosed,
    updatedAt: ev.created_at,
  }
}

export function parseGroupMessageEvent(
  ev: Event | null | undefined,
  relay: string,
): Nip29GroupMessage | null {
  const cleanRelay = sanitizePublicRelayUrl(relay)
  if (
    !ev ||
    (ev.kind !== KIND_GROUP_CHAT_MESSAGE && ev.kind !== KIND_GROUP_THREAD) ||
    !cleanRelay ||
    !Array.isArray(ev.tags)
  ) {
    return null
  }
  const pubkey = ev.pubkey?.trim().toLowerCase() || ''
  if (!isValidHex64(pubkey)) return null
  const hRaw = ev.tags.find((t) => t[0] === 'h' && typeof t[1] === 'string')?.[1]
  const groupId = hRaw ? normalizeGroupId(hRaw) : null
  if (!groupId) return null

  let replyToId: string | undefined
  for (const tagName of ['q', 'e'] as const) {
    const match = ev.tags.find(
      (t) => Array.isArray(t) && t[0] === tagName && typeof t[1] === 'string' && isValidHex64(t[1]),
    )
    if (match) {
      replyToId = match[1].trim().toLowerCase()
      break
    }
  }

  return {
    id: ev.id,
    groupId,
    relay: cleanRelay,
    pubkey,
    content: ev.content || '',
    createdAt: ev.created_at,
    tags: ev.tags.map((t) => [...t]),
    ...(replyToId ? { replyToId } : {}),
  }
}

export function parseGroupReactionEvent(
  ev: Event | null | undefined,
  relay: string,
): Nip29GroupReaction | null {
  const cleanRelay = sanitizePublicRelayUrl(relay)
  if (!ev || ev.kind !== KIND_GROUP_REACTION || !cleanRelay || !Array.isArray(ev.tags)) {
    return null
  }
  const pubkey = ev.pubkey?.trim().toLowerCase() || ''
  if (!isValidHex64(pubkey)) return null
  const hRaw = ev.tags.find((t) => t[0] === 'h' && typeof t[1] === 'string')?.[1]
  const groupId = hRaw ? normalizeGroupId(hRaw) : null
  if (!groupId) return null

  const targetTag = ev.tags.find(
    (t) => Array.isArray(t) && t[0] === 'e' && typeof t[1] === 'string' && isValidHex64(t[1]),
  )
  if (!targetTag) return null
  const targetMessageId = targetTag[1].trim().toLowerCase()
  const emoji = (ev.content || '').trim().slice(0, 64) || '👍'

  let emojiUrl: string | undefined
  if (emoji.startsWith(':') && emoji.endsWith(':') && emoji.length > 2) {
    const shortcode = emoji.slice(1, -1).trim()
    const emojiTag = shortcode
      ? ev.tags.find(
          (t) => Array.isArray(t) && t[0] === 'emoji' && t[1] === shortcode && typeof t[2] === 'string',
        )
      : undefined
    if (emojiTag) {
      emojiUrl = sanitizePublicHttpsUrl(emojiTag[2]) ?? undefined
    }
  }

  return {
    id: ev.id,
    groupId,
    relay: cleanRelay,
    pubkey,
    targetMessageId,
    emoji,
    ...(emojiUrl ? { emojiUrl } : {}),
    createdAt: ev.created_at,
  }
}
