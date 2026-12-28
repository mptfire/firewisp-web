import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import { isPublicHostname, isValidHex64, sanitizePublicHttpsUrl, sanitizePublicRelayUrl } from '../sanitize'

export const KIND_LIVE_ACTIVITY = 30311
export const KIND_AUDIO_SPACE = 30312
export const KIND_LIVE_CHAT_MESSAGE = 1311
export const KIND_LIVE_RAID = 1312
export const KIND_LIVE_CLIP = 1313
export const KIND_ZAP_GOAL = 9041

export const LIVELIER_DISCOVERY_RELAY = 'wss://livestream.livelier.live'
export const LIVELIER_CHAT_RELAY = 'wss://livechat.livelier.live'

export const LIVE_DISCOVERY_RELAYS = [
  'wss://relay.snort.social',
  'wss://relay.primal.net',
  'wss://relay.damus.io',
  'wss://relay.ditto.pub',
]

export interface LiveActivity {
  eventId: string
  dTag: string
  hostPubkey: string
  streamerPubkey?: string
  title?: string
  summary?: string
  image?: string
  status?: 'live' | 'planned' | 'ended' | string
  serviceUrl?: string
  streamingUrl?: string
  whepUrl?: string
  recordingUrl?: string
  starts?: number
  ends?: number
  currentParticipants?: number
  participants: Array<{ pubkey: string; role?: string }>
  hashtags?: string[]
  goalEventId?: string
  contentWarning?: string
  isNsfw?: boolean
  relayHints: string[]
  createdAt: number
}

function clip(val: string | undefined, max: number): string | undefined {
  if (!val) return undefined
  const t = val.trim()
  return t ? t.slice(0, max) : undefined
}

export function buildLiveATag(hostPubkey: string, dTag: string): string {
  return `${KIND_LIVE_ACTIVITY}:${hostPubkey.toLowerCase()}:${dTag}`
}

/**
 * Decodes a kind:30311 addressable `a` tag (`30311:<hostPubkey>:<dTag>`) into a live `naddr`.
 * Used to route notifications about live-stream chat messages (kind:1311) to the live stream chat
 * instead of an empty `/e/<id>` note thread.
 */
export function liveNaddrFromATag(aTag?: string | null): string | null {
  const raw = (aTag || '').trim()
  const parts = raw.split(':')
  if (parts.length < 3 || parts[0] !== String(KIND_LIVE_ACTIVITY)) return null
  const host = parts[1].toLowerCase()
  const dTag = parts.slice(2).join(':').trim()
  if (!isValidHex64(host) || !dTag) return null
  return encodeLiveNaddr(host, dTag)
}

