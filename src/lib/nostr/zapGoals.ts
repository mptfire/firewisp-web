import type { Event } from 'nostr-tools/pure'
import { isValidHex64, sanitizePublicHttpsUrl, sanitizePublicRelayUrl } from '../sanitize'
import { verifyZapReceiptEnvelope } from './nip57'

export const KIND_ZAP_GOAL = 9041

export interface ZapGoal {
  id: string
  pubkey: string
  title: string
  summary?: string
  amountMsats: number
  targetSats: number
  relays: string[]
  closedAt?: number
  image?: string
  externalUrl?: string
  streamATag?: string
  createdAt: number
}

export interface ZapGoalProgress {
  raisedSats: number
  zapCount: number
  progressPct: number
  isClosed: boolean
  isReached: boolean
}

export function parseZapGoal(
  ev: Pick<Event, 'id' | 'kind' | 'pubkey' | 'tags' | 'content' | 'created_at'>,
): ZapGoal | null {
  if (ev.kind !== KIND_ZAP_GOAL) return null
  const pubkey = ev.pubkey.trim().toLowerCase()
  if (!isValidHex64(pubkey) || !isValidHex64(ev.id)) return null

  const rawAmount = ev.tags.find((t) => t[0] === 'amount' && t[1])?.[1]?.trim()
  if (!rawAmount || !/^\d+$/.test(rawAmount)) return null
  const amountMsats = Number(rawAmount)
  if (!Number.isSafeInteger(amountMsats) || amountMsats < 1000) return null
  const targetSats = Math.floor(amountMsats / 1000)

  const relays: string[] = []
  const seenRelays = new Set<string>()
  for (const t of ev.tags) {
    if (t[0] !== 'relays' && t[0] !== 'relay') continue
    for (const val of t.slice(1)) {
      const clean = sanitizePublicRelayUrl(val)
      if (clean && !seenRelays.has(clean)) {
        seenRelays.add(clean)
        relays.push(clean)
      }
    }
  }

  const rawClosed = ev.tags.find((t) => t[0] === 'closed_at' && t[1])?.[1]?.trim()
  const parsedClosed = rawClosed && /^\d+$/.test(rawClosed) ? Number(rawClosed) : NaN
  const closedAt = Number.isSafeInteger(parsedClosed) && parsedClosed > 0 ? parsedClosed : undefined

  const rawSummary = ev.tags.find((t) => t[0] === 'summary' && t[1])?.[1]?.trim()
  const title = (ev.content || '').trim().slice(0, 140) || rawSummary?.slice(0, 140) || 'Zap Goal'
  const summary =
    rawSummary && rawSummary !== title ? rawSummary.slice(0, 320) : undefined
  const image = sanitizePublicHttpsUrl(ev.tags.find((t) => t[0] === 'image' && t[1])?.[1]) || undefined
  const externalUrl = sanitizePublicHttpsUrl(ev.tags.find((t) => t[0] === 'r' && t[1])?.[1]) || undefined
  const streamATag = ev.tags.find((t) => t[0] === 'a' && t[1]?.startsWith('30311:'))?.[1]?.trim()

  return {
    id: ev.id.toLowerCase(),
    pubkey,
    title,
    summary,
    amountMsats,
    targetSats,
    relays: relays.slice(0, 8),
    closedAt,
    image,
    externalUrl,
    streamATag,
    createdAt: ev.created_at,
  }
}

/**
 * Cryptographically tallies verified NIP-57 `kind: 9735` zap receipts against a NIP-75 goal.
 * Rejects receipts not bound to `goal.pubkey`, not targeting `goal.id`, or published after `closedAt`.
 */
export function tallyZapGoalReceipts(
  goal: ZapGoal,
  receiptEvents: readonly Event[],
  nowSec = Math.floor(Date.now() / 1000),
): ZapGoalProgress {
  const seen = new Set<string>()
  let raisedSats = 0
  let zapCount = 0

  for (const ev of receiptEvents) {
    if (ev.kind !== 9735 || seen.has(ev.id)) continue
    if (goal.closedAt && ev.created_at > goal.closedAt) continue

    const info = verifyZapReceiptEnvelope(ev, { expectedRecipientPubkey: goal.pubkey })
    if (!info || info.sats <= 0) continue

    const targetsGoal =
      info.targetEventId?.toLowerCase() === goal.id ||
      ev.tags.some((t) => t[0] === 'e' && t[1]?.toLowerCase() === goal.id)
    if (!targetsGoal) continue

    seen.add(ev.id)
    raisedSats += info.sats
    zapCount += 1
  }

  const progressPct =
    goal.targetSats > 0 ? Math.min(100, Math.max(0, (raisedSats / goal.targetSats) * 100)) : 0
  const isClosed = Boolean(goal.closedAt && nowSec >= goal.closedAt)
  const isReached = raisedSats >= goal.targetSats

  return {
    raisedSats,
    zapCount,
    progressPct,
    isClosed,
    isReached,
  }
}

/**
 * Selects the best active NIP-75 goal for a profile (prefers newest open goal over closed goals).
 */
export function selectActiveProfileGoal(
  goals: readonly ZapGoal[],
  nowSec = Math.floor(Date.now() / 1000),
): ZapGoal | null {
  if (goals.length === 0) return null
  const open = goals.filter((g) => !g.closedAt || g.closedAt > nowSec)
  const pool = open.length > 0 ? open : [...goals]
  return [...pool].sort((a, b) => b.createdAt - a.createdAt)[0] ?? null
}
