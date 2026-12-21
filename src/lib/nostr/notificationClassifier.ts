import { verifyEvent, type Event } from 'nostr-tools/pure'
import { decode as bech32NostrDecode } from 'nostr-tools/nip19'
import { isValidHex64 } from '../sanitize'
import { extractReplyRefs } from './content'
import { isQuoteNotification } from './quote'

/**
 * Shared notification classifier — the single source of notification *meaning* for all
 * render surfaces (NotificationsPage, Layout unread badge, MiniCompanionPage).
 *
 * Pure, synchronous, deterministic: no React, no network, no store imports.
 * A `#p: me` match establishes DISCOVERY only — it does not establish that the event
 * targets a note authored by the user. Target ownership is resolved from evidence
 * (hydrated target event, verified embedded repost payload) and represented explicitly
 * as self / other / unknown so missing data can never produce a false ownership claim.
 *
 * Classifications are derived at render time from the live events map, so they improve
 * automatically when a previously-missing target event arrives. Never persist labels.
 */

export type NotificationType =
  | 'reply-to-you'
  | 'mention'
  | 'thread-reply'
  | 'thread-participation'
  | 'quote'
  | 'repost-own'
  | 'repost-mention'
  | 'repost-reference'
  | 'repost-other'
  | 'reaction-own'
  | 'reaction-reply'
  | 'reaction-thread'
  | 'reaction-mention'
  | 'reaction-reference'
  | 'reaction-other'
  | 'zap-note'
  | 'zap-you'
  | 'scrap'
  | 'unknown'

export type NotificationAttribution = 'confirmed' | 'unknown'

export interface NotificationClassification {
  kind: number
  type: NotificationType
  attribution: NotificationAttribution
  /** Ownership of the interaction TARGET (the note being reposted/reacted/zapped/scrapbed). */
  ownership: 'self' | 'other' | 'unknown'
  targetEventId: string | null
  targetAuthorPubkey: string | null
  /** Addressable target coordinate (e.g. "30311:<host>:<d>") for live-stream Scraps/zaps. */
  streamCoordinate: string | null
  /** Populated for valid kind:9323 receipts only. */
  scrap: { amountGrains: string; txid: string; vout: number; txidVoutKey: string } | null
}

export interface NotificationContext {
  ownPubkey: string
  events: Record<string, Event>
}

const MENTION_URI_RE = /nostr:(npub1[0-9a-z]+|nprofile1[0-9a-z]+)/gi

function tagValue(ev: Event, name: string): string | undefined {
  return ev.tags.find((t) => t[0] === name && t[1])?.[1]
}

function eTagCandidates(ev: Event): Array<{ id: string; marker?: string }> {
  return ev.tags
    .filter((t) => t[0] === 'e' && t[1] && isValidHex64(t[1]))
    .map((t) => ({ id: t[1].toLowerCase(), marker: t[3] }))
}

/** Last non-`root` e tag when one exists (NIP-25: the reacted-to event is the last copied
 *  reference, the root tag points at the thread root), else the last e tag. */
function primaryETagId(ev: Event): string | null {
  const candidates = eTagCandidates(ev)
  if (candidates.length === 0) return null
  const nonRoot = candidates.filter((c) => c.marker !== 'root')
  return (nonRoot.length > 0 ? nonRoot[nonRoot.length - 1] : candidates[candidates.length - 1]).id
}

function contentExplicitlyMentions(ev: Event, ownPubkey: string): boolean {
  const content = ev.content || ''
  MENTION_URI_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = MENTION_URI_RE.exec(content)) !== null) {
    try {
      const decoded = bech32NostrDecode(match[1])
      if (decoded.type === 'npub' || decoded.type === 'nprofile') {
        const pointer = decoded.data as { pubkey?: string }
        if (pointer && typeof pointer.pubkey === 'string' && pointer.pubkey.toLowerCase() === ownPubkey) {
          return true
        }
        if (typeof decoded.data === 'string' && decoded.data.toLowerCase() === ownPubkey) return true
      }
    } catch {
      // malformed bech32 — keep scanning
    }
    if (MENTION_URI_RE.lastIndex === match.index) MENTION_URI_RE.lastIndex++
  }
  return false
}

/**
 * Verified embedded repost payload (kind 6/16 `content` JSON).
 * Returns the target id/author ONLY when the embedded event passes full signature
 * verification AND corresponds to one of the repost's own e tags (or no e tags exist).
 * A verified outer repost never authenticates the embedded payload on its own.
 */