export function parseLiveActivity(event: Pick<Event, 'id' | 'kind' | 'pubkey' | 'tags' | 'created_at'>): LiveActivity | null {
  if (event.kind !== KIND_LIVE_ACTIVITY) return null
  const dTag = event.tags.find((t) => t[0] === 'd' && t[1])?.[1]?.trim()
  if (!dTag) return null

  const getTag = (name: string) => event.tags.find((t) => t[0] === name && t[1])?.[1]

  const title = clip(getTag('title'), 140)
  const summary = clip(getTag('summary'), 600)
  const image =
    sanitizePublicHttpsUrl(getTag('image')) ||
    sanitizePublicHttpsUrl(getTag('thumb')) ||
    undefined
  const status = getTag('status')?.trim().toLowerCase()
  // Events may include multiple `streaming` tags (e.g., moq:// + https://.../live.m3u8 or .../whep);
  // keep WHEP low-latency URL separately while preferring playable HLS/video URLs for fallback.
  const streamingCandidates = event.tags
    .filter((t) => t[0] === 'streaming' && t[1])
    .map((t) => sanitizePublicHttpsUrl(t[1]))
    .filter((u): u is string => Boolean(u))
  const whepCandidates = event.tags
    .filter((t) => t[0] === 'whep' && t[1])
    .map((t) => sanitizePublicHttpsUrl(t[1]))
    .filter((u): u is string => Boolean(u))
  const whepUrl =
    whepCandidates[0] || streamingCandidates.find((u) => isWhepStreamUrl(u)) || undefined
  const streamingUrl =
    streamingCandidates.find((u) => !isWhepStreamUrl(u) && isPlayableStreamUrl(u)) ||
    streamingCandidates.find((u) => isPlayableStreamUrl(u)) ||
    streamingCandidates[0] ||
    undefined
  const recordingUrl = sanitizePublicHttpsUrl(getTag('recording')) || undefined

  const rawCount = getTag('current_participants')
  const parsedCount = rawCount ? parseInt(rawCount, 10) : NaN
  const currentParticipants = Number.isFinite(parsedCount) && parsedCount >= 0 ? parsedCount : undefined

  const rawStarts = getTag('starts')
  const parsedStarts = rawStarts ? parseInt(rawStarts, 10) : NaN
  const starts = Number.isFinite(parsedStarts) && parsedStarts > 0 ? parsedStarts : undefined

  const rawEnds = getTag('ends')
  const parsedEnds = rawEnds ? parseInt(rawEnds, 10) : NaN
  const ends = Number.isFinite(parsedEnds) && parsedEnds > 0 ? parsedEnds : undefined

  const participants: Array<{ pubkey: string; role?: string }> = []
  let streamerPubkey: string | undefined
  for (const t of event.tags) {
    if (t[0] !== 'p' || !t[1] || !isValidHex64(t[1])) continue
    const pk = t[1].toLowerCase()
    const role = t[3]?.trim()
    participants.push({ pubkey: pk, role })
    if (!streamerPubkey && role && role.toLowerCase() === 'host') {
      streamerPubkey = pk
    }
  }

  const relayHints: string[] = []
  const seenRelays = new Set<string>()
  for (const t of event.tags) {
    if (t[0] !== 'relays' && t[0] !== 'relay' && t[0] !== 'r') continue
    const vals = t[0] === 'relays' ? t.slice(1) : [t[1]]
    for (const raw of vals) {
      const clean = sanitizePublicRelayUrl(raw)
      if (clean && !seenRelays.has(clean)) {
        seenRelays.add(clean)
        relayHints.push(clean)
      }
    }
  }

  const hashtags: string[] = []
  const seenTags = new Set<string>()
  for (const t of event.tags) {
    if (t[0] !== 't' || !t[1]) continue
    const clean = t[1].trim().replace(/^#+/, '').toLowerCase()
    if (clean && clean.length <= 32 && !seenTags.has(clean)) {
      seenTags.add(clean)
      hashtags.push(clean)
      if (hashtags.length >= 10) break
    }
  }
  const serviceUrl = deriveListeningPartyServiceUrl(event, dTag, hashtags)
  const rawGoal = getTag('goal')?.trim().toLowerCase()
  const goalEventId = rawGoal && isValidHex64(rawGoal) ? rawGoal : undefined
  const cwTag = event.tags.find((t) => t[0] === 'content-warning')
  const contentWarning = cwTag ? (cwTag[1]?.trim() || 'NSFW') : undefined
  const isNsfw = detectNsfwLiveActivity({ title, summary, hashtags, contentWarning })

  return {
    eventId: event.id,
    dTag,
    hostPubkey: event.pubkey.toLowerCase(),
    streamerPubkey,
    title,
    summary,
    image,
    status,
    serviceUrl,
    streamingUrl,
    whepUrl,
    recordingUrl,
    starts,
    ends,
    currentParticipants,
    participants,
    hashtags,
    ...(goalEventId ? { goalEventId } : {}),
    ...(contentWarning ? { contentWarning } : {}),
    isNsfw,
    relayHints: relayHints.slice(0, 8),
    createdAt: event.created_at,
  }
}

const NSFW_TAG_SET = new Set(['nsfw', '18+', 'adult', 'explicit', 'xxx', 'lewd', 'porn', 'erotic'])
const NSFW_TITLE_RE = /(?:🔞|\bnsfw\b|\b18\+\b)/i

export function detectNsfwLiveActivity(input: {
  title?: string
  summary?: string
  hashtags?: readonly string[]
  contentWarning?: string
}): boolean {
  if (input.contentWarning !== undefined) return true
  if (input.hashtags?.some((t) => NSFW_TAG_SET.has(t.trim().toLowerCase()))) return true
  if (input.title && NSFW_TITLE_RE.test(input.title)) return true
  return false
}

export function isLiveActivityNsfw(activity: LiveActivity): boolean {
  return Boolean(activity.isNsfw || detectNsfwLiveActivity(activity))
}

export function getReplayTimestamp(activity: LiveActivity): number {
  return activity.ends ?? activity.starts ?? activity.createdAt
}

export interface LiveReplayItem {
  aTag: string
  activity: LiveActivity
  sourceRelay: string
  naddr: string
  timestamp: number
}

export function sortReplaysByRecency(items: readonly LiveReplayItem[]): LiveReplayItem[] {
  return [...items].sort((a, b) => b.timestamp - a.timestamp)
}

export function getChatActivityRef(event: Pick<Event, 'kind' | 'tags'>): string | null {
  if (event.kind !== KIND_LIVE_CHAT_MESSAGE) return null
  const aTag = event.tags.find((t) => t[0] === 'a' && t[1])?.[1]?.trim()
  if (!aTag || !aTag.startsWith(`${KIND_LIVE_ACTIVITY}:`)) return null
  const firstSep = aTag.indexOf(':')
  const secondSep = aTag.indexOf(':', firstSep + 1)
  if (secondSep <= firstSep + 1) return null
  const pubkey = aTag.slice(firstSep + 1, secondSep)
  const dTag = aTag.slice(secondSep + 1)
  if (!isValidHex64(pubkey) || !dTag) return null
  return buildLiveATag(pubkey, dTag)
}

export function encodeLiveNaddr(hostPubkey: string, dTag: string, relays: string[] = []): string {
  return nip19.naddrEncode({
    kind: KIND_LIVE_ACTIVITY,
    pubkey: hostPubkey.toLowerCase(),
    identifier: dTag,
    relays: relays.slice(0, 4),
  })
}

export function decodeLiveNaddr(raw: string): {
  hostPubkey: string
  dTag: string
  relays: string[]
} | null {
  const clean = raw.trim().replace(/^nostr:/i, '')
  if (!clean) return null
  try {
    const dec = nip19.decode(clean)
    if (dec.type === 'naddr' && dec.data.kind === KIND_LIVE_ACTIVITY && isValidHex64(dec.data.pubkey)) {
      const relays = (dec.data.relays || [])
        .map((r) => sanitizePublicRelayUrl(r))
        .filter((r): r is string => Boolean(r))
      return {
        hostPubkey: dec.data.pubkey.toLowerCase(),
        dTag: dec.data.identifier,
        relays,
      }
    }
  } catch {
    // not naddr
  }
  return null
}

function parseLiveATagValue(raw?: string | null): { hostPubkey: string; dTag: string; aTag: string } | null {
  const clean = (raw || '').trim()
  if (!clean.startsWith(`${KIND_LIVE_ACTIVITY}:`)) return null
  const firstSep = clean.indexOf(':')
  const secondSep = clean.indexOf(':', firstSep + 1)
  if (secondSep <= firstSep + 1) return null
  const hostPubkey = clean.slice(firstSep + 1, secondSep).toLowerCase()
  const dTag = clean.slice(secondSep + 1).trim()
  if (!isValidHex64(hostPubkey) || !dTag) return null
  return { hostPubkey, dTag, aTag: buildLiveATag(hostPubkey, dTag) }
}

export interface LiveRaidEvent {
  id: string
  pubkey: string
  direction: 'outgoing' | 'incoming'
  sourceATag: string
  targetATag: string
  targetHostPubkey: string
  targetDTag: string
  targetRelayHint?: string
  targetNaddr: string
  sourceNaddr: string
  message: string
  createdAt: number
  /**
   * True ONLY when direction === 'outgoing', the raid signer matches the source stream's
   * hostPubkey or streamerPubkey (anti-hijack invariant), target != source, and the event
   * is fresh enough to trigger a viewer countdown redirect.
   */
  canAutoRaid: boolean
}

/**
 * Parses a NIP-53 Raid event (`kind: 1312`) relative to the currently viewed stream.
 * Enforces mandatory `ev.pubkey == sourceHost || sourceStreamer` anti-hijack verification
 * before allowing `canAutoRaid`.
 */
export function parseLiveRaid(
  ev: Pick<Event, 'id' | 'kind' | 'pubkey' | 'tags' | 'content' | 'created_at'>,
  currentStream: {
    aTag: string
    hostPubkey: string
    streamerPubkey?: string
  },
  opts?: {
    nowSec?: number
    maxAgeSec?: number
  },
): LiveRaidEvent | null {
  if (ev.kind !== KIND_LIVE_RAID) return null
  const signerPk = ev.pubkey.trim().toLowerCase()
  if (!isValidHex64(signerPk)) return null

  const aTags = ev.tags.filter((t) => t[0] === 'a' && typeof t[1] === 'string')
  const rootTag = aTags.find((t) => t[3]?.trim().toLowerCase() === 'root')
  const mentionTag = aTags.find((t) => t[3]?.trim().toLowerCase() === 'mention')
  if (!rootTag || !mentionTag) return null

  const sourceRef = parseLiveATagValue(rootTag[1])
  const targetRef = parseLiveATagValue(mentionTag[1])
  if (!sourceRef || !targetRef) return null
  if (sourceRef.aTag === targetRef.aTag) return null

  const currentRef = parseLiveATagValue(currentStream.aTag)
  if (!currentRef) return null

  let direction: 'outgoing' | 'incoming'
  if (sourceRef.aTag === currentRef.aTag) {
    direction = 'outgoing'
  } else if (targetRef.aTag === currentRef.aTag) {
    direction = 'incoming'
  } else {
    return null
  }

  const targetRelayHint = sanitizePublicRelayUrl(mentionTag[2]) || undefined
  const sourceRelayHint = sanitizePublicRelayUrl(rootTag[2]) || undefined
  const targetNaddr = encodeLiveNaddr(
    targetRef.hostPubkey,
    targetRef.dTag,
    targetRelayHint ? [targetRelayHint] : [],
  )
  const sourceNaddr = encodeLiveNaddr(
    sourceRef.hostPubkey,
    sourceRef.dTag,
    sourceRelayHint ? [sourceRelayHint] : [],
  )

  const allowedSigners = new Set<string>([currentStream.hostPubkey.toLowerCase()])
  if (currentStream.streamerPubkey && isValidHex64(currentStream.streamerPubkey)) {
    allowedSigners.add(currentStream.streamerPubkey.toLowerCase())
  }
  const isAuthorizedSourceHost = allowedSigners.has(signerPk)

  const nowSec = opts?.nowSec ?? Math.floor(Date.now() / 1000)
  const maxAgeSec = opts?.maxAgeSec ?? 120
  const isRecent = Math.abs(nowSec - ev.created_at) <= maxAgeSec

  return {
    id: ev.id,
    pubkey: signerPk,
    direction,
    sourceATag: sourceRef.aTag,
    targetATag: targetRef.aTag,
    targetHostPubkey: targetRef.hostPubkey,
    targetDTag: targetRef.dTag,
    targetRelayHint,
    targetNaddr,
    sourceNaddr,
    message: (ev.content || '').trim().slice(0, 200),
    createdAt: ev.created_at,
    canAutoRaid: direction === 'outgoing' && isAuthorizedSourceHost && isRecent,
  }
}

export function buildLiveRaidEventTemplate(params: {
  sourceATag: string
  sourceRelay?: string
  targetATag: string
  targetRelay?: string
  targetHostPubkey: string
  message?: string
  createdAt?: number
}): { kind: number; created_at: number; tags: string[][]; content: string } {
  const src = parseLiveATagValue(params.sourceATag)
  const tgt = parseLiveATagValue(params.targetATag)
  if (!src || !tgt) {
    throw new Error('Invalid source or target live stream coordinate')
  }
  if (src.aTag === tgt.aTag) {
    throw new Error('Cannot raid the same stream')
  }
  const cleanTargetHost = params.targetHostPubkey.trim().toLowerCase()
  if (!isValidHex64(cleanTargetHost)) {
    throw new Error('Invalid target host pubkey')
  }
  const srcRelay = sanitizePublicRelayUrl(params.sourceRelay) || ''
  const tgtRelay = sanitizePublicRelayUrl(params.targetRelay) || ''

  return {
    kind: KIND_LIVE_RAID,
    created_at: params.createdAt ?? Math.floor(Date.now() / 1000),
    tags: [
      ['a', src.aTag, srcRelay, 'root'],
      ['a', tgt.aTag, tgtRelay, 'mention'],
      ['p', cleanTargetHost],
    ],
    content: (params.message || '').trim().slice(0, 140),
  }
}

export interface LiveClipItem {
  id: string
  pubkey: string
  title: string
  content: string
  mediaUrl: string
  thumbUrl?: string
  streamATag?: string
  streamNaddr?: string
  createdAt: number
}

/**
 * Parses a NIP-53 Stream Clip (`kind: 1313`) with strict HTTPS media URL validation.
 */
export function parseLiveClip(
  ev: Pick<Event, 'id' | 'kind' | 'pubkey' | 'tags' | 'content' | 'created_at'>,
): LiveClipItem | null {
  if (ev.kind !== KIND_LIVE_CLIP) return null
  const rRaw = ev.tags.find((t) => t[0] === 'r' && t[1])?.[1]
  const mediaUrl = sanitizePublicHttpsUrl(rRaw)
  if (!mediaUrl) return null

  const title =
    clip(ev.tags.find((t) => t[0] === 'title' && t[1])?.[1], 140) ||
    clip(ev.content, 80) ||
    'Stream Clip'
  const thumbUrl =
    sanitizePublicHttpsUrl(ev.tags.find((t) => t[0] === 'thumb' && t[1])?.[1]) ||
    sanitizePublicHttpsUrl(ev.tags.find((t) => t[0] === 'image' && t[1])?.[1]) ||
    undefined
  const aTagRaw = ev.tags.find((t) => t[0] === 'a' && t[1])?.[1]
  const aRef = parseLiveATagValue(aTagRaw)
  const relayHint = sanitizePublicRelayUrl(ev.tags.find((t) => t[0] === 'a' && t[1])?.[2])

  return {
    id: ev.id,
    pubkey: ev.pubkey.toLowerCase(),
    title,
    content: (ev.content || '').trim().slice(0, 400),
    mediaUrl,
    thumbUrl,
    ...(aRef
      ? {
          streamATag: aRef.aTag,
          streamNaddr: encodeLiveNaddr(
            aRef.hostPubkey,
            aRef.dTag,
            relayHint ? [relayHint] : [],
          ),
        }
      : {}),
    createdAt: ev.created_at,
  }
}

export interface RankableLiveStream {
  activity: Pick<LiveActivity, 'hostPubkey' | 'streamerPubkey' | 'currentParticipants' | 'createdAt'>
  chatters: string[]
}

export interface FreshnessLiveStream {
  activity: Pick<LiveActivity, 'status' | 'streamingUrl' | 'whepUrl' | 'ends' | 'createdAt'>
  chatters?: string[]
  lastChatAt?: number
}

const NON_STREAM_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'twitch.tv',
  'www.twitch.tv',
  'x.com',
  'twitter.com',
  'kick.com',
  'www.kick.com',
  'rumble.com',
  'njump.me',
  'nostr.com',
])

