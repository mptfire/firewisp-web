import type { Event } from 'nostr-tools/pure'
import { decode as bech32NostrDecode } from 'nostr-tools/nip19'
import { isValidHex64 } from '../sanitize'

export interface NotificationEntryForGrouping {
  id: string
  event: Event
  targetEventId: string | null
  isZapPollVote: boolean
  zapSats: number
  zapComment: string
  actorPubkey: string
}

export type NotificationDisplayRow =
  | {
      kind: 'single'
      key: string
      latestTimestamp: number
      id: string
    }
  | {
      kind: 'grouped'
      key: string
      referencedEventId: string
      latestTimestamp: number
      zaps: NotificationEntryForGrouping[]
      reposts: NotificationEntryForGrouping[]
      reactions: NotificationEntryForGrouping[]
      totalZapSats: number
      eventIds: string[]
    }

const LIVE_CHAT_MENTION_RE = /nostr:(npub1[0-9a-z]+|nprofile1[0-9a-z]+)/gi

function contentMentionsPubkey(content: string, targetHex: string): boolean {
  if (!content) return false
  LIVE_CHAT_MENTION_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = LIVE_CHAT_MENTION_RE.exec(content)) !== null) {
    try {
      const decoded = bech32NostrDecode(match[1])
      if (decoded.type === 'npub' && typeof decoded.data === 'string') {
        if (decoded.data.toLowerCase() === targetHex) return true
      } else if (decoded.type === 'nprofile') {
        const ptr = decoded.data as { pubkey?: string }
        if (typeof ptr?.pubkey === 'string' && ptr.pubkey.toLowerCase() === targetHex) return true
      }
    } catch {
      // ignore malformed bech32
    }
    if (LIVE_CHAT_MENTION_RE.lastIndex === match.index) LIVE_CHAT_MENTION_RE.lastIndex++
  }
  return false
}

/**
 * Client-side ingest guard: ensure relays cannot slip stray kind:1/6/7/16/1111/1311 events
 * into the notification inbox when they do not actually carry a `p` tag for `cleanPk`.
 * For kind:1311 live-stream chat messages, also require either an explicit `@` mention of
 * `cleanPk` in content or a direct `e` reply tag so routine stream-host chatter never floods
 * the Notifications tab.
 * (kind:9735 and kind:9323 are bound by dedicated recipient verifiers before this check.)
 */
export function isNotificationAddressedToPubkey(ev: Event, cleanPk: string): boolean {
  if (!cleanPk) return false
  if (ev.kind === 9735 || ev.kind === 9323) return true
  const target = cleanPk.trim().toLowerCase()
  const hasPTag = ev.tags.some(
    (t) => t[0] === 'p' && typeof t[1] === 'string' && t[1].trim().toLowerCase() === target,
  )
  if (!hasPTag) return false
  if (ev.kind === 1311) {
    const hasReplyETag = ev.tags.some((t) => t[0] === 'e' && typeof t[1] === 'string' && isValidHex64(t[1]))
    return hasReplyETag || contentMentionsPubkey(ev.content || '', target)
  }
  return true
}

function isGroupableKind(kind: number): boolean {
  return kind === 9735 || kind === 6 || kind === 16 || kind === 7
}

/**
 * Mirrors Fire Wisp Android (`NotificationsViewModel.groupNotificationsByNote`):
 * aggregates zaps (9735), reposts (6/16), and reactions (7) targeting the same note
 * when 2+ interactions exist on that note. Replies, mentions, quotes, scraps, zap-poll
 * votes, and single interactions stay individual rows.
 */
export function groupNotificationsByNote(
  entries: readonly NotificationEntryForGrouping[],
): NotificationDisplayRow[] {
  const buckets = new Map<string, NotificationEntryForGrouping[]>()
  const singles: NotificationDisplayRow[] = []

  for (const entry of entries) {
    const refId = entry.targetEventId?.trim().toLowerCase() || ''
    const canGroup = isGroupableKind(entry.event.kind) && Boolean(refId) && !entry.isZapPollVote
    if (canGroup) {
      const list = buckets.get(refId)
      if (list) list.push(entry)
      else buckets.set(refId, [entry])
    } else {
      singles.push({
        kind: 'single',
        key: entry.id,
        latestTimestamp: entry.event.created_at,
        id: entry.id,
      })
    }
  }

  const rows: NotificationDisplayRow[] = [...singles]
  for (const [referencedEventId, bucket] of buckets) {
    if (bucket.length === 1) {
      const only = bucket[0]
      rows.push({
        kind: 'single',
        key: only.id,
        latestTimestamp: only.event.created_at,
        id: only.id,
      })
      continue
    }

    const zaps = bucket
      .filter((e) => e.event.kind === 9735)
      .sort((a, b) => b.zapSats - a.zapSats || b.event.created_at - a.event.created_at)
    const reposts = bucket
      .filter((e) => e.event.kind === 6 || e.event.kind === 16)
      .sort((a, b) => b.event.created_at - a.event.created_at)
    const reactions = bucket
      .filter((e) => e.event.kind === 7)
      .sort((a, b) => b.event.created_at - a.event.created_at)
    const latestTimestamp = bucket.reduce(
      (max, e) => (e.event.created_at > max ? e.event.created_at : max),
      0,
    )
    const totalZapSats = zaps.reduce((sum, z) => sum + z.zapSats, 0)

    rows.push({
      kind: 'grouped',
      key: `group:${referencedEventId}`,
      referencedEventId,
      latestTimestamp,
      zaps,
      reposts,
      reactions,
      totalZapSats,
      eventIds: bucket.map((e) => e.id),
    })
  }

  rows.sort((a, b) => b.latestTimestamp - a.latestTimestamp)
  return rows
}
