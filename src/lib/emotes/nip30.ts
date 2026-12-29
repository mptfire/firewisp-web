import type { Event } from 'nostr-tools/pure'
import { getBuiltinEmoteByShortcode } from '../nostr/customEmotes'
import { sanitizePublicHttpsUrl } from '../sanitize'

export const NIP30_SHORTCODE_RE = /^[a-zA-Z0-9_-]{1,64}$/
const SHORTCODE_SCAN_RE = /:([a-zA-Z0-9_-]{1,64}):/g

export const MAX_NIP30_TAGS_PER_EVENT = 50
export const MAX_PROFILE_NIP30_EMOJIS = 16

export function extractNip30EmojiMap(
  tags: readonly string[][] | undefined,
  maxTags = MAX_NIP30_TAGS_PER_EVENT,
): Map<string, string> {
  const map = new Map<string, string>()
  if (!Array.isArray(tags)) return map

  for (const tag of tags) {
    if (map.size >= maxTags) break
    if (!Array.isArray(tag) || tag[0] !== 'emoji') continue
    const shortcode = tag[1]
    const rawUrl = tag[2]
    if (typeof shortcode !== 'string' || !NIP30_SHORTCODE_RE.test(shortcode)) continue
    if (map.has(shortcode)) continue

    const cleanUrl = sanitizePublicHttpsUrl(rawUrl)
    if (!cleanUrl) continue
    const builtin = getBuiltinEmoteByShortcode(shortcode)
    map.set(shortcode, builtin ? builtin.localSrc : cleanUrl)
  }

  return map
}

export function extractProfileNip30Emojis(
  tags: readonly string[][] | undefined,
): Record<string, string> | undefined {
  const map = extractNip30EmojiMap(tags, MAX_PROFILE_NIP30_EMOJIS)
  return map.size > 0 ? Object.fromEntries(map.entries()) : undefined
}

export function buildEmojiMapFromRecord(
  record: Readonly<Record<string, string>> | undefined,
): Map<string, string> {
  const map = new Map<string, string>()
  if (!record) return map
  for (const [shortcode, rawUrl] of Object.entries(record)) {
    if (map.size >= MAX_PROFILE_NIP30_EMOJIS) break
    if (!NIP30_SHORTCODE_RE.test(shortcode)) continue
    const cleanUrl = sanitizePublicHttpsUrl(rawUrl)
    if (!cleanUrl) continue
    const builtin = getBuiltinEmoteByShortcode(shortcode)
    map.set(shortcode, builtin ? builtin.localSrc : cleanUrl)
  }
  return map
}

/**
 * Merges two emoji maps into a NEW Map, with `override` winning on shortcode
 * conflicts. Returns a real Map — never object-spread Maps ({...mapA, ...mapB}
 * produces an empty plain object, which crashes `tokenizeTextWithEmotes`).
 */
export function mergeEmojiMaps(
  base: ReadonlyMap<string, string>,
  override: ReadonlyMap<string, string>,
): Map<string, string> {
  const merged = new Map(base)
  for (const [shortcode, url] of override) merged.set(shortcode, url)
  return merged
}

export type EmoteToken =
  | { type: 'text'; value: string }
  | { type: 'emoji'; shortcode: string; url: string }

export function tokenizeTextWithEmotes(
  text: string,
  eventEmojiMap: ReadonlyMap<string, string>,
): EmoteToken[] {
  // Runtime hardening: a non-Map (e.g. a plain object produced by a bad merge)
  // has no .get/.size — degrade to text-only instead of crashing the render tree.
  if (!text || !(eventEmojiMap instanceof Map)) {
    return text ? [{ type: 'text', value: text }] : []
  }

  const hasBuiltinFwToken = /:fw_/i.test(text)
  if (eventEmojiMap.size === 0 && !hasBuiltinFwToken) {
    return [{ type: 'text', value: text }]
  }

  // Case-insensitive fallback map so mixed-case typed shortcodes (e.g. :PepeLaugh:)
  // still match lowercase NIP-30 emoji tags (e.g. ["emoji", "pepelaugh", ...]).
  const lowerMap = new Map<string, string>()
  for (const [key, url] of eventEmojiMap) {
    const lk = key.toLowerCase()
    if (!lowerMap.has(lk)) lowerMap.set(lk, url)
  }

  const tokens: EmoteToken[] = []
  let lastIndex = 0
  SHORTCODE_SCAN_RE.lastIndex = 0

  let match: RegExpExecArray | null
  while ((match = SHORTCODE_SCAN_RE.exec(text)) !== null) {
    const shortcode = match[1]
    const lower = shortcode.toLowerCase()
    let resolvedUrl = eventEmojiMap.get(shortcode) ?? lowerMap.get(lower)
    // Allow first-party built-in :fw_*: shortcodes to render from local /emotes/ assets even
    // when an inbound client omitted explicit NIP-30 emoji tags (zero third-party fetch).
    if (!resolvedUrl && lower.startsWith('fw_')) {
      const builtin = getBuiltinEmoteByShortcode(lower)
      if (builtin) resolvedUrl = builtin.localSrc
    }
    if (!resolvedUrl) {
      // Backtrack by 1 char so `:not_an_emote:real_emote:` still matches `:real_emote:`
      SHORTCODE_SCAN_RE.lastIndex = match.index + match[0].length - 1
      continue
    }

    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: text.slice(lastIndex, match.index) })
    }
    tokens.push({ type: 'emoji', shortcode, url: resolvedUrl })
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.slice(lastIndex) })
  }

  return tokens
}

export function parseNip30Reaction(
  ev: Pick<Event, 'content' | 'tags'>,
): { kind: 'custom'; shortcode: string; url: string } | { kind: 'text'; value: string } {
  const trimmed = (ev.content ?? '').trim()
  if (trimmed.startsWith(':') && trimmed.endsWith(':') && trimmed.length >= 3) {
    const shortcode = trimmed.slice(1, -1)
    if (NIP30_SHORTCODE_RE.test(shortcode)) {
      const map = extractNip30EmojiMap(ev.tags, 4)
      let url = map.get(shortcode)
      if (!url) {
        const lower = shortcode.toLowerCase()
        for (const [k, v] of map) {
          if (k.toLowerCase() === lower) {
            url = v
            break
          }
        }
      }
      if (url) return { kind: 'custom', shortcode, url }
    }
  }
  return { kind: 'text', value: trimmed || '+' }
}