/**
 * Detects whether a sanitized HTTPS stream URL points to a WebRTC-HTTP Egress Protocol (WHEP) endpoint.
 */
export function isWhepStreamUrl(rawUrl?: string | null): boolean {
  if (!rawUrl) return false
  const safe = sanitizePublicHttpsUrl(rawUrl)
  if (!safe) return false
  try {
    const u = new URL(safe)
    const path = u.pathname.toLowerCase()
    if (/(^|\/)whep(\/|$)/.test(path)) return true
    if (u.searchParams.has('whep')) return true
    if (u.hostname.toLowerCase().startsWith('whep.') && !/\.m3u8(\?.*)?$/i.test(path)) return true
    return false
  } catch {
    return false
  }
}

/**
 * Rejects obvious HTML webpage URLs placed in NIP-53 `streaming` tags that cannot play in HLS/video players.
 */
export function isPlayableStreamUrl(rawUrl?: string | null): boolean {
  if (!rawUrl) return false
  const safe = sanitizePublicHttpsUrl(rawUrl)
  if (!safe) return false
  try {
    const u = new URL(safe)
    const host = u.hostname.toLowerCase()
    if (NON_STREAM_HOSTS.has(host)) return false
    if (/\.(html?|php|asp|aspx)$/i.test(u.pathname)) return false
    return true
  } catch {
    return false
  }
}

