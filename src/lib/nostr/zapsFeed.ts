import type { Event } from 'nostr-tools/pure'
import { extractZapReceiptBlockHeight } from '../blockClock'
import { isValidHex64 } from '../sanitize'
import { encodeLiveNaddr, KIND_LIVE_ACTIVITY } from './nip53'
import { verifyZapReceiptEnvelope } from './nip57'

export interface LiveZapItem {
  id: string
  senderPubkey: string
  recipientPubkey: string
  sats: number
  comment?: string
  targetEventId?: string
  targetLiveNaddr?: string
  createdAt: number
  blockHeight?: number | null
}

export interface LiveZapsStats {
  totalSats: number
  zapCount: number
  zapsPerMinute: number
}

function parseLiveATagToNaddr(rawATag?: string): string | undefined {
  if (!rawATag || !rawATag.startsWith(`${KIND_LIVE_ACTIVITY}:`)) return undefined
  const first = rawATag.indexOf(':')
  const second = rawATag.indexOf(':', first + 1)
  if (second <= first + 1) return undefined
  const hostPk = rawATag.slice(first + 1, second).toLowerCase()
  const dTag = rawATag.slice(second + 1).trim()
  if (!isValidHex64(hostPk) || !dTag) return undefined
  return encodeLiveNaddr(hostPk, dTag)
}

/**
 * Strictly parses a NIP-57 kind-9735 zap receipt for the live zap feed.
 * Audit run-2 batch D (`lightning.lb8.parselivezapreceipt-weak-parser`): delegates to the full
 * `verifyZapReceiptEnvelope` (event signature, signed inner kind:9734 description, description-hash
 * or desc-amount binding, exact amount agreement — no ±1 sat tolerance, recipient p tag, preimage).
 */
export function parseLiveZapReceipt(ev: Event, nowSec = Math.floor(Date.now() / 1000)): LiveZapItem | null {
  if (ev.kind !== 9735) return null
  if (ev.created_at > nowSec + 300) return null

  const verified = verifyZapReceiptEnvelope(ev)
  if (!verified) return null

  const rawRecipient = verified.recipientPubkey
  if (!rawRecipient || !isValidHex64(rawRecipient)) return null

  let targetATag = ev.tags.find((t) => t[0] === 'a' && t[1])?.[1]?.trim()
  if (!targetATag && verified.tags) {
    targetATag = verified.tags.find((t) => t[0] === 'a' && t[1])?.[1]?.trim()
  }
  const targetLiveNaddr = parseLiveATagToNaddr(targetATag)

  return {
    id: ev.id,
    senderPubkey: verified.senderPubkey,
    recipientPubkey: rawRecipient,
    sats: verified.sats,
    ...(verified.comment ? { comment: verified.comment.slice(0, 280) } : {}),
    targetEventId: targetLiveNaddr ? undefined : verified.targetEventId,
    targetLiveNaddr,
    createdAt: ev.created_at,
    blockHeight: extractZapReceiptBlockHeight(ev),
  }
}

export function computeLiveZapsStats(
  items: readonly LiveZapItem[],
  nowSec = Math.floor(Date.now() / 1000),
): LiveZapsStats {
  if (items.length === 0) {
    return { totalSats: 0, zapCount: 0, zapsPerMinute: 0 }
  }
  let totalSats = 0
  let oldest = items[0].createdAt
  for (const item of items) {
    totalSats += item.sats
    if (item.createdAt < oldest) oldest = item.createdAt
  }
  const spanMinutes = Math.max(1, (nowSec - oldest) / 60)
  const zapsPerMinute = Math.round((items.length / spanMinutes) * 10) / 10
  return {
    totalSats,
    zapCount: items.length,
    zapsPerMinute,
  }
}
