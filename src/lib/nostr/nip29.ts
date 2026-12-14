import type { Event } from 'nostr-tools/pure'
import { isValidHex64, sanitizePublicHttpsUrl, sanitizePublicRelayUrl } from '../sanitize'

export const KIND_GROUP_LIST = 10009
export const KIND_GROUP_METADATA = 39000
export const KIND_GROUP_ADMINS = 39001
export const KIND_GROUP_MEMBERS = 39002
export const KIND_GROUP_CHAT_MESSAGE = 9
export const KIND_GROUP_THREAD = 11
export const KIND_GROUP_REACTION = 7
export const KIND_GROUP_DELETE_EVENT = 9005

export const CURATED_NIP29_DISCOVERY_RELAYS: readonly string[] = [
  'wss://pyramid.fiatjaf.com',
  'wss://spatia-arcana.com',
  'wss://inner.sebastix.social',
  'wss://groups.libernet.app',
  'wss://groups.edufeed.org',
]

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

export interface Nip29GroupAdmin {
  pubkey: string
  roles: string[]
}

export interface Nip29GroupRoster {
  groupId: string
  relay: string
  admins: Nip29GroupAdmin[]
  members: string[]
  updatedAt: number
}

export interface Nip29GroupDeletion {
  id: string
  groupId: string
  relay: string
  moderatorPubkey: string
  deletedEventIds: string[]
  createdAt: number
}

