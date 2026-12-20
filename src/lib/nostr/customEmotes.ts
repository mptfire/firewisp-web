import { sanitizePublicHttpsUrl } from '../sanitize'

export type FireWispEmoteGroup = 'Reactions' | 'Words' | 'Originals'

export interface CustomReactionEmote {
  id: string
  shortcode: string
  key: string
  label: string
  group: FireWispEmoteGroup
  fallback: string
  width: number
  height: number
  localSrc: string
  smallSrc: string
  publicUrl: string
  keywords: readonly string[]
}

export const FIREWISP_EMOTE_BASE_URL = 'https://firewisp.de/emotes'

type FireWispManifestTuple = readonly [
  id: string,
  label: string,
  group: FireWispEmoteGroup,
  fallback: string,
  width: number,
  height: number,
  keywords: string,
]

const FIREWISP_MANIFEST_TUPLES: readonly FireWispManifestTuple[] = [
  // Reactions (20 — 5 columns)
  ['maxi', 'Bitcoin shades', 'Reactions', '😎', 128, 128, 'shades cool bitcoin btc chad sunglasses'],
  ['lol', 'Laughing', 'Reactions', '😂', 128, 128, 'laugh haha lmao rofl joy'],
  ['moon', 'To the moon', 'Reactions', '🚀', 128, 128, 'rocket launch pump bullish'],
  ['like', 'Thumbs up', 'Reactions', '👍', 128, 128, 'thumbs up approve yes +1'],
  ['purplebtc', 'Purple Bitcoin heart', 'Reactions', '💜', 128, 128, 'purple heart nostr bitcoin love'],
  ['bolt', 'Zap', 'Reactions', '⚡', 128, 128, 'zap lightning sats power'],
  ['thanks', 'Thanks', 'Reactions', '🙏', 128, 128, 'thanks pray please grateful'],
  ['clap', 'Applause', 'Reactions', '👏', 128, 128, 'clap applause bravo'],
  ['btchug', 'Bitcoin hug', 'Reactions', '🫂', 128, 128, 'hug love bitcoin care'],
  ['eyes', 'Side eye', 'Reactions', '👀', 128, 128, 'eyes look watch sus notice'],
  ['think', 'Thinking', 'Reactions', '🤔', 128, 128, 'think hmm ponder'],
  ['blown', 'Mind blown', 'Reactions', '🤯', 128, 128, 'mind blown boom wow'],
  ['shock', 'Shocked', 'Reactions', '😱', 128, 128, 'shocked omg scream'],
  ['sad', 'Sad', 'Reactions', '😢', 128, 128, 'sad cry tear'],
  ['rage', 'Angry', 'Reactions', '😡', 128, 128, 'rage angry mad furious'],
  ['hodl', 'HODL', 'Reactions', '💎', 128, 128, 'hodl diamond hands hold'],
  ['stack', 'Stacking sats', 'Reactions', '🪙', 128, 128, 'stack sats coins bitcoin btc'],
  ['mine', 'Bitcoin miner', 'Reactions', '⛏️', 128, 128, 'mine miner pow block'],
  ['rekt', 'REKT', 'Reactions', '💀', 128, 128, 'rekt skull dead rip'],
  ['21m', '21 million', 'Reactions', '👑', 128, 128, '21m crown scarcity king bitcoin'],

  // Words (9 — 3 columns)
  ['gg', 'GG', 'Words', 'GG', 192, 96, 'gg good game'],
  ['omg', 'OMG', 'Words', 'OMG', 192, 96, 'omg oh my god'],
  ['omfg', 'OMFG', 'Words', 'OMFG', 192, 96, 'omfg shock'],
  ['lfg', 'LFG', 'Words', 'LFG', 192, 96, 'lfg lets go hype'],
  ['wagmi', 'WAGMI', 'Words', 'WAGMI', 192, 96, 'wagmi gonna make it'],
  ['ngmi', 'NGMI', 'Words', 'NGMI', 192, 96, 'ngmi not gonna make it'],
  ['100', '100%', 'Words', '💯', 192, 96, '100 percent facts based'],
  ['ohboy', 'OH BOY', 'Words', 'OH BOY', 192, 96, 'ohboy oh boy'],
  ['gm', 'GM', 'Words', '☀️', 128, 128, 'gm good morning sunrise'],

  // Originals (5 — final row)
  ['cool', 'Shades', 'Originals', '😎', 128, 128, 'cool shades sunglasses'],
  ['rocket', 'Rocket', 'Originals', '🚀', 128, 128, 'rocket moon launch'],
  ['heart', 'Purple heart', 'Originals', '💜', 128, 128, 'heart purple nostr love'],
  ['bigredheart', 'Big red heart', 'Originals', '❤️', 128, 128, 'big red heart flame love'],
  ['hug', 'Love', 'Originals', '❤️', 128, 128, 'hug love heart'],
] as const

