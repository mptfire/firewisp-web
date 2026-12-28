import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import { sanitizeHttpUrl, sanitizePublicHttpsUrl } from '../sanitize'
import { liveNaddrFromATag } from './nip53'
import { cleanTrackingUrl } from './urlClean'
import { extractSongLink, type SongLinkRef } from './songLink'
import { extractYouTubeVideo, type YouTubeRef } from './youtube'

export interface MediaAttachment {
  url: string
  kind: 'image' | 'video' | 'audio'
  sourceUrl?: string
  alt?: string
  mime?: string
  poster?: string
  width?: number
  height?: number
  size?: number
  sha256?: string
}

const NPUB_LRU_MAX = 1000
const PARSE_LRU_MAX = 500
export const MAX_MEDIA_PER_NOTE = 20
export const MAX_LINKS_PER_NOTE = 40
const IMETA_DIM_RE = /^(\d{2,5})x(\d{2,5})$/i

const npubCache = new Map<string, string>()

export interface ParsedNoteResult {
  segments: ContentSegment[]
  media: MediaAttachment[]
  youtube: YouTubeRef[]
  songLinks: SongLinkRef[]
  quotes: string[]
}

interface CachedParsedNote {
  content: string
  result: ParsedNoteResult
}

const parsedNoteCache = new Map<string, CachedParsedNote>()

/** Encodes and caches pubkey -> npub1... across NoteCard mounts. */
export function encodeNpubCached(pubkey: string): string {
  const key = (pubkey || '').trim().toLowerCase()
  const cached = npubCache.get(key)
  if (cached !== undefined) {
    npubCache.delete(key)
    npubCache.set(key, cached)
    return cached
  }
  let encoded: string
  try {
    encoded = nip19.npubEncode(key)
  } catch {
    encoded = key.slice(0, 12)
  }
  if (npubCache.size >= NPUB_LRU_MAX) {
    const oldest = npubCache.keys().next().value
    if (oldest !== undefined) npubCache.delete(oldest)
  }
  npubCache.set(key, encoded)
  return encoded
}

export function clearContentCachesForTests(): void {
  npubCache.clear()
  parsedNoteCache.clear()
}

function parseImetaDimensions(raw: string): { width: number; height: number } | null {
  const m = IMETA_DIM_RE.exec(raw.trim())
  if (!m) return null
  const w = Number.parseInt(m[1], 10)
  const h = Number.parseInt(m[2], 10)
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h)) return null
  if (w < 16 || w > 16384 || h < 16 || h > 16384) return null
  return { width: w, height: h }
}