/**
 * Tombstone-aware comparison so an older `live` event from a lagging relay can never resurrect
 * a stream after a newer (or same-second) `ended` / `planned` event has already been observed.
 */
export function shouldAcceptLiveActivityUpdate(
  existing: { createdAt: number; status?: string } | undefined,
  incoming: { createdAt: number; status?: string },
): boolean {
  if (!existing) return true
  if (incoming.createdAt > existing.createdAt) return true
  if (incoming.createdAt < existing.createdAt) return false
  // Equal timestamp tie-breaker: non-live (ended/planned) beats live
  return existing.status === 'live' && incoming.status !== 'live'
}

export const LIVE_HEARTBEAT_MAX_AGE_SEC = 2 * 3600
export const LIVE_CHAT_GRACE_MAX_AGE_SEC = 3 * 3600
export const LIVE_RECENT_CHAT_WINDOW_SEC = 30 * 60

/**
 * Zero-privacy-leak liveness gate: checks NIP-53 status, playable HTTPS URL, `ends` expiry,
 * and heartbeat freshness (2h default, or 3h if chat was active within the last 30 min).
 */
export function isLiveStreamFresh(
  stream: FreshnessLiveStream,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  const { activity } = stream
  if (activity.status !== 'live') return false
  if (!isPlayableStreamUrl(activity.streamingUrl) && !isWhepStreamUrl(activity.whepUrl)) return false
  if (activity.ends && activity.ends > 0 && activity.ends <= nowSec) return false
  // Reject far-future created_at timestamps trying to stay "fresh" indefinitely
  if (activity.createdAt > nowSec + 300) return false

  const ageSec = nowSec - activity.createdAt
  if (ageSec <= LIVE_HEARTBEAT_MAX_AGE_SEC) return true
  if (
    ageSec <= LIVE_CHAT_GRACE_MAX_AGE_SEC &&
    stream.lastChatAt &&
    nowSec - stream.lastChatAt <= LIVE_RECENT_CHAT_WINDOW_SEC
  ) {
    return true
  }
  return false
}