export const CUSTOM_REACTION_EMOTES: readonly CustomReactionEmote[] =
  FIREWISP_MANIFEST_TUPLES.map(([id, label, group, fallback, width, height, keywords]) => {
    const shortcode = `fw_${id}`
    return {
      id,
      shortcode,
      key: `:${shortcode}:`,
      label,
      group,
      fallback,
      width,
      height,
      localSrc: `/emotes/webp/${id}.webp`,
      smallSrc: `/emotes/small/${id}.webp`,
      publicUrl: `${FIREWISP_EMOTE_BASE_URL}/webp/${id}.webp`,
      keywords: keywords.split(' '),
    }
  })

const LEGACY_REACTION_EMOTES: readonly CustomReactionEmote[] = [
  {
    id: 'legacy_gg',
    shortcode: 'gg',
    key: ':gg:',
    label: 'GG',
    group: 'Words',
    fallback: 'GG',
    width: 128,
    height: 128,
    localSrc: '/emotes/gg.png',
    smallSrc: '/emotes/gg.png',
    publicUrl: `${FIREWISP_EMOTE_BASE_URL}/gg.png`,
    keywords: ['gg'],
  },
  {
    id: 'legacy_wisp_orange',
    shortcode: 'wisp_orange',
    key: ':wisp_orange:',
    label: 'Fire Wisp Orange',
    group: 'Originals',
    fallback: '🔥',
    width: 128,
    height: 128,
    localSrc: '/emotes/wisp_orange.png',
    smallSrc: '/emotes/wisp_orange.png',
    publicUrl: `${FIREWISP_EMOTE_BASE_URL}/wisp_orange.png`,
    keywords: ['wisp'],
  },
  {
    id: 'legacy_wisp_green',
    shortcode: 'wisp_green',
    key: ':wisp_green:',
    label: 'Fire Wisp Green',
    group: 'Originals',
    fallback: '🔥',
    width: 128,
    height: 128,
    localSrc: '/emotes/wisp_green.png',
    smallSrc: '/emotes/wisp_green.png',
    publicUrl: `${FIREWISP_EMOTE_BASE_URL}/wisp_green.png`,
    keywords: ['wisp'],
  },
  {
    id: 'legacy_wisp_white',
    shortcode: 'wisp_white',
    key: ':wisp_white:',
    label: 'Fire Wisp White',
    group: 'Originals',
    fallback: '🔥',
    width: 128,
    height: 128,
    localSrc: '/emotes/wisp_white.png',
    smallSrc: '/emotes/wisp_white.png',
    publicUrl: `${FIREWISP_EMOTE_BASE_URL}/wisp_white.png`,
    keywords: ['wisp'],
  },
] as const

/**
 * Standard animated Pepe emotes (BetterTTV "pepe" set — the ones nostr users tag in notes via
 * NIP-30 emoji tags, e.g. :PepeLaugh:, :peepoHey:). Hosted locally under /emotes/standard and
 * exposed in the Standard emoji pack so every reader renders them out of the box.
 */
const STANDARD_PEPE_MANIFEST: readonly (readonly [string, string, string])[] = [
  ['PepeLaugh', 'Pepe laugh', 'pepe laugh lol haha'],
  ['PepeHands', 'Pepe hands', 'pepe sad hands cry'],
  ['PepePls', 'Pepe please', 'pepe pls pray beg'],
  ['pepeJam', 'pepe Jam', 'pepe dance jam music'],
  ['PepeWhy', 'Pepe why', 'pepe why confused'],
  ['PepeBruh', 'Pepe bruh', 'pepe bruh moment'],
  ['PepeMoney', 'Pepe money', 'pepe money rich cash'],
  ['peepoHey', 'peepo hey', 'peepo hey hello wave'],
  ['peepoClap', 'peepo clap', 'peepo clap applause'],
  ['peepoLeave', 'peepo leave', 'peepo leave bye door'],
  ['peepoDJ', 'peepo DJ', 'peepo dj music rave'],
  ['peepoArrive', 'peepo arrive', 'peepo arrive hi enter'],
  ['Pepega', 'Pepega', 'pepega stupid derp'],
]

