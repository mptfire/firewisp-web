import type { Event } from 'nostr-tools/pure'
import { isValidHex64, sanitizePublicHttpsUrl, sanitizePublicRelayUrl } from '../sanitize'
import { NIP30_SHORTCODE_RE } from './nip30'

export const KIND_USER_EMOJI_LIST = 10030
export const KIND_EMOJI_SET = 30030
export const MAX_USER_EMOJI_PACKS = 24
export const MAX_EMOJIS_PER_PACK = 120

export interface UserNip30Emoji {
  shortcode: string
  url: string
  packId: string
  packTitle: string
}

export interface UserNip30Pack {
  id: string
  title: string
  authorPubkey: string
  dTag?: string
  emojis: UserNip30Emoji[]
}

export interface EmojiSetRef {
  pubkey: string
  dTag: string
  relay?: string
}

const EMOJI_SET_COORD_RE = /^30030:([0-9a-f]{64}):(.+)$/i

function normalizeShortcode(raw: string | undefined): string | null {
  if (typeof raw !== 'string') return null
  const clean = raw.trim().replace(/^:+|:+$/g, '')
  if (!NIP30_SHORTCODE_RE.test(clean)) return null
  return clean
}

function extractEmojiEntriesFromTags(
  tags: readonly string[][] | undefined,
  packId: string,
  packTitle: string,
  maxCount = MAX_EMOJIS_PER_PACK,
): UserNip30Emoji[] {
  if (!Array.isArray(tags)) return []
  const out: UserNip30Emoji[] = []
  const seen = new Set<string>()

  for (const tag of tags) {
    if (out.length >= maxCount) break
    if (!Array.isArray(tag) || tag[0] !== 'emoji') continue
    const shortcode = normalizeShortcode(tag[1])
    if (!shortcode) continue
    const lower = shortcode.toLowerCase()
    if (seen.has(lower)) continue
    const safeUrl = sanitizePublicHttpsUrl(tag[2])
    if (!safeUrl) continue
    seen.add(lower)
    out.push({
      shortcode,
      url: safeUrl,
      packId,
      packTitle,
    })
  }
  return out
}

/**
 * Parses a NIP-30 `kind: 10030` User Emoji List event into inline emojis and referenced `kind: 30030` set coordinates.
 */
export function parseUserEmojiListEvent(
  ev: Pick<Event, 'kind' | 'pubkey' | 'tags'>,
): {
  inlineEmojis: UserNip30Emoji[]
  setRefs: EmojiSetRef[]
} {
  if (ev.kind !== KIND_USER_EMOJI_LIST || !isValidHex64(ev.pubkey)) {
    return { inlineEmojis: [], setRefs: [] }
  }

  const inlineEmojis = extractEmojiEntriesFromTags(
    ev.tags,
    `list:${ev.pubkey.toLowerCase()}`,
    'Personal Emojis',
  )

  const setRefs: EmojiSetRef[] = []
  const seenCoords = new Set<string>()
  for (const tag of ev.tags) {
    if (setRefs.length >= MAX_USER_EMOJI_PACKS) break
    if (!Array.isArray(tag) || tag[0] !== 'a' || typeof tag[1] !== 'string') continue
    const match = EMOJI_SET_COORD_RE.exec(tag[1].trim())
    if (!match) continue
    const pubkey = match[1].toLowerCase()
    const dTag = match[2].trim()
    if (!dTag) continue
    const coord = `30030:${pubkey}:${dTag}`
    if (seenCoords.has(coord)) continue
    seenCoords.add(coord)
    const relay = sanitizePublicRelayUrl(tag[2]) ?? undefined
    setRefs.push({ pubkey, dTag, relay })
  }

  return { inlineEmojis, setRefs }
}

/**
 * Parses a NIP-30 / NIP-51 `kind: 30030` Emoji Set event into a normalized `UserNip30Pack`.
 */