export function isStreamFollowed(
  activity: Pick<LiveActivity, 'hostPubkey' | 'streamerPubkey'>,
  followSet: ReadonlySet<string>,
): boolean {
  if (followSet.size === 0) return false
  const hostPk = activity.hostPubkey.toLowerCase()
  if (followSet.has(hostPk)) return true
  const streamerPk = activity.streamerPubkey?.toLowerCase()
  return Boolean(streamerPk && followSet.has(streamerPk))
}

export function getStreamPrimaryPubkey(
  activity: Pick<LiveActivity, 'hostPubkey' | 'streamerPubkey'>,
): string {
  return (activity.streamerPubkey || activity.hostPubkey).toLowerCase()
}

/**
 * Ranks live streams in preferred order:
 * 1. Streamers in the user's follow list first
 * 2. Highest Nostr follower count (NIP-45 kind-3 COUNT)
 * 3. Most active viewers / chatters
 * 4. Most recently started
 */
export function sortLiveStreams<T extends RankableLiveStream>(
  streams: T[],
  followSet: ReadonlySet<string>,
  followerCounts: Readonly<Record<string, number>>,
): T[] {
  return [...streams].sort((a, b) => {
    const followedA = isStreamFollowed(a.activity, followSet) ? 1 : 0
    const followedB = isStreamFollowed(b.activity, followSet) ? 1 : 0
    if (followedB !== followedA) return followedB - followedA

    const pkA = getStreamPrimaryPubkey(a.activity)
    const pkB = getStreamPrimaryPubkey(b.activity)
    const followersA = followerCounts[pkA] ?? followerCounts[a.activity.hostPubkey.toLowerCase()] ?? 0
    const followersB = followerCounts[pkB] ?? followerCounts[b.activity.hostPubkey.toLowerCase()] ?? 0
    if (followersB !== followersA) return followersB - followersA

    const activityA = (a.activity.currentParticipants || 0) + a.chatters.length
    const activityB = (b.activity.currentParticipants || 0) + b.chatters.length
    if (activityB !== activityA) return activityB - activityA

    return b.activity.createdAt - a.activity.createdAt
  })
}

/**
 * Builds the `kind: 1` note content and NIP-18/NIP-53 reference tags for sharing a live stream on Nostr.
 */
export function buildShareStreamNotePayload(params: {
  comment: string
  naddr: string
  hostPubkey: string
  streamerPubkey?: string
  dTag: string
  relayHint?: string
}): { content: string; extraTags: string[][] } {
  const cleanNaddr = params.naddr.trim().replace(/^nostr:/i, '')
  const nostrRef = `nostr:${cleanNaddr}`
  const cleanComment = params.comment.trim()
  const alreadyHasRef =
    cleanComment.toLowerCase().includes(cleanNaddr.toLowerCase())
  const content = !cleanComment
    ? nostrRef
    : alreadyHasRef
      ? cleanComment
      : `${cleanComment}\n\n${nostrRef}`

  const aTag = buildLiveATag(params.hostPubkey, params.dTag)
  const safeRelay = sanitizePublicRelayUrl(params.relayHint) || ''
  const extraTags: string[][] = [
    safeRelay ? ['q', aTag, safeRelay] : ['q', aTag],
    safeRelay ? ['a', aTag, safeRelay] : ['a', aTag],
  ]

  const pSeen = new Set<string>()
  for (const rawPk of [params.streamerPubkey, params.hostPubkey]) {
    if (!rawPk) continue
    const pk = rawPk.toLowerCase()
    if (isValidHex64(pk) && !pSeen.has(pk)) {
      pSeen.add(pk)
      extraTags.push(['p', pk])
    }
  }

  return { content, extraTags }
}