export type ContentSegment =
  | { type: 'text'; text: string }
  | { type: 'link'; url: string; display: string }
  | { type: 'hashtag'; tag: string }
  | { type: 'mention'; bech32: string; pubkey: string }
  | { type: 'quote'; bech32: string; eventId?: string }
  | { type: 'live'; bech32: string; hostPubkey: string; dTag: string }
  | {
      type: 'music'
      bech32: string
      kind: 34139 | 36787
      pubkey: string
      dTag: string
      relays?: string[]
    }

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|jxl|svg|heic|heif|jfif|bmp)(?:[?#].*)?$/i
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|m3u8|mkv|ogv|3gp)(?:[?#].*)?$/i
const AUDIO_EXT_RE = /\.(mp3|ogg|wav|m4a|flac|aac|opus|mpga)(?:[?#].*)?$/i

/** Matches extensionless Blossom SHA-256 blob URLs (e.g. https://blossom.primal.net/<64-hex> or https://host/prefix/<64-hex>). */
export const BLOSSOM_HEX_URL_RE =
  /^https:\/\/[^/]+(?:\/[^/?#]+)*\/([0-9a-f]{64})(?:[?#].*)?$/i

const NON_BLOSSOM_HOSTS = new Set([
  'mempool.space',
  'mutinynet.com',
  'blockstream.info',
  'blockchain.com',
  'www.blockchain.com',
  'blockchair.com',
  'etherscan.io',
  'github.com',
  'gitlab.com',
  'codeberg.org',
  'njump.me',
  'nostr.eu',
  'nostr.band',
  'primal.net',
  'www.primal.net',
  'snort.social',
  'coracle.social',
  'damus.io',
])

const NON_BLOSSOM_PATH_SEGMENTS = new Set([
  'tx',
  'transaction',
  'transactions',
  'block',
  'blocks',
  'address',
  'commit',
  'commits',
  'tree',
  'blob',
  'raw',
  'pull',
  'issues',
  'compare',
  'e',
  'event',
  'events',
  'note',
  'notes',
  'p',
  'profile',
  'profiles',
  'user',
  'users',
  'status',
  'post',
  'posts',
  'invoice',
  'channel',
  'node',
])

/**
 * Distinguishes real Blossom SHA-256 blob URLs from block-explorer/git/Nostr-viewer links
 * that happen to end in a 64-character hex identifier (e.g. /tx/<txid>, /block/<hash>).
 */
export function isBlossomHexUrl(rawUrl?: string | null): boolean {
  if (!rawUrl) return false
  const trimmed = rawUrl.trim()
  if (!BLOSSOM_HEX_URL_RE.test(trimmed)) return false
  try {
    const u = new URL(trimmed)
    if (NON_BLOSSOM_HOSTS.has(u.hostname.toLowerCase())) return false
    const segments = u.pathname.toLowerCase().split('/').filter(Boolean)
    if (segments.length >= 2) {
      for (const seg of segments.slice(0, -1)) {
        if (NON_BLOSSOM_PATH_SEGMENTS.has(seg)) return false
      }
    }
    return true
  } catch {
    return false
  }
}

/** Extracts the lowercase 64-hex SHA-256 hash from an extensionless Blossom URL, or null. */
export function extractBlossomSha256(url: string): string | null {
  if (!isBlossomHexUrl(url)) return null
  const match = BLOSSOM_HEX_URL_RE.exec(url.trim())
  return match ? match[1].toLowerCase() : null
}

function stripUrlFragment(url: string): string {
  const idx = url.indexOf('#')
  return idx === -1 ? url : url.slice(0, idx)
}

export interface ImetaEntry {
  alt?: string
  mime?: string
  poster?: string
  width?: number
  height?: number
  size?: number
  sha256?: string
}

const TOKEN_RE =
  /(https?:\/\/[^\s<>"{}|\\^`[\]]+|nostr:(?:npub1|nprofile1|note1|nevent1|naddr1)[0-9a-z]+|(?<![a-zA-Z0-9_/:@])(?:npub1|nprofile1|note1|nevent1|naddr1)[0-9a-z]{30,}|#[a-zA-Z0-9_]{1,64})/g

/**
 * Parses NIP-92 `imeta` tags into a map keyed by URL so alt text & MIME metadata attach to rendered media.
 */
export function extractImetaMap(tags: string[][]): Map<string, ImetaEntry> {
  const map = new Map<string, ImetaEntry>()
  for (const tag of tags) {
    if (tag[0] !== 'imeta') continue
    let url = ''
    let alt: string | undefined
    let mime: string | undefined
    let poster: string | undefined
    let width: number | undefined
    let height: number | undefined
    let size: number | undefined
    let sha256: string | undefined
    for (let i = 1; i < tag.length; i++) {
      const part = tag[i]
      const sp = part.indexOf(' ')
      if (sp <= 0) continue
      const key = part.slice(0, sp)
      const val = part.slice(sp + 1).trim()
      if (key === 'url') url = val
      else if (key === 'alt') alt = val
      else if (key === 'm') mime = val
      else if (key === 'x' && /^[0-9a-f]{64}$/i.test(val)) sha256 = val.toLowerCase()
      else if (key === 'size' && /^\d+$/.test(val)) {
        const parsedSize = Number.parseInt(val, 10)
        if (Number.isSafeInteger(parsedSize) && parsedSize > 0) size = parsedSize
      } else if (key === 'dim') {
        const dims = parseImetaDimensions(val)
        if (dims) {
          width = dims.width
          height = dims.height
        }
      } else if (key === 'image' || key === 'thumb') {
        const safePoster = sanitizePublicHttpsUrl(val)
        if (safePoster) poster = safePoster
      }
    }
    const safe = sanitizePublicHttpsUrl(url)
    if (safe) {
      map.set(safe, {
        alt,
        mime,
        poster,
        width,
        height,
        size,
        sha256: sha256 ?? extractBlossomSha256(safe) ?? undefined,
      })
    }
  }
  return map
}

export function classifyMediaUrl(
  url: string,
  mime?: string,
): 'image' | 'video' | 'audio' | null {
  if (mime?.startsWith('image/')) return 'image'
  if (mime?.startsWith('video/')) return 'video'
  if (mime?.startsWith('audio/')) return 'audio'
  if (IMAGE_EXT_RE.test(url)) return 'image'
  if (VIDEO_EXT_RE.test(url)) return 'video'
  if (AUDIO_EXT_RE.test(url)) return 'audio'
  return null
}

/** Appends `#t=0.001` for first-frame video previews only when the URL has no existing fragment. */
export function withVideoPreviewFragment(url: string): string {
  return url.includes('#') ? url : `${url}#t=0.001`
}

export function parseNoteContent(
  event: Pick<Event, 'content' | 'tags'> & { id?: string; kind?: number },
): ParsedNoteResult {
  const cacheId = typeof event.id === 'string' && event.id.length === 64 ? event.id : null
  if (cacheId) {
    const cached = parsedNoteCache.get(cacheId)
    if (cached && cached.content === event.content) {
      parsedNoteCache.delete(cacheId)
      parsedNoteCache.set(cacheId, cached)
      return cached.result
    }
  }
  const imeta = extractImetaMap(event.tags)
  const imetaByBaseUrl = new Map<string, { url: string; meta: ImetaEntry }>()
  const imetaBySha256 = new Map<string, { url: string; meta: ImetaEntry }>()
  for (const [imetaUrl, meta] of imeta.entries()) {
    const base = stripUrlFragment(imetaUrl)
    if (!imetaByBaseUrl.has(base)) imetaByBaseUrl.set(base, { url: imetaUrl, meta })
    if (meta.sha256 && !imetaBySha256.has(meta.sha256)) {
      imetaBySha256.set(meta.sha256, { url: imetaUrl, meta })
    }
  }
  const topLevelMime = event.tags
    .find((t) => t[0] === 'm' && typeof t[1] === 'string')?.[1]
    ?.trim()
  const isVideoEventKind = event.kind === 21 || event.kind === 22

  const media: MediaAttachment[] = []
  const mediaSeen = new Set<string>()
  const youtube: YouTubeRef[] = []
  const ytSeen = new Set<string>()
  const songLinks: SongLinkRef[] = []
  const songSeen = new Set<string>()
  const quotes: string[] = []
  const segments: ContentSegment[] = []
  let linkCount = 0

  const pushBoundedLink = (url: string, display: string) => {
    if (linkCount < MAX_LINKS_PER_NOTE) {
      linkCount += 1
      segments.push({ type: 'link', url, display })
    } else {
      segments.push({ type: 'text', text: url })
    }
  }

  const content = event.content || ''
  let lastIndex = 0
  let match: RegExpExecArray | null

  TOKEN_RE.lastIndex = 0
  while ((match = TOKEN_RE.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', text: content.slice(lastIndex, match.index) })
    }
    const token = match[0]
    lastIndex = match.index + token.length

    if (token.startsWith('http://') || token.startsWith('https://')) {
      const trimmed = token.replace(/[),.;!?]+$/, '')
      const trailing = token.slice(trimmed.length)
      const safe = sanitizeHttpUrl(trimmed)
      if (safe) {
        const safePublicMedia = sanitizePublicHttpsUrl(trimmed)
        const directMeta = safePublicMedia ? imeta.get(safePublicMedia) : undefined
        const matchedImeta =
          !directMeta && safePublicMedia
            ? (imetaByBaseUrl.get(stripUrlFragment(safePublicMedia)) ??
              (() => {
                const sha = extractBlossomSha256(safePublicMedia)
                return sha ? imetaBySha256.get(sha) : undefined
              })())
            : undefined
        const meta = directMeta ?? matchedImeta?.meta
        const effectiveMime = meta?.mime ?? (isVideoEventKind ? topLevelMime : undefined)
        const mediaKind = safePublicMedia
          ? classifyMediaUrl(safePublicMedia, effectiveMime)
          : null
        const ytRef = extractYouTubeVideo(trimmed)
        // Also detect web stream URLs carrying a NIP-53 naddr1... (e.g. https://zap.stream/naddr1...)
        const embeddedLiveMatch = !ytRef
          ? /\/(naddr1[0-9a-z]+)/i.exec(trimmed)
          : null
        let embeddedLive: { bech32: string; hostPubkey: string; dTag: string } | null = null
        if (embeddedLiveMatch) {
          try {
            const dec = nip19.decode(embeddedLiveMatch[1])
            if (dec.type === 'naddr' && dec.data.kind === 30311) {
              embeddedLive = {
                bech32: embeddedLiveMatch[1],
                hostPubkey: dec.data.pubkey.toLowerCase(),
                dTag: dec.data.identifier,
              }
            }
          } catch {
            // not a valid naddr
          }
        }

        if (embeddedLive) {
          segments.push({
            type: 'live',
            bech32: embeddedLive.bech32,
            hostPubkey: embeddedLive.hostPubkey,
            dTag: embeddedLive.dTag,
          })
        } else if (ytRef) {
          if (!ytSeen.has(ytRef.videoId)) {
            if (youtube.length < 4) {
              ytSeen.add(ytRef.videoId)
              youtube.push(ytRef)
            } else {
              const cleanedUrl = cleanTrackingUrl(safe).url
              pushBoundedLink(cleanedUrl, cleanedUrl.replace(/^https?:\/\//, '').slice(0, 60))
            }
          }
        } else {
          const songRef = extractSongLink(trimmed)
          if (songRef?.youtubeRef) {
            if (!ytSeen.has(songRef.youtubeRef.videoId)) {
              if (youtube.length < 4) {
                ytSeen.add(songRef.youtubeRef.videoId)
                youtube.push(songRef.youtubeRef)
              } else {
                const cleanedUrl = cleanTrackingUrl(safe).url
                segments.push({
                  type: 'link',
                  url: cleanedUrl,
                  display: cleanedUrl.replace(/^https?:\/\//, '').slice(0, 60),
                })
              }
            }
          } else if (songRef) {
            if (!songSeen.has(songRef.url)) {
              if (songLinks.length < 3) {
                songSeen.add(songRef.url)
                songLinks.push(songRef)
              } else {
                const cleanedUrl = cleanTrackingUrl(safe).url
                segments.push({
                  type: 'link',
                  url: cleanedUrl,
                  display: cleanedUrl.replace(/^https?:\/\//, '').slice(0, 60),
                })
              }
            }
          } else if (mediaKind && safePublicMedia) {
            if (!mediaSeen.has(safePublicMedia)) {
              if (media.length < MAX_MEDIA_PER_NOTE) {
                mediaSeen.add(safePublicMedia)
                if (matchedImeta?.url) mediaSeen.add(matchedImeta.url)
                media.push({
                  url: safePublicMedia,
                  kind: mediaKind,
                  alt: meta?.alt,
                  mime: effectiveMime,
                  poster: meta?.poster,
                  width: meta?.width,
                  height: meta?.height,
                  size: meta?.size,
                  sha256: meta?.sha256 ?? extractBlossomSha256(safePublicMedia) ?? undefined,
                })
              } else {
                const cleanedUrl = cleanTrackingUrl(safe).url
                pushBoundedLink(cleanedUrl, cleanedUrl.replace(/^https?:\/\//, '').slice(0, 60))
              }
            }
          } else {
            const cleanedUrl = cleanTrackingUrl(safe).url
            pushBoundedLink(cleanedUrl, cleanedUrl.replace(/^https?:\/\//, '').slice(0, 60))
          }
        }
      } else {
        segments.push({ type: 'text', text: trimmed })
      }
      if (trailing) segments.push({ type: 'text', text: trailing })
    } else if (
      token.startsWith('nostr:') ||
      /^(?:npub1|nprofile1|note1|nevent1|naddr1)[0-9a-z]{30,}$/.test(token)
    ) {
      const bech32 = token.startsWith('nostr:') ? token.slice(6) : token
      try {
        const decoded = nip19.decode(bech32)
        if (decoded.type === 'npub') {
          segments.push({ type: 'mention', bech32, pubkey: decoded.data })
        } else if (decoded.type === 'nprofile') {
          segments.push({ type: 'mention', bech32, pubkey: decoded.data.pubkey })
        } else if (decoded.type === 'note') {
          quotes.push(decoded.data)
          segments.push({ type: 'quote', bech32, eventId: decoded.data })
        } else if (decoded.type === 'nevent') {
          quotes.push(decoded.data.id)
          segments.push({ type: 'quote', bech32, eventId: decoded.data.id })
        } else if (decoded.type === 'naddr' && decoded.data.kind === 30311) {
          segments.push({
            type: 'live',
            bech32,
            hostPubkey: decoded.data.pubkey.toLowerCase(),
            dTag: decoded.data.identifier,
          })
        } else if (
          decoded.type === 'naddr' &&
          (decoded.data.kind === 34139 || decoded.data.kind === 36787)
        ) {
          segments.push({
            type: 'music',
            bech32,
            kind: decoded.data.kind,
            pubkey: decoded.data.pubkey.toLowerCase(),
            dTag: decoded.data.identifier,
            relays: decoded.data.relays,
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

  if (lastIndex < content.length) {
    segments.push({ type: 'text', text: content.slice(lastIndex) })
  }

  // Also include imeta attachments for kind-20 gallery & kind-21/22 video posts whose URLs aren't inline in content.
  for (const [url, meta] of imeta.entries()) {
    if (media.length >= MAX_MEDIA_PER_NOTE) break
    if (!url.startsWith('https://')) continue
    if (!mediaSeen.has(url)) {
      const kind = classifyMediaUrl(url, meta.mime ?? topLevelMime) || (isVideoEventKind ? 'video' : 'image')
      mediaSeen.add(url)
      media.push({
        url,
        kind,
        alt: meta.alt,
        mime: meta.mime ?? topLevelMime,
        poster: meta.poster,
        width: meta.width,
        height: meta.height,
        size: meta.size,
        sha256: meta.sha256 ?? extractBlossomSha256(url) ?? undefined,
      })
    }
  }

  // Support legacy NIP-71 `url` tag if no imeta/inline video matched
  for (const tag of event.tags) {
    if (media.length >= MAX_MEDIA_PER_NOTE) break
    if (tag[0] !== 'url' || !tag[1]) continue
    const safe = sanitizePublicHttpsUrl(tag[1])
    if (!safe || mediaSeen.has(safe)) continue
    const kind = classifyMediaUrl(safe, topLevelMime) || (isVideoEventKind ? 'video' : null)
    if (kind) {
      mediaSeen.add(safe)
      media.push({ url: safe, kind, mime: topLevelMime })
    }
  }

  // Support `r`-tag audio attachments (e.g. Ostrify / podcast MP3 links attached out-of-band)
  for (const tag of event.tags) {
    if (media.length >= MAX_MEDIA_PER_NOTE) break
    if (tag[0] !== 'r' || !tag[1]) continue
    const safe = sanitizePublicHttpsUrl(tag[1])
    if (!safe || mediaSeen.has(safe)) continue
    if (classifyMediaUrl(safe) === 'audio') {
      mediaSeen.add(safe)
      media.push({ url: safe, kind: 'audio' })
    }
  }

  const result: ParsedNoteResult = { segments, media, youtube, songLinks, quotes }
  if (cacheId) {
    if (parsedNoteCache.size >= PARSE_LRU_MAX) {
      const oldest = parsedNoteCache.keys().next().value
      if (oldest !== undefined) parsedNoteCache.delete(oldest)
    }
    parsedNoteCache.set(cacheId, { content: event.content, result })
  }
  return result
}

/**
 * Extracts NIP-10 root & direct reply event IDs from a note's `e` tags.
 */
export interface ParsedAddressableCoord {
  kind: number
  pubkey: string
  dTag: string
  raw: string
}

export function parseAddressableCoord(
  raw: string | null | undefined,
): ParsedAddressableCoord | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim()
  const parts = trimmed.split(':')
  if (parts.length < 3) return null
  const kind = Number(parts[0])
  const pubkey = (parts[1] || '').trim().toLowerCase()
  const dTag = parts.slice(2).join(':')
  if (!Number.isInteger(kind) || kind < 0 || !/^[0-9a-f]{64}$/.test(pubkey)) return null
  return { kind, pubkey, dTag, raw: `${kind}:${pubkey}:${dTag}` }
}

export interface ReplyRefs {
  rootId?: string
  replyId?: string
  /** NIP-22 addressable root (`A` tag) or comment `a` coordinate (`kind:pubkey:dTag`). */
  rootAddress?: string
  /** NIP-22 addressable parent (`a` tag). */
  parentAddress?: string
  /** NIP-22 root kind (`K` tag or kind parsed from `rootAddress`). */
  rootKind?: number
  /** NIP-22 external / app identifier (`I` or `i` tag, e.g. `de.rtard.wisp` or URL). */
  externalId?: string
  /** Optional version tag (`v`, e.g. app review version `1.3.18`). */
  version?: string
}

const HEX64_REF_RE = /^[0-9a-f]{64}$/i

export function extractReplyRefs(event: Pick<Event, 'tags'> & { kind?: number }): ReplyRefs {
  const tags = event.tags || []
  const upperE = tags.find((t) => t[0] === 'E' && t[1] && HEX64_REF_RE.test(t[1]))?.[1]?.toLowerCase()
  const upperA = tags.find((t) => t[0] === 'A' && t[1])?.[1]?.trim()
  const upperKRaw = tags.find((t) => t[0] === 'K' && t[1])?.[1]?.trim()
  const isNip22 = event.kind === 1111 || Boolean(upperE || upperA || upperKRaw)

  if (isNip22) {
    const lowerE = tags.find((t) => t[0] === 'e' && t[1] && HEX64_REF_RE.test(t[1]))?.[1]?.toLowerCase()
    const lowerA = tags.find((t) => t[0] === 'a' && t[1])?.[1]?.trim()
    const lowerKRaw = tags.find((t) => t[0] === 'k' && t[1])?.[1]?.trim()
    const rootAddress = upperA || lowerA || undefined
    const parentAddress = lowerA || upperA || undefined
    const parsedAddr = parseAddressableCoord(rootAddress)
    const kNum = upperKRaw ? Number(upperKRaw) : lowerKRaw ? Number(lowerKRaw) : undefined
    const rootKind =
      typeof kNum === 'number' && Number.isInteger(kNum) && kNum >= 0
        ? kNum
        : parsedAddr?.kind
    const externalId =
      tags.find((t) => (t[0] === 'I' || t[0] === 'i') && t[1])?.[1]?.trim() || undefined
    const version = tags.find((t) => t[0] === 'v' && t[1])?.[1]?.trim() || undefined
    const rootId = upperE || lowerE || undefined
    const replyId = lowerE || upperE || undefined
    return {
      ...(rootId ? { rootId } : {}),
      ...(replyId ? { replyId } : {}),
      ...(rootAddress ? { rootAddress } : {}),
      ...(parentAddress ? { parentAddress } : {}),
      ...(rootKind !== undefined ? { rootKind } : {}),
      ...(externalId ? { externalId } : {}),
      ...(version ? { version } : {}),
    }
  }

  const eTags = tags.filter((t) => t[0] === 'e' && t[1])
  if (eTags.length === 0) return {}

  const markedRoot = eTags.find((t) => t[3] === 'root')?.[1]
  const markedReply = eTags.find((t) => t[3] === 'reply')?.[1]
  if (markedRoot || markedReply) {
    return { rootId: markedRoot || markedReply, replyId: markedReply || markedRoot }
  }

  // Legacy positional NIP-10 fallback — exclude explicit mention/quote markers
  const positional = eTags.filter((t) => !t[3] || (t[3] !== 'mention' && t[3] !== 'quote'))
  if (positional.length === 0) return {}
  if (positional.length === 1) return { rootId: positional[0][1], replyId: positional[0][1] }
  return { rootId: positional[0][1], replyId: positional[positional.length - 1][1] }
}

export interface AddressableSourceContext {
  kind: number
  kindLabel: string
  title: string
  subtitle?: string
  version?: string
  authorPubkey?: string
  internalLink?: string
  internalLinkLabel?: string
  externalUrl?: string
  externalUrlLabel?: string
}

/**
 * Produces human-readable source context for NIP-22 comments targeting addressable events
 * (`kind: 32267` Zapstore apps, `30311` live streams, `30023` articles, `35129`/`35130` Napplets)
 * or external `I`/`i` identifiers.
 */
export function describeAddressableSource(
  refs: ReplyRefs,
  rootEvent?: Event | null,
): AddressableSourceContext | null {
  const coord = parseAddressableCoord(refs.rootAddress || refs.parentAddress)
  const kind = coord?.kind ?? refs.rootKind
  if (kind === undefined && !refs.externalId) return null

  const rootTitle =
    rootEvent?.tags.find((t) => (t[0] === 'title' || t[0] === 'name') && t[1])?.[1]?.trim() || ''
  const rootSummary =
    rootEvent?.tags.find((t) => (t[0] === 'summary' || t[0] === 'description') && t[1])?.[1]?.trim() || ''

  if (kind === 32267) {
    const appId = coord?.dTag || refs.externalId || 'App'
    const isSafeAppId = /^[a-z0-9._-]+$/i.test(appId)
    return {
      kind: 32267,
      kindLabel: 'Zapstore App Review',
      title: rootTitle || appId,
      subtitle: rootSummary || (rootTitle && appId !== rootTitle ? appId : undefined),
      version: refs.version,
      authorPubkey: coord?.pubkey,
      ...(isSafeAppId
        ? {
            externalUrl: `https://zapstore.dev/apps/${encodeURIComponent(appId)}`,
            externalUrlLabel: 'Open on Zapstore',
          }
        : {}),
    }
  }

  if (kind === 30311 && coord) {
    const naddr = liveNaddrFromATag(coord.raw)
    return {
      kind: 30311,
      kindLabel: 'Live Stream',
      title: rootTitle || coord.dTag || 'Live Stream',
      subtitle: rootSummary || undefined,
      authorPubkey: coord.pubkey,
      ...(naddr ? { internalLink: `/live/${naddr}`, internalLinkLabel: 'Open live stream' } : {}),
    }
  }

  if (kind === 30023 && coord) {
    return {
      kind: 30023,
      kindLabel: 'Long-Form Article',
      title: rootTitle || coord.dTag || 'Article',
      subtitle: rootSummary || undefined,
      authorPubkey: coord.pubkey,
      internalLink: `/p/${coord.pubkey}`,
      internalLinkLabel: 'View author',
    }
  }

  if ((kind === 35129 || kind === 35130) && coord) {
    return {
      kind,
      kindLabel: kind === 35130 ? 'Napp' : 'Napplet',
      title: rootTitle || coord.dTag || 'Arcade App',
      subtitle: rootSummary || undefined,
      authorPubkey: coord.pubkey,
      internalLink: '/arcade',
      internalLinkLabel: 'Open Arcade',
    }
  }

  const safeExternalUrl = sanitizePublicHttpsUrl(refs.externalId)
  return {
    kind: kind ?? 0,
    kindLabel: kind !== undefined ? `Scoped Comment (kind ${kind})` : 'Scoped Comment',
    title: rootTitle || coord?.dTag || refs.externalId || 'Source thread',
    subtitle: rootSummary || undefined,
    version: refs.version,
    authorPubkey: coord?.pubkey,
    ...(safeExternalUrl
      ? { externalUrl: safeExternalUrl, externalUrlLabel: 'Open source' }
      : {}),
  }
}

/**
 * Extracts lowercase hashtags from both `t` tags and inline `#hashtag` tokens (matches Android #61).
 */
export function extractEventHashtags(event: Pick<Event, 'content' | 'tags'>): string[] {
  const set = new Set<string>()
  for (const tag of event.tags) {
    if (tag[0] === 't' && tag[1]) {
      set.add(tag[1].trim().toLowerCase().replace(/^#/, ''))
    }
  }
  // Strip URLs before scanning for inline #hashtags so URL #fragments aren't treated as tags
  const textWithoutUrls = (event.content || '').replace(/https?:\/\/\S+/gi, ' ')
  const inline = textWithoutUrls.match(/#[a-zA-Z0-9_]{1,64}/g) || []
  for (const h of inline) {
    set.add(h.slice(1).toLowerCase())
  }
  return [...set]
}