export function parseEmojiSetEvent(
  ev: Pick<Event, 'kind' | 'pubkey' | 'tags'>,
): UserNip30Pack | null {
  if (ev.kind !== KIND_EMOJI_SET || !isValidHex64(ev.pubkey)) return null
  const authorPubkey = ev.pubkey.toLowerCase()
  const dTag = ev.tags.find((t) => t[0] === 'd' && typeof t[1] === 'string')?.[1]?.trim()
  if (!dTag) return null

  const title =
    ev.tags.find((t) => t[0] === 'title' && typeof t[1] === 'string' && t[1].trim())?.[1]?.trim() ||
    dTag
  const packId = `30030:${authorPubkey}:${dTag}`
  const emojis = extractEmojiEntriesFromTags(ev.tags, packId, title)
  if (emojis.length === 0) return null

  return {
    id: packId,
    title: title.slice(0, 64),
    authorPubkey,
    dTag,
    emojis,
  }
}

/**
 * Builds a lowercase shortcode -> sanitized HTTPS URL lookup map from user NIP-30 packs (first wins).
 */
export function buildUserNip30EmojiLookup(
  packs: readonly UserNip30Pack[],
): Record<string, string> {
  const lookup: Record<string, string> = {}
  for (const pack of packs) {
    for (const em of pack.emojis) {
      const lower = em.shortcode.toLowerCase()
      if (lookup[lower]) continue
      const safe = sanitizePublicHttpsUrl(em.url)
      if (safe) lookup[lower] = safe
    }
  }
  return lookup
}

const LOCAL_FIRST_PARTY_EMOTE_PATH_RE = /^\/emotes\/[a-zA-Z0-9/_-]+\.(?:webp|png|gif|svg)$/

/**
 * Converts a rendered emote src (either public HTTPS or first-party `/emotes/...` asset)
 * into a canonical public HTTPS URL safe to publish in a NIP-30 `kind: 10030` event.
 */
export function normalizeEmojiPublicUrl(rawUrl: string | undefined): string | null {
  if (typeof rawUrl !== 'string') return null
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  if (!trimmed.includes('..') && LOCAL_FIRST_PARTY_EMOTE_PATH_RE.test(trimmed)) {
    return `https://firewisp.de${trimmed}`
  }
  return sanitizePublicHttpsUrl(trimmed)
}

/**
 * Produces updated NIP-51 / NIP-30 `kind: 10030` tags while preserving all existing
 * `kind: 30030` pack references (`a` tags), unrelated tags, and other inline `emoji` tags.
 */
export function buildUpdatedUserEmojiListTags(
  existingTags: readonly string[][] | undefined,
  op:
    | { action: 'add'; shortcode: string; url: string }
    | { action: 'remove'; shortcode: string },
): { tags: string[][]; changed: boolean; error?: string } {
  const cleanCode = normalizeShortcode(op.shortcode)
  if (!cleanCode) {
    return { tags: [], changed: false, error: 'Invalid emote shortcode' }
  }
  const targetLower = cleanCode.toLowerCase()
  const baseTags: string[][] = Array.isArray(existingTags)
    ? existingTags.map((t) => [...t])
    : []

  if (op.action === 'remove') {
    let removed = false
    const next = baseTags.filter((tag) => {
      if (tag[0] === 'emoji') {
        const code = normalizeShortcode(tag[1])
        if (code && code.toLowerCase() === targetLower) {
          removed = true
          return false
        }
      }
      return true
    })
    return { tags: next, changed: removed }
  }

  const safeUrl = normalizeEmojiPublicUrl(op.url)
  if (!safeUrl) {
    return { tags: baseTags, changed: false, error: 'Emote URL is not a safe public HTTPS image' }
  }

  let emojiCount = 0
  let exists = false
  for (const tag of baseTags) {
    if (tag[0] !== 'emoji') continue
    const code = normalizeShortcode(tag[1])
    if (!code) continue
    emojiCount++
    if (code.toLowerCase() === targetLower) {
      exists = true
    }
  }

  if (exists) {
    return { tags: baseTags, changed: false }
  }
  if (emojiCount >= MAX_EMOJIS_PER_PACK) {
    return {
      tags: baseTags,
      changed: false,
      error: `Personal Emotes list is full (max ${MAX_EMOJIS_PER_PACK})`,
    }
  }

  return {
    tags: [...baseTags, ['emoji', cleanCode, safeUrl]],
    changed: true,
  }
}
