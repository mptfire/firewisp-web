import type { Event } from 'nostr-tools/pure'
import { extractZapReceiptBlockHeight } from '../blockClock'
import { extractProfileNip30Emojis } from '../emotes/nip30'
import { extractShortcode } from '../nostr/customEmotes'
import { parseBolt11AmountSats, verifyZapReceiptEnvelope, type ZapReceiptVerificationOptions } from '../nostr/nip57'

export interface NostrProfile {
  pubkey: string
  name?: string
  display_name?: string
  about?: string
  picture?: string
  banner?: string
  nip05?: string
  lud16?: string
  website?: string
  bot?: boolean
  emojis?: Record<string, string>
  updatedAt: number
}

/** Trims/clips an unknown metadata field to a bounded string. */
export function clipStr(val: unknown, maxLen: number): string | undefined {
  return typeof val === 'string' && val.length > 0 ? val.slice(0, maxLen) : undefined
}

/** Normalizes a NIP-25 reaction content token (`+`, emoji, or `:shortcode:`). */
export function normalizeReactionEmoji(rawContent: string): string | null {
  const clean = (rawContent || '').trim()
  if (!clean || clean === '+' || clean === '❤️' || clean === '❤' || clean === '♥') {
    return '+'
  }
  if (clean === '-') return null
  const shortcode = extractShortcode(clean)
  if (shortcode) return `:${shortcode}:`
  return clean.slice(0, 16)
}

/** Parses a kind: 0 profile metadata event into a bounded NostrProfile record. */
export function parseProfileEvent(event: Event): NostrProfile | null {
  try {
    const raw = JSON.parse(event.content) as Record<string, unknown>
    const emojis = extractProfileNip30Emojis(event.tags)
    const isBot = raw.bot === true || raw.bot === 'true'
    return {
      pubkey: event.pubkey,
      name: clipStr(raw.name, 120),
      display_name: clipStr(raw.display_name, 120),
      about: clipStr(raw.about, 1000),
      picture: clipStr(raw.picture, 500),
      banner: clipStr(raw.banner, 500),
      nip05: clipStr(raw.nip05, 200),
      lud16: clipStr(raw.lud16, 200),
      website: clipStr(raw.website, 500),
      ...(isBot ? { bot: true } : {}),
      ...(emojis ? { emojis } : {}),
      updatedAt: event.created_at,
    }
  } catch {
    return null
  }
}

/** Extracts integer satoshi amount from a BOLT11 invoice string (0 when invalid). */
export function parseBolt11Sats(bolt11: string): number {
  return parseBolt11AmountSats(bolt11) ?? 0
}

/** Extracts verified sender, sat amount, comment, tags, and block height from a kind: 9735 receipt. */
export function parseZapReceiptInfo(
  ev: Event,
  options?: ZapReceiptVerificationOptions,
): {
  senderPubkey: string
  sats: number
  comment?: string
  tags?: string[][]
  blockHeight: number | null
} {
  const blockHeight = extractZapReceiptBlockHeight(ev)
  const verified = verifyZapReceiptEnvelope(ev, options)
  if (!verified) {
    return { senderPubkey: ev.pubkey.toLowerCase(), sats: 0, blockHeight }
  }
  return {
    senderPubkey: verified.senderPubkey,
    sats: verified.sats,
    ...(verified.comment ? { comment: verified.comment } : {}),
    ...(verified.tags ? { tags: verified.tags } : {}),
    blockHeight,
  }
}

/** Inserts an event ID into a capped, newest-first ID list without duplicates. */
export function insertSortedUnique(
  ids: string[],
  ev: Event,
  eventsMap: Record<string, Event>,
): string[] {
  if (ids.includes(ev.id)) return ids
  const next = [ev.id, ...ids]
  next.sort((a, b) => (eventsMap[b]?.created_at || 0) - (eventsMap[a]?.created_at || 0))
  return next.slice(0, 500)
}

/** Matches Wisp Android FeedSubscriptionManager dynamic follow window scaling. */
export function getFollowWindowSeconds(followCount: number): number {
  if (followCount <= 10) return 7 * 86400
  if (followCount <= 30) return 5 * 86400
  if (followCount <= 75) return 3 * 86400
  if (followCount <= 150) return 2 * 86400
  if (followCount <= 300) return 36 * 3600
  return 24 * 3600
}