export interface LiveSnapshotInput {
  aTagValue?: string
  activity: LiveActivity
  lastChatAt?: number
}

/**
 * Returns active fresh live stream entries filtered by muted hosts/streamers, used identically
 * by navigation live badges and Live shelves.
 */
export function filterActiveLiveStreams<T extends LiveSnapshotInput>(
  liveStreams: Readonly<Record<string, T>>,
  mutedPubkeys: Iterable<string>,
  nowSec = Math.floor(Date.now() / 1000),
  excludeATag?: string,
): T[] {
  const mutedSet = new Set<string>()
  for (const p of mutedPubkeys) {
    if (p) mutedSet.add(p.toLowerCase())
  }
  const out: T[] = []
  for (const entry of Object.values(liveStreams)) {
    if (excludeATag && entry.aTagValue === excludeATag) continue
    if (!isLiveStreamFresh(entry, nowSec)) continue
    const primaryPk = getStreamPrimaryPubkey(entry.activity).toLowerCase()
    if (mutedSet.has(primaryPk) || mutedSet.has(entry.activity.hostPubkey.toLowerCase())) {
      continue
    }
    out.push(entry)
  }
  return out
}

export interface StreamZapperSummary {
  pubkey: string
  totalSats: number
  zapCount: number
  lastZapAt: number
}

/**
 * Ranks stream zappers by total sats descending (ties broken by zap count, then most recent zap).
 */
export function rankTopZappers(
  zappers: Readonly<Record<string, StreamZapperSummary>>,
  limit = 10,
): StreamZapperSummary[] {
  return Object.values(zappers)
    .filter((z) => z.totalSats > 0)
    .sort(
      (a, b) =>
        b.totalSats - a.totalSats || b.zapCount - a.zapCount || b.lastZapAt - a.lastZapAt,
    )
    .slice(0, limit)
}

export interface StreamScrapZapperSummary {
  pubkey: string
  /** Total Scraps in grains (base-10 string, BigInt-safe). */
  totalGrains: string
  scrapCount: number
  lastScrapAt: number
}

/** Ranks stream Scrappers by total grains descending (ties: scrap count, then most recent). */
export function rankTopScrapZappers(
  zappers: Readonly<Record<string, StreamScrapZapperSummary>>,
  limit = 10,
): StreamScrapZapperSummary[] {
  return Object.values(zappers)
    .filter((z) => {
      try {
        return BigInt(z.totalGrains || '0') > 0n
      } catch {
        return false
      }
    })
    .sort((a, b) => {
      const diff = BigInt(b.totalGrains || '0') - BigInt(a.totalGrains || '0')
      if (diff !== 0n) return diff > 0n ? 1 : -1
      return b.scrapCount - a.scrapCount || b.lastScrapAt - a.lastScrapAt
    })
    .slice(0, limit)
}

export const AUDIO_SPACE_HEARTBEAT_MAX_AGE_SEC = 4 * 3600