export interface Nip29DiscoveredGroup extends Nip29GroupMetadata {
  followerCount: number
  followerPubkeys: string[]
  source: 'relay' | 'follows' | 'both'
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

export function normalizeDiscoveryRelayInput(raw: string): string | null {
  return normalizeCandidateRelay(raw)
}

export function isDeletedGroupMetadata(meta: Pick<Nip29GroupMetadata, 'name'>): boolean {
  return meta.name.trim().toLowerCase() === '[deleted]'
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

export function parseGroupAdminsEvent(
  ev: Event | null | undefined,
  relay: string,
): { groupId: string; relay: string; admins: Nip29GroupAdmin[]; updatedAt: number } | null {
  const cleanRelay = sanitizePublicRelayUrl(relay)
  if (!ev || ev.kind !== KIND_GROUP_ADMINS || !cleanRelay || !Array.isArray(ev.tags)) {
    return null
  }
  const dRaw = ev.tags.find((t) => t[0] === 'd' && typeof t[1] === 'string')?.[1]
  const groupId = dRaw ? normalizeGroupId(dRaw) : null
  if (!groupId) return null

  const admins: Nip29GroupAdmin[] = []
  const seen = new Set<string>()
  for (const tag of ev.tags) {
    if (!Array.isArray(tag) || tag[0] !== 'p' || typeof tag[1] !== 'string') continue
    const pubkey = tag[1].trim().toLowerCase()
    if (!isValidHex64(pubkey) || seen.has(pubkey)) continue
    seen.add(pubkey)
    const roles: string[] = []
    for (let i = 2; i < tag.length && roles.length < 6; i++) {
      const r = typeof tag[i] === 'string' ? tag[i].trim().slice(0, 40) : ''
      if (r && !roles.includes(r)) roles.push(r)
    }
    admins.push({ pubkey, roles })
    if (admins.length >= 100) break
  }

  return {
    groupId,
    relay: cleanRelay,
    admins,
    updatedAt: ev.created_at,
  }
}

export function parseGroupMembersEvent(
  ev: Event | null | undefined,
  relay: string,
): { groupId: string; relay: string; members: string[]; updatedAt: number } | null {
  const cleanRelay = sanitizePublicRelayUrl(relay)
  if (!ev || ev.kind !== KIND_GROUP_MEMBERS || !cleanRelay || !Array.isArray(ev.tags)) {
    return null
  }
  const dRaw = ev.tags.find((t) => t[0] === 'd' && typeof t[1] === 'string')?.[1]
  const groupId = dRaw ? normalizeGroupId(dRaw) : null
  if (!groupId) return null

  const members: string[] = []
  const seen = new Set<string>()
  for (const tag of ev.tags) {
    if (!Array.isArray(tag) || tag[0] !== 'p' || typeof tag[1] !== 'string') continue
    const pubkey = tag[1].trim().toLowerCase()
    if (!isValidHex64(pubkey) || seen.has(pubkey)) continue
    seen.add(pubkey)
    members.push(pubkey)
    if (members.length >= 500) break
  }

  return {
    groupId,
    relay: cleanRelay,
    members,
    updatedAt: ev.created_at,
  }
}

export function parseGroupDeleteEvent(
  ev: Event | null | undefined,
  relay: string,
): Nip29GroupDeletion | null {
  const cleanRelay = sanitizePublicRelayUrl(relay)
  if (!ev || ev.kind !== KIND_GROUP_DELETE_EVENT || !cleanRelay || !Array.isArray(ev.tags)) {
    return null
  }
  const moderatorPubkey = ev.pubkey?.trim().toLowerCase() || ''
  if (!isValidHex64(moderatorPubkey)) return null
  const hRaw = ev.tags.find((t) => t[0] === 'h' && typeof t[1] === 'string')?.[1]
  const groupId = hRaw ? normalizeGroupId(hRaw) : null
  if (!groupId) return null

  const deletedEventIds: string[] = []
  const seen = new Set<string>()
  for (const tag of ev.tags) {
    if (!Array.isArray(tag) || tag[0] !== 'e' || typeof tag[1] !== 'string') continue
    const targetId = tag[1].trim().toLowerCase()
    if (!isValidHex64(targetId) || seen.has(targetId)) continue
    seen.add(targetId)
    deletedEventIds.push(targetId)
    if (deletedEventIds.length >= 50) break
  }
  if (deletedEventIds.length === 0) return null

  return {
    id: ev.id,
    groupId,
    relay: cleanRelay,
    moderatorPubkey,
    deletedEventIds,
    createdAt: ev.created_at,
  }
}

export function aggregateDiscoveredGroups(params: {
  metadataByRelay: ReadonlyArray<{ relay: string; events: readonly Event[] }>
  followGroupListEvents?: readonly Event[]
}): Nip29DiscoveredGroup[] {
  const relayMetaByKey = new Map<string, Nip29GroupMetadata>()
  const deletedKeys = new Set<string>()

  for (const bucket of params.metadataByRelay) {
    const cleanRelay = sanitizePublicRelayUrl(bucket.relay)
    if (!cleanRelay) continue
    for (const ev of bucket.events) {
      const parsed = parseGroupMetadataEvent(ev, cleanRelay)
      if (!parsed) continue
      const key = makeGroupKey(parsed.relay, parsed.id)
      const prev = relayMetaByKey.get(key)
      if (!prev || parsed.updatedAt > prev.updatedAt) {
        if (isDeletedGroupMetadata(parsed)) {
          relayMetaByKey.delete(key)
          deletedKeys.add(key)
        } else {
          deletedKeys.delete(key)
          relayMetaByKey.set(key, parsed)
        }
      }
    }
  }

  // Keep only each follower's latest kind:10009 list
  const latestByFollower = new Map<string, Event>()
  for (const ev of params.followGroupListEvents ?? []) {
    if (!ev || ev.kind !== KIND_GROUP_LIST) continue
    const author = ev.pubkey?.trim().toLowerCase() || ''
    if (!isValidHex64(author)) continue
    const prev = latestByFollower.get(author)
    if (
      !prev ||
      ev.created_at > prev.created_at ||
      (ev.created_at === prev.created_at && ev.id < prev.id)
    ) {
      latestByFollower.set(author, ev)
    }
  }

  const followersByKey = new Map<string, Set<string>>()
  const followMetaByKey = new Map<string, Nip29GroupMetadata>()
  for (const [author, ev] of latestByFollower.entries()) {
    const refs = parseGroupListEvent(ev)
    for (const ref of refs) {
      const key = makeGroupKey(ref.relay, ref.id)
      if (deletedKeys.has(key)) continue
      let set = followersByKey.get(key)
      if (!set) {
        set = new Set<string>()
        followersByKey.set(key, set)
      }
      set.add(author)
      const prevFollow = followMetaByKey.get(key)
      if (!prevFollow || ev.created_at > prevFollow.updatedAt) {
        followMetaByKey.set(key, {
          id: ref.id,
          relay: ref.relay,
          name: ref.name?.trim() || ref.id,
          isPrivate: false,
          isClosed: false,
          updatedAt: ev.created_at,
        })
      }
    }
  }

  const allKeys = new Set<string>([...relayMetaByKey.keys(), ...followMetaByKey.keys()])
  const out: Nip29DiscoveredGroup[] = []
  for (const key of allKeys) {
    const relayMeta = relayMetaByKey.get(key)
    const followMeta = followMetaByKey.get(key)
    const base = relayMeta ?? followMeta
    if (!base || isDeletedGroupMetadata(base)) continue
    const followers = [...(followersByKey.get(key) ?? [])]
    const source: Nip29DiscoveredGroup['source'] =
      relayMeta && followers.length > 0 ? 'both' : relayMeta ? 'relay' : 'follows'
    out.push({
      ...base,
      followerCount: followers.length,
      followerPubkeys: followers,
      source,
    })
  }

  out.sort(
    (a, b) =>
      b.followerCount - a.followerCount ||
      b.updatedAt - a.updatedAt ||
      a.name.localeCompare(b.name),
  )
  return out
}