function resolveEmbeddedRepostTarget(
  ev: Event,
  eCandidates: Array<{ id: string }>,
): { id: string; authorPubkey: string; attribution: NotificationAttribution } | null {
  const content = (ev.content || '').trim()
  if (!content.startsWith('{')) return null
  let parsed: {
    id?: unknown
    pubkey?: unknown
    sig?: unknown
    created_at?: unknown
    kind?: unknown
    tags?: unknown
    content?: unknown
  }
  try {
    parsed = JSON.parse(content)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const id = typeof parsed.id === 'string' ? parsed.id.toLowerCase() : ''
  const authorPubkey = typeof parsed.pubkey === 'string' ? parsed.pubkey.toLowerCase() : ''
  if (!isValidHex64(id) || !isValidHex64(authorPubkey)) return null
  if (eCandidates.length > 0 && !eCandidates.some((c) => c.id === id)) return null
  try {
    if (!verifyEvent(parsed as unknown as Event)) return null
  } catch {
    return null
  }
  return { id, authorPubkey, attribution: 'confirmed' }
}

function embeddedRepostContent(ev: Event): string {
  const content = (ev.content || '').trim()
  if (!content.startsWith('{')) return ''
  try {
    const parsed = JSON.parse(content) as { content?: unknown }
    return typeof parsed.content === 'string' ? parsed.content : ''
  } catch {
    return ''
  }
}

function targetOwnership(
  authorPubkey: string | null,
  ownPubkey: string,
): 'self' | 'other' | 'unknown' {
  if (!authorPubkey) return 'unknown'
  return authorPubkey === ownPubkey ? 'self' : 'other'
}

/** Valid kind:9323 notification receipt — mirrors the canonical `parseScrapReceipt`
 *  validation (useScrapStore) plus the 9b0f58b audit bounds and recipient p-tag check.
 *  Kept local to avoid a store-module import cycle (useScrapStore imports useNostrStore). */
export function isValidNotificationScrapReceipt(ev: Event, ownPubkey: string): boolean {
  if (!ev || ev.kind !== 9323 || !Array.isArray(ev.tags)) return false
  if (!verifyEvent(ev)) return false
  const me = ownPubkey.trim().toLowerCase()
  if (!ev.tags.some((t) => t[0] === 'p' && typeof t[1] === 'string' && t[1].toLowerCase() === me)) {
    return false
  }
  const get = (name: string): string | undefined => ev.tags.find((t) => t[0] === name)?.[1]
  const txid = (get('txid') ?? '').toLowerCase()
  const voutRaw = get('vout') ?? ''
  const amount = get('amount') ?? ''
  const payto = ev.tags.find(
    (t) => t[0] === 'payto' && t[1] === 'scruple' && typeof t[2] === 'string' && t[2].trim() !== '',
  )
  if (!/^[0-9a-f]{64}$/.test(txid)) return false
  if (!/^\d{1,6}$/.test(voutRaw)) return false
  if (!/^[1-9]\d{0,18}$/.test(amount)) return false
  return Boolean(payto)
}

export function scrapOutpointKeyOf(ev: Event): string | null {
  const get = (name: string): string | undefined => ev.tags.find((t) => t[0] === name)?.[1]
  const txid = (get('txid') ?? '').toLowerCase()
  const voutRaw = get('vout') ?? ''
  if (!/^[0-9a-f]{64}$/.test(txid) || !/^\d{1,6}$/.test(voutRaw)) return null
  return `${txid}:${voutRaw}`
}

/** Classify one notification event. */
export function classifyNotification(ev: Event, ctx: NotificationContext): NotificationClassification {
  const ownPubkey = ctx.ownPubkey.trim().toLowerCase()
  const base: NotificationClassification = {
    kind: ev.kind,
    type: 'unknown',
    attribution: 'unknown',
    ownership: 'unknown',
    targetEventId: null,
    targetAuthorPubkey: null,
    streamCoordinate: null,
    scrap: null,
  }

  if (!ev || typeof ev.kind !== 'number') return base

  // ---- kind 6 / 16: reposts -------------------------------------------------
  if (ev.kind === 6 || ev.kind === 16) {
    const eCandidates = eTagCandidates(ev)
    const embedded = resolveEmbeddedRepostTarget(ev, eCandidates)
    let targetEventId = embedded?.id ?? null
    let targetAuthorPubkey = embedded?.authorPubkey ?? null
    let attribution: NotificationAttribution = embedded ? 'confirmed' : 'unknown'

    const primaryE = primaryETagId(ev)
    if (primaryE) {
      targetEventId = primaryE
      const cached = ctx.events[primaryE]
      if (cached) {
        targetAuthorPubkey = cached.pubkey.toLowerCase()
        attribution = 'confirmed'
      } else if (!embedded) {
        targetAuthorPubkey = null
      }
    }
    const ownership = targetOwnership(targetAuthorPubkey, ownPubkey)
    const targetEvent = targetEventId ? ctx.events[targetEventId] : undefined
    const targetForMentionCheck = targetEvent ?? (embedded ? ({ content: embeddedRepostContent(ev), tags: [] } as unknown as Event) : null)
    let type: NotificationType
    if (ownership === 'self') type = 'repost-own'
    else if (attribution === 'confirmed' && targetForMentionCheck && contentExplicitlyMentions(targetForMentionCheck, ownPubkey))
      type = 'repost-mention'
    else if (attribution === 'confirmed') type = 'repost-reference'
    else type = 'repost-other'
    return { ...base, kind: ev.kind, type, attribution, ownership, targetEventId, targetAuthorPubkey }
  }

  // ---- kind 7: reactions ----------------------------------------------------
  if (ev.kind === 7) {
    const targetEventId = primaryETagId(ev)
    const target = targetEventId ? ctx.events[targetEventId] : undefined
    const targetAuthorPubkey = target ? target.pubkey.toLowerCase() : null
    const ownership = targetOwnership(targetAuthorPubkey, ownPubkey)
    let type: NotificationType
    if (ownership === 'self') type = 'reaction-own'
    else if (target) {
      const refs = extractReplyRefs(target)
      const parentAuthor = refs.replyId
        ? ctx.events[refs.replyId]?.pubkey?.toLowerCase() ?? null
        : null
      const rootAuthor = refs.rootId ? ctx.events[refs.rootId]?.pubkey?.toLowerCase() ?? null : null
      if (parentAuthor === ownPubkey) type = 'reaction-reply'
      else if (rootAuthor === ownPubkey) type = 'reaction-thread'
      else if (contentExplicitlyMentions(target, ownPubkey)) type = 'reaction-mention'
      else type = 'reaction-reference'
    } else type = 'reaction-other'
    return { ...base, kind: ev.kind, type, attribution: target ? 'confirmed' : 'unknown', ownership, targetEventId, targetAuthorPubkey }
  }

  // ---- kind 1 / 1111: replies, mentions, quotes ------------------------------
  if (ev.kind === 1 || ev.kind === 1111) {
    if (isQuoteNotification(ev, ownPubkey, ctx.events).isQuote) {
      return { ...base, kind: ev.kind, type: 'quote', attribution: 'confirmed', ownership: 'self' }
    }
    let parentId: string | null = null
    let rootId: string | null = null
    if (ev.kind === 1111) {
      // NIP-22: lowercase e/p = parent, uppercase E/P = root. Never interchange them.
      parentId = tagValue(ev, 'e') ?? tagValue(ev, 'E') ?? null
      rootId = tagValue(ev, 'E') ?? parentId
    } else {
      const refs = extractReplyRefs(ev)
      parentId = refs.replyId ?? refs.rootId ?? null
      rootId = refs.rootId ?? parentId
    }
    const parentAuthor = parentId ? ctx.events[parentId]?.pubkey?.toLowerCase() ?? null : null
    const rootAuthor = rootId ? ctx.events[rootId]?.pubkey?.toLowerCase() ?? null : null
    const explicitMention = contentExplicitlyMentions(ev, ownPubkey)
    const parentIsRoot = parentId !== null && rootId !== null && parentId === rootId
    let type: NotificationType
    if (parentAuthor === ownPubkey) type = 'reply-to-you'
    else if (rootAuthor === ownPubkey && parentId) type = 'thread-reply'
    else if (explicitMention && (!parentId || parentIsRoot)) type = 'mention'
    else if (explicitMention) type = 'thread-participation'
    else if (parentId && !parentIsRoot) type = 'thread-participation'
    else if (rootAuthor !== null && rootAuthor !== ownPubkey) type = 'thread-participation'
    else type = 'mention'
    const targetEventId = parentId ?? rootId
    return {
      ...base,
      kind: ev.kind,
      type,
      attribution: parentAuthor || rootAuthor ? 'confirmed' : 'unknown',
      ownership: parentAuthor === ownPubkey || rootAuthor === ownPubkey ? 'self' : 'other',
      targetEventId,
      targetAuthorPubkey: parentAuthor ?? rootAuthor ?? null,
    }
  }

  // ---- kind 1311: live-stream chat mentions & direct replies ----------------
  if (ev.kind === 1311) {
    const a = ev.tags.find((t) => t[0] === 'a' && t[1])?.[1] ?? null
    const explicitMention = contentExplicitlyMentions(ev, ownPubkey)
    const replyTargetId = primaryETagId(ev)
    return {
      ...base,
      kind: ev.kind,
      type: explicitMention ? 'mention' : 'reply-to-you',
      attribution: 'confirmed',
      ownership: 'self',
      targetEventId: replyTargetId,
      streamCoordinate: a,
    }
  }

  // ---- kind 9735: zap receipts (p = recipient, MUST per NIP-57) --------------
  if (ev.kind === 9735) {
    const e = tagValue(ev, 'e') ?? null
    const a = ev.tags.find((t) => t[0] === 'a' && t[1])?.[1] ?? null
    const type: NotificationType = e ? 'zap-note' : 'zap-you'
    return {
      ...base,
      kind: ev.kind,
      type,
      attribution: 'confirmed',
      ownership: 'self',
      targetEventId: e,
      streamCoordinate: a,
    }
  }

  // ---- kind 9323: Scrap receipts (p = recipient) ------------------------------
  if (ev.kind === 9323) {
    if (!isValidNotificationScrapReceipt(ev, ownPubkey)) return base
    const txid = tagValue(ev, 'txid')!.toLowerCase()
    const vout = Number(tagValue(ev, 'vout'))
    const e = tagValue(ev, 'e') ?? null
    const a = ev.tags.find((t) => t[0] === 'a' && t[1])?.[1] ?? null
    return {
      ...base,
      kind: ev.kind,
      type: 'scrap',
      attribution: 'confirmed',
      ownership: 'self',
      targetEventId: e,
      streamCoordinate: a,
      scrap: { amountGrains: tagValue(ev, 'amount')!, txid, vout, txidVoutKey: `${txid}:${vout}` },
    }
  }

  return base
}

const REACTION_SUFFIX: Record<string, string> = {
  'reaction-own': 'to your note',
  'reaction-reply': 'to a reply to your note',
  'reaction-thread': 'to a reply in your thread',
  'reaction-mention': 'to a note that mentions you',
  'reaction-reference': "to a note you're referenced in",
}

/** Reaction relationship suffix for surfaces that render the emoji themselves
 *  (NIP-30 custom emoji images) — e.g. `reacted <img/> to your note`. */
export function getNotificationReactionSuffix(cls: NotificationClassification): string | null {
  if (cls.kind !== 7) return null
  switch (cls.type) {
    case 'reaction-own':
      return 'to your note'
    case 'reaction-reply':
      return 'to a reply to your note'
    case 'reaction-thread':
      return 'to a reply in your thread'
    case 'reaction-mention':
      return 'to a note that mentions you'
    case 'reaction-reference':
      return "to a note you're referenced in"
    default:
      return null
  }
}

/** Human action text for a classification. Reaction emoji rendering stays at the call
 *  site (NIP-30 custom emoji images) — pass it via `opts.reactionDisplay`.
 *  `opts.zapSats` / `opts.scrapAmountText` come from the caller's zap/scrap parsing. */
export function getNotificationActionText(
  ev: Event,
  cls: NotificationClassification,
  opts: { reactionDisplay?: string; zapSats?: number; scrapAmountText?: string } = {},
): string {
  switch (cls.type) {
    case 'repost-own':
      return 'reposted your note'
    case 'repost-mention':
      return 'reposted a note that mentions you'
    case 'repost-reference':
      return "reposted a note you're referenced in"
    case 'repost-other':
      return 'reposted a note'
    case 'reaction-own':
      return `reacted ${opts.reactionDisplay ?? ''} to your note`
    case 'reaction-reply':
      return `reacted ${opts.reactionDisplay ?? ''} to a reply to your note`
    case 'reaction-thread':
      return `reacted ${opts.reactionDisplay ?? ''} to a reply in your thread`
    case 'reaction-mention':
      return `reacted ${opts.reactionDisplay ?? ''} to a note that mentions you`
    case 'reaction-reference':
      return `reacted ${opts.reactionDisplay ?? ''} to a note you're referenced in`
    case 'reaction-other':
      return `reacted ${opts.reactionDisplay ?? ''}`
    case 'reply-to-you':
      return ev.kind === 1311 ? 'replied to you in live chat' : 'replied to your note'
    case 'mention':
      return ev.kind === 1311 ? 'mentioned you in live chat' : 'mentioned you'
    case 'thread-reply':
      return 'replied in your thread'
    case 'thread-participation':
      return "replied in a thread you're part of"
    case 'quote':
      return 'quoted your note'
    case 'zap-note':
      return opts.zapSats !== undefined
        ? `zapped ${opts.zapSats.toLocaleString()} sats`
        : 'zapped your note'
    case 'zap-you':
      return opts.zapSats !== undefined
        ? `zapped you ${opts.zapSats.toLocaleString()} sats`
        : 'zapped you'
    case 'scrap': {
      const amount = opts.scrapAmountText ?? 'scraps'
      return cls.streamCoordinate
        ? `scrapped ${amount} grains on your stream`
        : `scrapped ${amount} grains`
    }
    default:
      return 'replied or mentioned you'
  }
}
