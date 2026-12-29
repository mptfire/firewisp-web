import * as nip19 from 'nostr-tools/nip19'
import { verifyEvent, type Event } from 'nostr-tools/pure'
import { extractEventBlockHeight, extractZapReceiptBlockHeight } from '../blockClock'
import { isValidHex64, sanitizeHttpUrl } from '../sanitize'
import { parseNoteContent, type MediaAttachment } from './content'
import { getBuiltinEmoteByKey, resolveReactionEmoteSrc } from './customEmotes'
import {
  buildLiveATag,
  isLiveStreamFresh,
  parseLiveActivity,
  shouldAcceptLiveActivityUpdate,
  type LiveActivity,
} from './nip53'
import { parseBolt11AmountSats } from './nip57'
import type { CachedRelayList } from './relayHealth'
import { isTopLevelNote } from './spamFilter'
import { cleanTrackingUrl } from './urlClean'

const PROFILE_NOTE_KINDS = new Set([1, 6, 20, 21, 22, 1068, 6969])
const INDEXER_ONLY_RELAYS = new Set(['wss://purplepag.es'])

const BIO_TOKEN_RE =
  /(https?:\/\/[^\s<>"{}|\\^`[\]]+|nostr:(?:npub1|nprofile1|note1|nevent1|naddr1)[0-9a-z]+|#[a-zA-Z0-9_]{1,64})/g

export interface ProfileMediaTile {
  key: string
  event: Event
  repostedBy?: string
  media: MediaAttachment
  mediaIndex: number
  mediaCountInNote: number
}

export type BioSegment =
  | { type: 'text'; text: string }
  | { type: 'link'; url: string; display: string }
  | { type: 'hashtag'; tag: string }
  | { type: 'mention'; bech32: string; pubkey: string }
  | { type: 'note'; bech32: string; eventId: string }
  | { type: 'live'; bech32: string; hostPubkey: string; dTag: string }

function normalizeRelayKey(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase()
}

export function hydrateCachedProfileEvents(
  eventsMap: Record<string, Event>,
  hexPubkey: string,
  isEventDeleted: (ev: Event) => boolean,
): Event[] {
  const target = hexPubkey.trim().toLowerCase()
  if (!isValidHex64(target)) return []
  const out: Event[] = []
  for (const ev of Object.values(eventsMap)) {
    if (!ev || ev.pubkey.toLowerCase() !== target) continue
    if (!PROFILE_NOTE_KINDS.has(ev.kind)) continue
    if (isEventDeleted(ev)) continue
    out.push(ev)
  }
  return out.sort((a, b) => b.created_at - a.created_at)
}

export function selectLatestReplaceableEvent(
  events: readonly Event[],
  expectedPubkey: string,
  expectedKind: number,
): Event | null {
  const targetPk = expectedPubkey.trim().toLowerCase()
  let best: Event | null = null
  for (const ev of events) {
    if (!ev || ev.kind !== expectedKind) continue
    if (ev.pubkey.toLowerCase() !== targetPk) continue
    if (!verifyEvent(ev)) continue
    if (
      !best ||
      ev.created_at > best.created_at ||
      (ev.created_at === best.created_at && ev.id < best.id)
    ) {
      best = ev
    }
  }
  return best
}

export function extractFollowingPubkeys(contactListEvent: Event | null): string[] {
  if (!contactListEvent || !Array.isArray(contactListEvent.tags)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const tag of contactListEvent.tags) {
    if (tag[0] !== 'p' || typeof tag[1] !== 'string') continue
    const clean = tag[1].trim().toLowerCase()
    if (!isValidHex64(clean) || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
  }
  return out
}

export function extractFollowerPubkeys(
  contactEvents: readonly Event[],
  targetPubkey: string,
): string[] {
  const targetClean = targetPubkey.trim().toLowerCase()
  if (!isValidHex64(targetClean)) return []

  const latestByAuthor = new Map<string, Event>()
  for (const ev of contactEvents) {
    if (!ev || ev.kind !== 3) continue
    const author = ev.pubkey.trim().toLowerCase()
    if (!isValidHex64(author) || author === targetClean) continue
    if (!verifyEvent(ev)) continue
    const prev = latestByAuthor.get(author)
    if (
      !prev ||
      ev.created_at > prev.created_at ||
      (ev.created_at === prev.created_at && ev.id < prev.id)
    ) {
      latestByAuthor.set(author, ev)
    }
  }

  const activeFollowers: Array<{ pubkey: string; createdAt: number }> = []
  for (const [author, ev] of latestByAuthor.entries()) {
    const followsTarget =
      Array.isArray(ev.tags) &&
      ev.tags.some(
        (t) => t[0] === 'p' && typeof t[1] === 'string' && t[1].trim().toLowerCase() === targetClean,
      )
    if (followsTarget) {
      activeFollowers.push({ pubkey: author, createdAt: ev.created_at })
    }
  }

  activeFollowers.sort((a, b) => b.createdAt - a.createdAt || a.pubkey.localeCompare(b.pubkey))
  return activeFollowers.map((entry) => entry.pubkey)
}

export function extractBookmarkNoteIds(bookmarkListEvent: Event | null): string[] {
  if (!bookmarkListEvent || !Array.isArray(bookmarkListEvent.tags)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const tag of bookmarkListEvent.tags) {
    if (tag[0] !== 'e' || typeof tag[1] !== 'string') continue
    const clean = tag[1].trim().toLowerCase()
    if (!isValidHex64(clean) || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
  }
  return out
}

export function computeFollowOverlap(
  targetFollowing: readonly string[],
  myFollows: readonly string[],
  myPubkey: string | null,
  targetPubkey: string,
): { followingCount: number; followsMe: boolean; mutualPubkeys: string[] } {
  const myClean = myPubkey ? myPubkey.trim().toLowerCase() : null
  const targetClean = targetPubkey.trim().toLowerCase()
  const targetSet = new Set<string>()
  for (const pk of targetFollowing) {
    const clean = pk.trim().toLowerCase()
    if (isValidHex64(clean)) targetSet.add(clean)
  }

  const followsMe = Boolean(myClean && myClean !== targetClean && targetSet.has(myClean))

  const mutualPubkeys: string[] = []
  const seenMutual = new Set<string>()
  for (const pk of myFollows) {
    const clean = pk.trim().toLowerCase()
    if (!isValidHex64(clean)) continue
    if (clean === myClean || clean === targetClean) continue
    if (targetSet.has(clean) && !seenMutual.has(clean)) {
      seenMutual.add(clean)
      mutualPubkeys.push(clean)
    }
  }

  return {
    followingCount: targetSet.size,
    followsMe,
    mutualPubkeys,
  }
}

export function buildProfileQueryRelays(
  readRelays: readonly string[],
  cachedRelayList: CachedRelayList | undefined,
  fetchedRelayList: CachedRelayList | null,
  maxTotal = 12,
): string[] {
  const chosenList =
    fetchedRelayList &&
    (!cachedRelayList || fetchedRelayList.created_at >= cachedRelayList.created_at)
      ? fetchedRelayList
      : cachedRelayList

  const writeRelays: string[] = []
  if (chosenList) {
    for (const raw of chosenList.write) {
      const normalized = normalizeRelayKey(raw)
      if (!normalized || INDEXER_ONLY_RELAYS.has(normalized)) continue
      writeRelays.push(normalized)
      if (writeRelays.length >= 6) break
    }
  }

  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of [...writeRelays, ...readRelays]) {
    const normalized = normalizeRelayKey(raw)
    if (!normalized || INDEXER_ONLY_RELAYS.has(normalized) || seen.has(normalized)) continue
    seen.add(normalized)
    out.push(normalized)
    if (out.length >= maxTotal) break
  }
  return out
}

export function extractProfileMediaGridItems(
  displayItems: ReadonlyArray<{ event: Event; repostedBy?: string }>,
): ProfileMediaTile[] {
  const tiles: ProfileMediaTile[] = []
  const seenNoteUrls = new Set<string>()

  for (const { event, repostedBy } of displayItems) {
    const { media } = parseNoteContent(event)
    if (media.length === 0) continue

    const deduped: MediaAttachment[] = []
    for (const attachment of media) {
      const dedupeKey = `${event.id}:${attachment.url}`
      if (seenNoteUrls.has(dedupeKey)) continue
      seenNoteUrls.add(dedupeKey)
      deduped.push(attachment)
    }

    const total = deduped.length
    deduped.forEach((attachment, mediaIndex) => {
      tiles.push({
        key: `${event.id}:${repostedBy || 'orig'}:${mediaIndex}:${attachment.url}`,
        event,
        repostedBy,
        media: attachment,
        mediaIndex,
        mediaCountInNote: total,
      })
    })
  }

  return tiles
}

export function parseBioSegments(about: string): BioSegment[] {
  if (!about) return []
  const segments: BioSegment[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  BIO_TOKEN_RE.lastIndex = 0
  while ((match = BIO_TOKEN_RE.exec(about)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', text: about.slice(lastIndex, match.index) })
    }
    const token = match[0]
    lastIndex = match.index + token.length

    if (token.startsWith('http://') || token.startsWith('https://')) {
      const trimmed = token.replace(/[),.;!?]+$/, '')
      const trailing = token.slice(trimmed.length)
      const safe = sanitizeHttpUrl(trimmed)
      if (safe) {
        const cleanedUrl = cleanTrackingUrl(safe).url
        segments.push({
          type: 'link',
          url: cleanedUrl,
          display: cleanedUrl.replace(/^https?:\/\//i, '').slice(0, 60),
        })
      } else {
        segments.push({ type: 'text', text: trimmed })
      }
      if (trailing) {
        segments.push({ type: 'text', text: trailing })
      }
    } else if (token.startsWith('nostr:')) {
      const bech32 = token.slice(6)
      try {
        const decoded = nip19.decode(bech32)
        if (decoded.type === 'npub') {
          segments.push({ type: 'mention', bech32, pubkey: decoded.data.toLowerCase() })
        } else if (decoded.type === 'nprofile') {
          segments.push({ type: 'mention', bech32, pubkey: decoded.data.pubkey.toLowerCase() })
        } else if (decoded.type === 'note') {
          segments.push({ type: 'note', bech32, eventId: decoded.data })
        } else if (decoded.type === 'nevent') {
          segments.push({ type: 'note', bech32, eventId: decoded.data.id })
        } else if (decoded.type === 'naddr' && decoded.data.kind === 30311) {
          segments.push({
            type: 'live',
            bech32,
            hostPubkey: decoded.data.pubkey.toLowerCase(),
            dTag: decoded.data.identifier,
          })
        } else {
          segments.push({ type: 'text', text: token })
        }
      } catch {
        segments.push({ type: 'text', text: token })
      }
    } else if (token.startsWith('#')) {
      segments.push({ type: 'hashtag', tag: token.slice(1).toLowerCase() })
    }
  }

  if (lastIndex < about.length) {
    segments.push({ type: 'text', text: about.slice(lastIndex) })
  }

  return segments
}

export interface ProfileRelayRow {
  url: string
  read: boolean
  write: boolean
  mode: 'both' | 'write' | 'read'
}

export interface ProfileZapEntry {
  id: string
  createdAt: number
  senderPubkey: string
  sats: number
  comment?: string
  targetEventId?: string
  blockHeight?: number | null
}

export function extractPinnedNoteIds(pinListEvent: Event | null, maxPins = 10): string[] {
  if (!pinListEvent || !Array.isArray(pinListEvent.tags)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const tag of pinListEvent.tags) {
    if (tag[0] !== 'e' || typeof tag[1] !== 'string') continue
    const clean = tag[1].trim().toLowerCase()
    if (!isValidHex64(clean) || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= maxPins) break
  }
  return out
}

export function buildUpdatedPinListEvent(
  latestPinEvent: Event | null,
  targetEventId: string,
  pin: boolean,
  nowSec = Math.floor(Date.now() / 1000),
): { kind: number; created_at: number; tags: string[][]; content: string } {
  const cleanTarget = targetEventId.trim().toLowerCase()
  const nonETags: string[][] = []
  const existingETags: string[][] = []
  const seenE = new Set<string>()

  if (latestPinEvent && Array.isArray(latestPinEvent.tags)) {
    for (const tag of latestPinEvent.tags) {
      if (!Array.isArray(tag) || tag.length === 0) continue
      if (tag[0] === 'e' && typeof tag[1] === 'string') {
        const clean = tag[1].trim().toLowerCase()
        if (!isValidHex64(clean) || clean === cleanTarget || seenE.has(clean)) continue
        seenE.add(clean)
        existingETags.push(['e', clean])
      } else {
        nonETags.push([...tag])
      }
    }
  }

  const nextETags =
    pin && isValidHex64(cleanTarget)
      ? [['e', cleanTarget], ...existingETags].slice(0, 10)
      : existingETags.slice(0, 10)

  return {
    kind: 10001,
    created_at: Math.max(nowSec, (latestPinEvent?.created_at ?? 0) + 1),
    tags: [...nonETags, ...nextETags],
    content: latestPinEvent?.content ?? '',
  }
}

export function buildProfileRelayRows(relayList: CachedRelayList | null): ProfileRelayRow[] {
  if (!relayList) return []
  const map = new Map<string, { read: boolean; write: boolean }>()

  for (const raw of relayList.read) {
    const url = normalizeRelayKey(raw)
    if (!url) continue
    const cur = map.get(url) ?? { read: false, write: false }
    cur.read = true
    map.set(url, cur)
  }
  for (const raw of relayList.write) {
    const url = normalizeRelayKey(raw)
    if (!url) continue
    const cur = map.get(url) ?? { read: false, write: false }
    cur.write = true
    map.set(url, cur)
  }

  const rows: ProfileRelayRow[] = []
  for (const [url, flags] of map.entries()) {
    const mode: ProfileRelayRow['mode'] =
      flags.read && flags.write ? 'both' : flags.write ? 'write' : 'read'
    rows.push({ url, read: flags.read, write: flags.write, mode })
  }

  const rank: Record<ProfileRelayRow['mode'], number> = { both: 0, write: 1, read: 2 }
  rows.sort((a, b) => rank[a.mode] - rank[b.mode] || a.url.localeCompare(b.url))
  return rows
}

export interface PopularProfilePost {
  event: Event
  score: number
  zapSats: number
  likes: number
  reposts: number
  replies: number
}

export interface ProfileReactionEntry {
  id: string
  createdAt: number
  emoji: string
  emojiUrl?: string
  emojiLabel?: string
  targetEventId: string
  targetPubkey?: string
  blockHeight?: number | null
}

export interface ProfileZapActivityEntry {
  id: string
  createdAt: number
  direction: 'received' | 'sent'
  counterpartyPubkey: string
  sats: number
  comment?: string
  targetEventId?: string
  blockHeight?: number | null
}

interface ParsedVerifiedZapReceipt {
  id: string
  createdAt: number
  sats: number
  senderPubkey: string
  recipientPubkey?: string
  comment?: string
  targetEventId?: string
  blockHeight?: number | null
}

function parseVerifiedZapReceipt(ev: Event): ParsedVerifiedZapReceipt | null {
  if (!ev || ev.kind !== 9735 || !verifyEvent(ev)) return null

  const bolt11 = ev.tags.find((t) => t[0] === 'bolt11' && t[1])?.[1]
  const rawSats = bolt11 ? (parseBolt11AmountSats(bolt11) ?? 0) : 0
  if (rawSats <= 0) return null

  const recipientPubkey = ev.tags
    .find((t) => t[0] === 'p' && typeof t[1] === 'string' && isValidHex64(t[1]))?.[1]
    ?.trim()
    .toLowerCase()
  const upperPTag = ev.tags
    .find((t) => t[0] === 'P' && typeof t[1] === 'string' && isValidHex64(t[1]))?.[1]
    ?.trim()
    .toLowerCase()
  let targetEventId = ev.tags
    .find((t) => t[0] === 'e' && typeof t[1] === 'string' && isValidHex64(t[1]))?.[1]
    ?.trim()
    .toLowerCase()

  let sats = rawSats
  let descPubkey: string | undefined
  let comment: string | undefined

  const desc = ev.tags.find((t) => t[0] === 'description' && t[1])?.[1]
  if (desc) {
    try {
      const parsed = JSON.parse(desc) as { pubkey?: unknown; content?: unknown; tags?: unknown }
      if (typeof parsed.pubkey === 'string' && isValidHex64(parsed.pubkey)) {
        descPubkey = parsed.pubkey.trim().toLowerCase()
      }
      if (typeof parsed.content === 'string' && parsed.content.trim()) {
        comment = parsed.content.trim()
      }
      if (Array.isArray(parsed.tags)) {
        for (const t of parsed.tags) {
          if (!Array.isArray(t) || typeof t[0] !== 'string') continue
          if (t[0] === 'amount' && typeof t[1] === 'string') {
            const msats = Number(t[1])
            if (Number.isFinite(msats) && msats > 0) {
              const reqSats = Math.floor(msats / 1000)
              if (Math.abs(reqSats - rawSats) > 1) {
                sats = 0
              }
            }
          } else if (
            !targetEventId &&
            t[0] === 'e' &&
            typeof t[1] === 'string' &&
            isValidHex64(t[1])
          ) {
            targetEventId = t[1].trim().toLowerCase()
          }
        }
      }
    } catch {
      // ignore invalid description JSON
    }
  }

  if (sats <= 0) return null

  return {
    id: ev.id,
    createdAt: ev.created_at,
    sats,
    senderPubkey: descPubkey ?? upperPTag ?? ev.pubkey.toLowerCase(),
    recipientPubkey,
    comment,
    targetEventId,
    blockHeight: extractZapReceiptBlockHeight(ev),
  }
}

export function buildProfileZapEntries(
  zapEvents: readonly Event[],
  targetPubkey: string,
): { entries: ProfileZapEntry[]; totalSats: number } {
  const targetClean = targetPubkey.trim().toLowerCase()
  if (!isValidHex64(targetClean)) return { entries: [], totalSats: 0 }

  const seen = new Set<string>()
  const entries: ProfileZapEntry[] = []
  let totalSats = 0

  for (const ev of zapEvents) {
    if (!ev || ev.kind !== 9735 || seen.has(ev.id)) continue
    seen.add(ev.id)

    const targetsUser = ev.tags.some(
      (t) => t[0] === 'p' && typeof t[1] === 'string' && t[1].trim().toLowerCase() === targetClean,
    )
    if (!targetsUser) continue

    const parsed = parseVerifiedZapReceipt(ev)
    if (!parsed) continue

    totalSats += parsed.sats
    entries.push({
      id: parsed.id,
      createdAt: parsed.createdAt,
      senderPubkey: parsed.senderPubkey,
      sats: parsed.sats,
      comment: parsed.comment,
      targetEventId: parsed.targetEventId,
      ...(parsed.blockHeight != null ? { blockHeight: parsed.blockHeight } : {}),
    })
  }

  entries.sort((a, b) => b.createdAt - a.createdAt)
  return { entries, totalSats }
}

export function resolveProfileHexPubkey(rawId: string | undefined | null): string {
  if (!rawId) return ''
  const trimmed = rawId.trim()
  if (/^[0-9a-f]{64}$/i.test(trimmed)) return trimmed.toLowerCase()
  try {
    const dec = nip19.decode(trimmed)
    if (dec.type === 'npub') return dec.data.toLowerCase()
    if (dec.type === 'nprofile') return dec.data.pubkey.toLowerCase()
  } catch {
    // invalid nip19
  }
  return ''
}

export function filterProfileNotesByQuery(events: readonly Event[], query: string): Event[] {
  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
  if (terms.length === 0) return [...events]

  return events.filter((ev) => {
    const parts = [ev.content || '']
    for (const tag of ev.tags) {
      if (tag[0] === 't' && typeof tag[1] === 'string' && tag[1].trim()) {
        parts.push(`#${tag[1]}`, tag[1])
      }
    }
    const haystack = parts.join(' ').toLowerCase()
    return terms.every((term) => haystack.includes(term))
  })
}

export function rankPopularProfilePosts(params: {
  events: readonly Event[]
  authorPubkey: string
  reactionCounts: Record<string, number>
  repostCounts: Record<string, number>
  replyCounts: Record<string, number>
  zapTotalsSats: Record<string, number>
  isEventDeleted: (ev: Event) => boolean
  limit?: number
}): PopularProfilePost[] {
  const {
    events,
    authorPubkey,
    reactionCounts,
    repostCounts,
    replyCounts,
    zapTotalsSats,
    isEventDeleted,
    limit = 5,
  } = params
  const authorClean = authorPubkey.trim().toLowerCase()
  if (!isValidHex64(authorClean)) return []

  const seen = new Set<string>()
  const ranked: PopularProfilePost[] = []

  for (const ev of events) {
    if (!ev || seen.has(ev.id)) continue
    seen.add(ev.id)
    if (ev.pubkey.toLowerCase() !== authorClean) continue
    if (ev.kind !== 1 && ev.kind !== 20 && ev.kind !== 21 && ev.kind !== 22 && ev.kind !== 1068 && ev.kind !== 6969) continue
    if (ev.kind === 1 && !isTopLevelNote(ev)) continue
    if (isEventDeleted(ev)) continue

    const zapSats = zapTotalsSats[ev.id] || 0
    const likes = reactionCounts[ev.id] || 0
    const reposts = repostCounts[ev.id] || 0
    const replies = replyCounts[ev.id] || 0
    const score = zapSats * 2 + reposts * 12 + replies * 10 + likes * 4
    if (score <= 0) continue

    ranked.push({ event: ev, score, zapSats, likes, reposts, replies })
  }

  ranked.sort((a, b) => b.score - a.score || b.event.created_at - a.event.created_at)
  return ranked.slice(0, limit)
}

export function buildProfileReactionEntries(
  reactionEvents: readonly Event[],
  authorPubkey: string,
  limit = 10,
): ProfileReactionEntry[] {
  const authorClean = authorPubkey.trim().toLowerCase()
  if (!isValidHex64(authorClean)) return []

  const seen = new Set<string>()
  const entries: ProfileReactionEntry[] = []

  for (const ev of reactionEvents) {
    if (!ev || ev.kind !== 7 || seen.has(ev.id)) continue
    seen.add(ev.id)
    if (ev.pubkey.toLowerCase() !== authorClean || !verifyEvent(ev)) continue

    let targetEventId: string | undefined
    let targetPubkey: string | undefined
    for (const tag of ev.tags) {
      if (tag[0] === 'e' && typeof tag[1] === 'string' && isValidHex64(tag[1])) {
        targetEventId = tag[1].trim().toLowerCase()
      } else if (tag[0] === 'p' && typeof tag[1] === 'string' && isValidHex64(tag[1])) {
        targetPubkey = tag[1].trim().toLowerCase()
      }
    }
    if (!targetEventId) continue

    const rawContent = (ev.content || '').trim()
    const isShortcode =
      rawContent.startsWith(':') &&
      rawContent.endsWith(':') &&
      rawContent.length >= 3 &&
      rawContent.length <= 66
    const emoji =
      rawContent === '' || rawContent === '+'
        ? '❤️'
        : rawContent === '-'
          ? '👎'
          : isShortcode
            ? rawContent
            : rawContent.slice(0, 16)

    const emojiUrl = resolveReactionEmoteSrc(emoji, ev.tags) ?? undefined
    const emojiLabel = getBuiltinEmoteByKey(emoji)?.label
    const blockHeight = extractEventBlockHeight(ev)
    entries.push({
      id: ev.id,
      createdAt: ev.created_at,
      emoji,
      ...(emojiUrl ? { emojiUrl } : {}),
      ...(emojiLabel ? { emojiLabel } : {}),
      targetEventId,
      targetPubkey,
      ...(blockHeight !== null ? { blockHeight } : {}),
    })
  }

  entries.sort((a, b) => b.createdAt - a.createdAt)
  return entries.slice(0, limit)
}

export function extractProfileLikedEntries(
  reactionEvents: readonly Event[],
  authorPubkey: string,
  limit = 80,
): ProfileReactionEntry[] {
  const positiveEvents = reactionEvents.filter((ev) => (ev?.content || '').trim() !== '-')
  const allEntries = buildProfileReactionEntries(
    positiveEvents,
    authorPubkey,
    Math.max(limit * 2, positiveEvents.length),
  )
  const seenTargets = new Set<string>()
  const deduped: ProfileReactionEntry[] = []
  for (const entry of allEntries) {
    if (seenTargets.has(entry.targetEventId)) continue
    seenTargets.add(entry.targetEventId)
    deduped.push(entry)
    if (deduped.length >= limit) break
  }
  return deduped
}

export function findProfileLiveStreams(
  liveStreams: Readonly<Record<string, { activity: LiveActivity; lastChatAt?: number }>>,
  activityEvents: readonly Event[],
  targetPubkey: string,
  nowSec = Math.floor(Date.now() / 1000),
): { activeLive: LiveActivity | null; streams: LiveActivity[] } {
  const targetClean = targetPubkey.trim().toLowerCase()
  if (!isValidHex64(targetClean)) return { activeLive: null, streams: [] }

  const candidates: Array<{ activity: LiveActivity; lastChatAt?: number }> = []
  for (const entry of Object.values(liveStreams)) {
    if (entry?.activity) {
      candidates.push({ activity: entry.activity, lastChatAt: entry.lastChatAt })
    }
  }
  for (const ev of activityEvents) {
    if (!ev || ev.kind !== 30311) continue
    const parsed = parseLiveActivity(ev)
    if (parsed) candidates.push({ activity: parsed })
  }

  const byATag = new Map<string, { activity: LiveActivity; lastChatAt?: number }>()
  for (const cand of candidates) {
    const act = cand.activity
    const matchesTarget =
      act.hostPubkey.toLowerCase() === targetClean ||
      act.streamerPubkey?.toLowerCase() === targetClean
    if (!matchesTarget) continue
    const aTag = buildLiveATag(act.hostPubkey, act.dTag)
    const prev = byATag.get(aTag)
    if (!prev || shouldAcceptLiveActivityUpdate(prev.activity, act)) {
      byATag.set(aTag, {
        activity: act,
        lastChatAt: cand.lastChatAt ?? prev?.lastChatAt,
      })
    } else if (cand.lastChatAt && !prev.lastChatAt) {
      prev.lastChatAt = cand.lastChatAt
    }
  }

  const sortedEntries = [...byATag.values()].sort((a, b) => {
    const aLive = isLiveStreamFresh(a, nowSec) ? 1 : 0
    const bLive = isLiveStreamFresh(b, nowSec) ? 1 : 0
    if (bLive !== aLive) return bLive - aLive
    if (aLive === 1) {
      const aViewers = a.activity.currentParticipants ?? 0
      const bViewers = b.activity.currentParticipants ?? 0
      if (bViewers !== aViewers) return bViewers - aViewers
    }
    return (b.activity.starts ?? b.activity.createdAt) - (a.activity.starts ?? a.activity.createdAt)
  })

  const activeLive =
    sortedEntries.find((entry) => isLiveStreamFresh(entry, nowSec))?.activity ?? null

  return {
    activeLive,
    streams: sortedEntries.map((entry) => entry.activity),
  }
}

export function buildProfileZapActivity(
  receivedEvents: readonly Event[],
  sentEvents: readonly Event[],
  profilePubkey: string,
  limit = 15,
): { entries: ProfileZapActivityEntry[]; receivedSats: number; sentSats: number } {
  const profileClean = profilePubkey.trim().toLowerCase()
  if (!isValidHex64(profileClean)) {
    return { entries: [], receivedSats: 0, sentSats: 0 }
  }

  const seen = new Set<string>()
  const all: ProfileZapActivityEntry[] = []
  let receivedSats = 0
  let sentSats = 0

  for (const ev of receivedEvents) {
    if (!ev || ev.kind !== 9735 || seen.has(ev.id)) continue
    const targetsUser = ev.tags.some(
      (t) => t[0] === 'p' && typeof t[1] === 'string' && t[1].trim().toLowerCase() === profileClean,
    )
    if (!targetsUser) continue
    const parsed = parseVerifiedZapReceipt(ev)
    if (!parsed) continue

    seen.add(ev.id)
    receivedSats += parsed.sats
    all.push({
      id: parsed.id,
      createdAt: parsed.createdAt,
      direction: 'received',
      counterpartyPubkey: parsed.senderPubkey,
      sats: parsed.sats,
      comment: parsed.comment,
      targetEventId: parsed.targetEventId,
      ...(parsed.blockHeight != null ? { blockHeight: parsed.blockHeight } : {}),
    })
  }

  for (const ev of sentEvents) {
    if (!ev || ev.kind !== 9735 || seen.has(ev.id)) continue
    const parsed = parseVerifiedZapReceipt(ev)
    if (!parsed) continue
    if (parsed.senderPubkey !== profileClean || !parsed.recipientPubkey) continue

    seen.add(ev.id)
    sentSats += parsed.sats
    all.push({
      id: parsed.id,
      createdAt: parsed.createdAt,
      direction: 'sent',
      counterpartyPubkey: parsed.recipientPubkey,
      sats: parsed.sats,
      comment: parsed.comment,
      targetEventId: parsed.targetEventId,
      ...(parsed.blockHeight != null ? { blockHeight: parsed.blockHeight } : {}),
    })
  }

  all.sort((a, b) => b.createdAt - a.createdAt)
  return { entries: all.slice(0, limit), receivedSats, sentSats }
}

export function buildProfileReceivedAndSentZaps(
  receivedEvents: readonly Event[],
  sentEvents: readonly Event[],
  profilePubkey: string,
): {
  received: ProfileZapActivityEntry[]
  sent: ProfileZapActivityEntry[]
  receivedSats: number
  sentSats: number
} {
  const profileClean = profilePubkey.trim().toLowerCase()
  if (!isValidHex64(profileClean)) {
    return { received: [], sent: [], receivedSats: 0, sentSats: 0 }
  }

  const seenReceived = new Set<string>()
  const received: ProfileZapActivityEntry[] = []
  let receivedSats = 0

  for (const ev of receivedEvents) {
    if (!ev || ev.kind !== 9735 || seenReceived.has(ev.id)) continue
    seenReceived.add(ev.id)
    const targetsUser = ev.tags.some(
      (t) => t[0] === 'p' && typeof t[1] === 'string' && t[1].trim().toLowerCase() === profileClean,
    )
    if (!targetsUser) continue
    const parsed = parseVerifiedZapReceipt(ev)
    if (!parsed) continue
    receivedSats += parsed.sats
    received.push({
      id: parsed.id,
      createdAt: parsed.createdAt,
      direction: 'received',
      counterpartyPubkey: parsed.senderPubkey,
      sats: parsed.sats,
      comment: parsed.comment,
      targetEventId: parsed.targetEventId,
      ...(parsed.blockHeight != null ? { blockHeight: parsed.blockHeight } : {}),
    })
  }

  const seenSent = new Set<string>()
  const sent: ProfileZapActivityEntry[] = []
  let sentSats = 0

  for (const ev of sentEvents) {
    if (!ev || ev.kind !== 9735 || seenSent.has(ev.id)) continue
    seenSent.add(ev.id)
    const parsed = parseVerifiedZapReceipt(ev)
    if (!parsed) continue
    if (parsed.senderPubkey !== profileClean || !parsed.recipientPubkey) continue
    sentSats += parsed.sats
    sent.push({
      id: parsed.id,
      createdAt: parsed.createdAt,
      direction: 'sent',
      counterpartyPubkey: parsed.recipientPubkey,
      sats: parsed.sats,
      comment: parsed.comment,
      targetEventId: parsed.targetEventId,
      ...(parsed.blockHeight != null ? { blockHeight: parsed.blockHeight } : {}),
    })
  }

  received.sort((a, b) => b.createdAt - a.createdAt)
  sent.sort((a, b) => b.createdAt - a.createdAt)

  return { received, sent, receivedSats, sentSats }
}

/** Collect unique note IDs for Profile reaction/reply/repost/zap lookups in display priority order. */
export function collectProfileMetadataTargetIds(
  events: readonly Event[],
  repostTargets: readonly Event[] = [],
  maxIds = 120,
): string[] {
  const sorted = [...events].sort((a, b) => b.created_at - a.created_at)
  const repostTargetById = new Map<string, Event>()
  for (const rt of repostTargets) {
    if (rt?.id) repostTargetById.set(rt.id.toLowerCase(), rt)
  }

  const topLevelIds: string[] = []
  const repostIds: string[] = []
  const replyIds: string[] = []

  for (const ev of sorted) {
    if (!ev?.id) continue
    if (ev.kind === 6) {
      const targetTagId = ev.tags.find((t) => t[0] === 'e' && t[1])?.[1]?.trim().toLowerCase()
      const matchedTarget = targetTagId ? repostTargetById.get(targetTagId) : undefined
      const resolvedId = (matchedTarget?.id ?? targetTagId)?.trim().toLowerCase()
      if (resolvedId && isValidHex64(resolvedId)) repostIds.push(resolvedId)
    } else if (ev.kind === 1 && !isTopLevelNote(ev)) {
      const id = ev.id.trim().toLowerCase()
      if (isValidHex64(id)) replyIds.push(id)
    } else {
      const id = ev.id.trim().toLowerCase()
      if (isValidHex64(id)) topLevelIds.push(id)
    }
  }

  const out: string[] = []
  const seen = new Set<string>()
  const cap = Math.max(1, Math.floor(maxIds))
  for (const id of [...topLevelIds, ...repostIds, ...replyIds]) {
    if (seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= cap) break
  }
  return out
}

/** Split a flat list into fixed-size chunks for bounded Nostr relay `#e` queries. */
export function chunkIds<T>(items: readonly T[], chunkSize = 12): T[][] {
  const size = Math.max(1, Math.floor(chunkSize))
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}