export const STANDARD_PEPE_EMOTES: readonly CustomReactionEmote[] = STANDARD_PEPE_MANIFEST.map(
  ([name, label, keywords]) => ({
    id: `std_${name.toLowerCase()}`,
    shortcode: name.toLowerCase(),
    key: `:${name.toLowerCase()}:`,
    label,
    group: 'Reactions',
    fallback: '🐸',
    width: 128,
    height: 128,
    localSrc: `/emotes/standard/${name}.webp`,
    smallSrc: `/emotes/standard/small/${name}.webp`,
    publicUrl: `${FIREWISP_EMOTE_BASE_URL}/standard/${name}.webp`,
    keywords: keywords.split(' '),
  }),
)

const STANDARD_PEPE_SHORTCODES = new Set(STANDARD_PEPE_EMOTES.map((e) => e.shortcode))

function isLocalBuiltinShortcode(shortcode: string): boolean {
  return shortcode.startsWith('fw_') || STANDARD_PEPE_SHORTCODES.has(shortcode.toLowerCase())
}

const BUILTIN_BY_KEY = new Map<string, CustomReactionEmote>(
  [...CUSTOM_REACTION_EMOTES, ...LEGACY_REACTION_EMOTES, ...STANDARD_PEPE_EMOTES].map((emote) => [
    emote.key,
    emote,
  ]),
)

const BUILTIN_BY_SHORTCODE = new Map<string, CustomReactionEmote>(
  [...CUSTOM_REACTION_EMOTES, ...LEGACY_REACTION_EMOTES, ...STANDARD_PEPE_EMOTES].map((emote) => [
    emote.shortcode.toLowerCase(),
    emote,
  ]),
)

const TEXT_SHORTCODE_SCAN_RE = /:([a-zA-Z0-9_-]{1,64}):/g

export const SHORTCODE_RE = /^:([a-z0-9_.+-]{1,48}):$/i

/**
 * Extracts and lowercases a NIP-30 `:shortcode:` reaction token, or returns null.
 */
export function extractShortcode(key: string): string | null {
  const match = (key || '').trim().match(SHORTCODE_RE)
  return match ? match[1].toLowerCase() : null
}

/**
 * Looks up a built-in Fire Wisp custom reaction emote by normalized `:shortcode:` key.
 */
export function getBuiltinEmoteByKey(key: string): CustomReactionEmote | undefined {
  return BUILTIN_BY_KEY.get((key || '').trim().toLowerCase())
}

/**
 * Looks up a built-in Fire Wisp custom emote by bare shortcode (without colons).
 */
export function getBuiltinEmoteByShortcode(shortcode: string): CustomReactionEmote | undefined {
  return BUILTIN_BY_SHORTCODE.get((shortcode || '').trim().toLowerCase())
}

/**
 * Searches the 32 Fire Wisp custom emotes by shortcode, label, or keywords.
 */
export function searchCustomEmotes(query: string, limit = 32): CustomReactionEmote[] {
  const q = query.trim().toLowerCase()
  if (!q) return CUSTOM_REACTION_EMOTES.slice(0, limit)
  const scored: Array<{ emote: CustomReactionEmote; score: number }> = []
  for (const emote of CUSTOM_REACTION_EMOTES) {
    const sc = emote.shortcode.toLowerCase()
    const id = emote.id.toLowerCase()
    let score = 0
    if (sc === q || id === q) score = 100
    else if (sc.startsWith(q) || id.startsWith(q)) score = 75
    else if (sc.includes(q) || id.includes(q)) score = 50
    else if (emote.keywords.some((k) => k.startsWith(q))) score = 35
    else if (emote.label.toLowerCase().includes(q)) score = 20
    if (score > 0) scored.push({ emote, score })
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map((s) => s.emote)
}

/**
 * Appends NIP-30 `["emoji", shortcode, publicUrl]` tags for built-in `:fw_*:` emotes and
 * optional user NIP-30 custom emoji packs present in `text`, avoiding duplicates and capping tags.
 */
export function appendNip30EmojiTags(
  text: string,
  tags: string[][],
  userEmojiLookup?: Readonly<Record<string, string>>,
  maxTags = 50,
): void {
  if (!text) return
  const existing = new Set<string>()
  for (const tag of tags) {
    if (tag[0] === 'emoji' && typeof tag[1] === 'string') {
      existing.add(tag[1].trim().toLowerCase())
    }
  }
  let normalizedUserLookup: Map<string, string> | null = null
  if (userEmojiLookup) {
    normalizedUserLookup = new Map<string, string>()
    for (const [rawCode, rawUrl] of Object.entries(userEmojiLookup)) {
      const lower = rawCode.trim().toLowerCase()
      if (!lower || normalizedUserLookup.has(lower)) continue
      const safe = sanitizePublicHttpsUrl(rawUrl)
      if (safe) normalizedUserLookup.set(lower, safe)
    }
  }

  TEXT_SHORTCODE_SCAN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TEXT_SHORTCODE_SCAN_RE.exec(text)) !== null) {
    if (existing.size >= maxTags) break
    const rawCode = match[1]
    const code = rawCode.toLowerCase()
    if (existing.has(code)) continue

    const builtin = BUILTIN_BY_SHORTCODE.get(code)
    if (builtin && isLocalBuiltinShortcode(builtin.shortcode)) {
      existing.add(code)
      tags.push(['emoji', builtin.shortcode, builtin.publicUrl])
      continue
    }

    const userUrl = normalizedUserLookup?.get(code)
    if (userUrl) {
      existing.add(code)
      tags.push(['emoji', rawCode, userUrl])
    }
  }
}

