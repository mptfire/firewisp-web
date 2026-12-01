import * as nip19 from 'nostr-tools/nip19'
import { verifyEvent, type Event } from 'nostr-tools/pure'
import { isValidHex64, sanitizeHttpUrl } from '../sanitize'
import { parseNoteContent, type MediaAttachment } from './content'
import { parseBolt11AmountSats } from './nip57'
import type { CachedRelayList } from './relayHealth'
import { cleanTrackingUrl } from './urlClean'

const PROFILE_NOTE_KINDS = new Set([1, 6, 20, 21, 22])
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
    if (!targetsUser || !verifyEvent(ev)) continue

    const bolt11 = ev.tags.find((t) => t[0] === 'bolt11' && t[1])?.[1]
    const rawSats = bolt11 ? (parseBolt11AmountSats(bolt11) ?? 0) : 0
    if (rawSats <= 0) continue

    let sats = rawSats
    let senderPubkey = ev.pubkey.toLowerCase()
    let comment: string | undefined
    let targetEventId = ev.tags
      .find((t) => t[0] === 'e' && typeof t[1] === 'string' && isValidHex64(t[1]))?.[1]
      ?.trim()
      .toLowerCase()

    const desc = ev.tags.find((t) => t[0] === 'description' && t[1])?.[1]
    if (desc) {
      try {
        const parsed = JSON.parse(desc) as { pubkey?: unknown; content?: unknown; tags?: unknown }
        if (typeof parsed.pubkey === 'string' && isValidHex64(parsed.pubkey)) {
          senderPubkey = parsed.pubkey.trim().toLowerCase()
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

    if (sats <= 0) continue

    totalSats += sats
    entries.push({
      id: ev.id,
      createdAt: ev.created_at,
      senderPubkey,
      sats,
      comment,
      targetEventId,
    })
  }

  entries.sort((a, b) => b.createdAt - a.createdAt)
  return { entries, totalSats }
}