const AUDIO_FILE_RE = /\.(?:mp3|ogg|oga|opus|m4a|aac|flac|wav)(?:[?#].*)?$/i
const CLIENT_HOST_RE = /^[a-z0-9.-]+$/
export const LISTENING_PARTY_TAGS = new Set([
  'ostrify-listening-room-v1',
  'listening-party',
  'listening-room',
])
const AUDIO_SPACE_TAGS = new Set([
  'audio',
  'space',
  'spaces',
  'radio',
  'podcast',
  'nostrnests',
  'cornychat',
  ...LISTENING_PARTY_TAGS,
])

function deriveListeningPartyServiceUrl(
  event: Pick<Event, 'pubkey' | 'tags'>,
  dTag: string,
  hashtags: readonly string[],
): string | undefined {
  const explicitService = event.tags.find((t) => t[0] === 'service' && t[1])?.[1]
  const cleanExplicit = sanitizePublicHttpsUrl(explicitService)
  if (cleanExplicit) return cleanExplicit

  if (!hashtags.includes('ostrify-listening-room-v1') || !isValidHex64(event.pubkey)) {
    return undefined
  }
  const rawClientHost = event.tags
    .find((t) => t[0] === 'client' && t[1])?.[1]
    ?.trim()
    .toLowerCase()
  if (!rawClientHost || !CLIENT_HOST_RE.test(rawClientHost) || !isPublicHostname(rawClientHost)) {
    return undefined
  }
  return (
    sanitizePublicHttpsUrl(
      `https://${rawClientHost}/rooms/${encodeURIComponent(dTag)}?host=${event.pubkey.toLowerCase()}`,
    ) ?? undefined
  )
}

export interface AudioSpace {
  kind: 30312 | 30311
  eventId: string
  aTag: string
  dTag: string
  hostPubkey: string
  streamerPubkey?: string
  title?: string
  summary?: string
  image?: string
  status?: string
  serviceUrl?: string
  streamingUrl?: string
  starts?: number
  ends?: number
  currentParticipants?: number
  participants: Array<{ pubkey: string; role?: string }>
  hashtags: string[]
  relayHints: string[]
  createdAt: number
}

export function buildAudioSpaceATag(hostPubkey: string, dTag: string): string {
  return `${KIND_AUDIO_SPACE}:${hostPubkey.toLowerCase()}:${dTag}`
}

/**
 * Parses a NIP-53 Audio Space (`kind: 30312`) event into a normalized `AudioSpace` entry.
 */
export function parseAudioSpace(
  event: Pick<Event, 'id' | 'kind' | 'pubkey' | 'tags' | 'created_at'>,
): AudioSpace | null {
  if (event.kind !== KIND_AUDIO_SPACE || !isValidHex64(event.pubkey)) return null
  const dTag = event.tags.find((t) => t[0] === 'd' && t[1])?.[1]?.trim()
  if (!dTag) return null

  const getTag = (name: string) => event.tags.find((t) => t[0] === name && t[1])?.[1]
  const hostPubkey = event.pubkey.toLowerCase()
  const title = clip(getTag('room') || getTag('title'), 140)
  const summary = clip(getTag('summary'), 600)
  const image =
    sanitizePublicHttpsUrl(getTag('image')) ||
    sanitizePublicHttpsUrl(getTag('thumb')) ||
    undefined
  const status = getTag('status')?.trim().toLowerCase()
  const serviceUrl =
    sanitizePublicHttpsUrl(getTag('service')) ||
    sanitizePublicHttpsUrl(getTag('streaming')) ||
    undefined

  const rawCount = getTag('current_participants')
  const parsedCount = rawCount ? parseInt(rawCount, 10) : NaN
  const currentParticipants =
    Number.isFinite(parsedCount) && parsedCount >= 0 ? parsedCount : undefined

  const rawStarts = getTag('starts')
  const parsedStarts = rawStarts ? parseInt(rawStarts, 10) : NaN
  const starts = Number.isFinite(parsedStarts) && parsedStarts > 0 ? parsedStarts : undefined

  const rawEnds = getTag('ends')
  const parsedEnds = rawEnds ? parseInt(rawEnds, 10) : NaN
  const ends = Number.isFinite(parsedEnds) && parsedEnds > 0 ? parsedEnds : undefined

  const participants: Array<{ pubkey: string; role?: string }> = []
  let streamerPubkey: string | undefined
  for (const t of event.tags) {
    if (t[0] !== 'p' || !t[1] || !isValidHex64(t[1])) continue
    const pk = t[1].toLowerCase()
    const role = t[3]?.trim()
    participants.push({ pubkey: pk, role })
    if (!streamerPubkey && role && role.toLowerCase() === 'host') {
      streamerPubkey = pk
    }
  }

  const relayHints: string[] = []
  const seenRelays = new Set<string>()
  for (const t of event.tags) {
    if (t[0] !== 'relays' && t[0] !== 'relay' && t[0] !== 'r') continue
    const vals = t[0] === 'relays' ? t.slice(1) : [t[1]]
    for (const raw of vals) {
      const clean = sanitizePublicRelayUrl(raw)
      if (clean && !seenRelays.has(clean)) {
        seenRelays.add(clean)
        relayHints.push(clean)
      }
    }
  }

  const hashtags: string[] = []
  const seenTags = new Set<string>()
  for (const t of event.tags) {
    if (t[0] !== 't' || !t[1]) continue
    const clean = t[1].trim().replace(/^#+/, '').toLowerCase()
    if (clean && clean.length <= 32 && !seenTags.has(clean)) {
      seenTags.add(clean)
      hashtags.push(clean)
      if (hashtags.length >= 10) break
    }
  }

  return {
    kind: KIND_AUDIO_SPACE,
    eventId: event.id,
    aTag: buildAudioSpaceATag(hostPubkey, dTag),
    dTag,
    hostPubkey,
    streamerPubkey,
    title,
    summary,
    image,
    status,
    serviceUrl,
    starts,
    ends,
    currentParticipants,
    participants,
    hashtags,
    relayHints: relayHints.slice(0, 8),
    createdAt: event.created_at,
  }
}

/**
 * Returns true when a `kind: 30311` live activity looks like an audio-only room/radio/space.
 */
export function isAudioOnlyLiveActivity(
  activity: Pick<LiveActivity, 'streamingUrl' | 'hashtags'>,
): boolean {
  if (activity.streamingUrl && AUDIO_FILE_RE.test(activity.streamingUrl)) {
    return true
  }
  return Boolean(activity.hashtags?.some((t) => AUDIO_SPACE_TAGS.has(t.toLowerCase())))
}

/**
 * Returns true when a `kind: 30311` live activity is a group listening party backed by a public HTTPS room URL.
 */
export function isListeningPartyActivity(
  activity: Pick<LiveActivity, 'hashtags' | 'serviceUrl'>,
): boolean {
  if (!sanitizePublicHttpsUrl(activity.serviceUrl)) return false
  return Boolean(activity.hashtags?.some((t) => LISTENING_PARTY_TAGS.has(t.toLowerCase())))
}

/**
 * Returns true when an `AudioSpace` entry originated from a group listening party event.
 */
export function isListeningPartySpace(space: Pick<AudioSpace, 'hashtags'>): boolean {
  return Boolean(space.hashtags?.some((t) => LISTENING_PARTY_TAGS.has(t.toLowerCase())))
}

/**
 * Checks whether an Audio Space (`kind: 30312` or audio-only `kind: 30311`) is open/live, unexpired,
 * and backed by a sanitized HTTPS room or stream URL.
 */
export function isAudioSpaceFresh(
  space: Pick<AudioSpace, 'status' | 'serviceUrl' | 'streamingUrl' | 'ends' | 'createdAt'>,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  const cleanStatus = (space.status || '').toLowerCase()
  if (cleanStatus !== 'open' && cleanStatus !== 'live') return false
  if (!sanitizePublicHttpsUrl(space.serviceUrl) && !sanitizePublicHttpsUrl(space.streamingUrl)) {
    return false
  }
  if (space.ends && space.ends > 0 && space.ends <= nowSec) return false
  if (space.createdAt > nowSec + 300) return false
  return nowSec - space.createdAt <= AUDIO_SPACE_HEARTBEAT_MAX_AGE_SEC
}

/**
 * Converts an audio-only `kind: 30311` live activity into an `AudioSpace` summary for the Spaces pill.
 */
export function liveActivityToAudioSpace(activity: LiveActivity): AudioSpace {
  const cleanStreamUrl = sanitizePublicHttpsUrl(activity.streamingUrl)
  const cleanServiceUrl = sanitizePublicHttpsUrl(activity.serviceUrl)
  return {
    kind: KIND_LIVE_ACTIVITY,
    eventId: activity.eventId,
    aTag: buildLiveATag(activity.hostPubkey, activity.dTag),
    dTag: activity.dTag,
    hostPubkey: activity.hostPubkey,
    streamerPubkey: activity.streamerPubkey,
    title: activity.title,
    summary: activity.summary,
    image: activity.image,
    status: activity.status,
    serviceUrl: cleanServiceUrl ?? undefined,
    streamingUrl: cleanStreamUrl ?? undefined,
    starts: activity.starts,
    ends: activity.ends,
    currentParticipants:
      activity.currentParticipants ??
      (activity.participants.length > 0 ? activity.participants.length : undefined),
    participants: activity.participants,
    hashtags: activity.hashtags || [],
    relayHints: activity.relayHints,
    createdAt: activity.createdAt,
  }
}

/**
 * Filters active fresh audio spaces by muted hosts/streamers and ranks by participants then recency.
 */
export function filterActiveAudioSpaces(
  spaces: Readonly<Record<string, AudioSpace>>,
  mutedPubkeys: Iterable<string>,
  nowSec = Math.floor(Date.now() / 1000),
): AudioSpace[] {
  const mutedSet = new Set<string>()
  for (const p of mutedPubkeys) {
    if (p) mutedSet.add(p.toLowerCase())
  }
  const out: AudioSpace[] = []
  for (const space of Object.values(spaces)) {
    if (!isAudioSpaceFresh(space, nowSec)) continue
    const primaryPk = (space.streamerPubkey || space.hostPubkey).toLowerCase()
    if (mutedSet.has(primaryPk) || mutedSet.has(space.hostPubkey.toLowerCase())) continue
    out.push(space)
  }
  return out.sort(
    (a, b) =>
      (b.currentParticipants || b.participants.length) -
        (a.currentParticipants || a.participants.length) ||
      b.createdAt - a.createdAt,
  )
}

/**
 * Splits an Audio Space / Listening Party's participants into the host and up to `limit`
 * overlapping listener avatars prioritized by Favorites -> Follows -> Others.
 */
export function selectSpaceDisplayParticipants(params: {
  space: Pick<AudioSpace, 'hostPubkey' | 'streamerPubkey' | 'participants' | 'currentParticipants'>
  favoritePubkeys?: Iterable<string>
  followPubkeys?: Iterable<string>
  limit?: number
}): {
  hostPubkey: string
  visibleListeners: string[]
  overflowCount: number
  totalCount: number
} {
  const hostPubkey = (params.space.streamerPubkey || params.space.hostPubkey).toLowerCase()
  const favSet = new Set<string>()
  if (params.favoritePubkeys) {
    for (const raw of params.favoritePubkeys) {
      if (raw) favSet.add(raw.toLowerCase())
    }
  }
  const followSet = new Set<string>()
  if (params.followPubkeys) {
    for (const raw of params.followPubkeys) {
      if (raw) followSet.add(raw.toLowerCase())
    }
  }

  const seenListeners = new Set<string>()
  const ranked: Array<{ pubkey: string; tier: 0 | 1 | 2; index: number }> = []
  params.space.participants.forEach((p, index) => {
    const pk = p.pubkey.toLowerCase()
    if (!isValidHex64(pk) || pk === hostPubkey || seenListeners.has(pk)) return
    seenListeners.add(pk)
    const tier: 0 | 1 | 2 = favSet.has(pk) ? 0 : followSet.has(pk) ? 1 : 2
    ranked.push({ pubkey: pk, tier, index })
  })

  ranked.sort((a, b) => a.tier - b.tier || a.index - b.index)

  const cap = Math.max(0, params.limit ?? 4)
  const visibleListeners = ranked.slice(0, cap).map((r) => r.pubkey)
  const totalCount = params.space.currentParticipants ?? params.space.participants.length
  const extraKnown = Math.max(ranked.length, Math.max(0, totalCount - 1))
  const overflowCount = Math.max(0, extraKnown - visibleListeners.length)

  return {
    hostPubkey,
    visibleListeners,
    overflowCount,
    totalCount,
  }
}