/**
 * Appends NIP-30 `["emoji", shortcode, publicUrl]` tags for any built-in Fire Wisp
 * `:fw_*:` shortcodes present in `text`, avoiding duplicates and capping total tags.
 */
export function appendBuiltinNip30EmojiTags(
  text: string,
  tags: string[][],
  maxTags = 50,
): void {
  appendNip30EmojiTags(text, tags, undefined, maxTags)
}

/**
 * Builds a shortcode -> image src map for built-in `:fw_*:` and optional user NIP-30 shortcodes
 * in draft text (e.g. Composer preview).
 */
export function buildEmojiMapFromText(
  text: string,
  userEmojiLookup?: Readonly<Record<string, string>>,
): Map<string, string> {
  const map = new Map<string, string>()
  if (!text) return map
  let normalizedUserLookup: Map<string, string> | null = null
  if (userEmojiLookup) {
    normalizedUserLookup = new Map<string, string>()
    for (const [rawCode, rawUrl] of Object.entries(userEmojiLookup)) {
      const lower = rawCode.trim().toLowerCase()
      if (!lower || normalizedUserLookup.has(lower)) continue
      const safe = sanitizePublicHttpsUrl(rawUrl)
      if (safe) normalizedUserLookup.set(lower, safe)
    }
  }
  TEXT_SHORTCODE_SCAN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TEXT_SHORTCODE_SCAN_RE.exec(text)) !== null) {
    const rawCode = match[1]
    if (map.has(rawCode)) continue
    const lower = rawCode.toLowerCase()
    const builtin = BUILTIN_BY_SHORTCODE.get(lower)
    if (builtin && isLocalBuiltinShortcode(builtin.shortcode)) {
      map.set(rawCode, builtin.localSrc)
      continue
    }
    const userUrl = normalizedUserLookup?.get(lower)
    if (userUrl) {
      map.set(rawCode, userUrl)
    }
  }
  return map
}

/**
 * Builds a local-src emoji map for built-in `:fw_*:` shortcodes in draft text (e.g. Composer preview).
 */
export function buildBuiltinEmojiMapFromText(text: string): Map<string, string> {
  return buildEmojiMapFromText(text)
}

/**
 * Extracts and validates the NIP-30 `["emoji", shortcode, url]` image URL from event tags.
 */
export function extractNip30EmojiUrl(tags: string[][], emojiKey: string): string | null {
  const shortcode = extractShortcode(emojiKey)
  if (!shortcode || !Array.isArray(tags)) return null
  for (const tag of tags) {
    if (tag[0] !== 'emoji' || !tag[2]) continue
    const tagCode = (tag[1] || '').trim().replace(/^:+|:+$/g, '').toLowerCase()
    if (tagCode === shortcode) {
      const safe = sanitizePublicHttpsUrl(tag[2])
      if (safe) return safe
    }
  }
  return null
}

/**
 * Resolves the safe `<img>` src for a reaction key (local bundle for built-ins, sanitized HTTPS for remote NIP-30).
 */
export function resolveReactionEmoteSrc(
  emojiKey: string,
  tags?: string[][],
  storedUrl?: string,
): string | null {
  const builtin = getBuiltinEmoteByKey(emojiKey)
  if (builtin) return builtin.localSrc
  if (storedUrl) {
    const safeStored = sanitizePublicHttpsUrl(storedUrl)
    if (safeStored) return safeStored
  }
  if (tags) {
    return extractNip30EmojiUrl(tags, emojiKey)
  }
  return null
}
