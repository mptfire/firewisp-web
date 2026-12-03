import { verifyEvent, type Event } from 'nostr-tools/pure'
import { isValidHex64 } from '../sanitize'
import { parseBolt11AmountSats } from './nip57'

export const KIND_ZAP_POLL = 6969

export type ZapPollType = 'singlechoice' | 'multiplechoice'

export interface ZapPollOption {
  id: string
  label: string
}

export interface ParsedZapPoll {
  eventId: string
  authorPubkey: string
  createdAt: number
  question: string
  options: ZapPollOption[]
  valueMinimum: number | null
  valueMaximum: number | null
  closedAt: number | null
  pollType: ZapPollType
}

export interface ZapPollOptionTally {
  id: string
  label: string
  sats: number
  voters: number
  satsPct: number
  votersPct: number
}

export interface ZapPollTally {
  options: ZapPollOptionTally[]
  totalSats: number
  totalVoters: number
  myVotedOptions: string[]
}

function parsePositiveIntTag(raw: string | undefined): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const val = Number(trimmed)
  if (!Number.isSafeInteger(val) || val <= 0) return null
  return val
}

export function parseZapPollEvent(ev: Event | null | undefined): ParsedZapPoll | null {
  if (!ev || ev.kind !== KIND_ZAP_POLL || !Array.isArray(ev.tags)) return null

  const options: ZapPollOption[] = []
  const seenOptionIds = new Set<string>()
  let valueMinimum: number | null = null
  let valueMaximum: number | null = null
  let closedAt: number | null = null
  let expiration: number | null = null
  let pollType: ZapPollType = 'singlechoice'

  for (const tag of ev.tags) {
    if (!Array.isArray(tag) || typeof tag[0] !== 'string') continue
    const key = tag[0]

    if (key === 'poll_option' && typeof tag[1] === 'string' && typeof tag[2] === 'string') {
      const id = tag[1].trim()
      const label = tag[2].trim().slice(0, 120)
      if (!id || !label || seenOptionIds.has(id)) continue
      seenOptionIds.add(id)
      options.push({ id, label })
      if (options.length >= 10) continue
    } else if (key === 'value_minimum' && valueMinimum === null) {
      valueMinimum = parsePositiveIntTag(tag[1])
    } else if (key === 'value_maximum' && valueMaximum === null) {
      valueMaximum = parsePositiveIntTag(tag[1])
    } else if (key === 'closed_at' && closedAt === null) {
      closedAt = parsePositiveIntTag(tag[1])
    } else if (key === 'expiration' && expiration === null) {
      expiration = parsePositiveIntTag(tag[1])
    } else if (key === 'polltype' && typeof tag[1] === 'string') {
      if (tag[1].trim().toLowerCase() === 'multiplechoice') {
        pollType = 'multiplechoice'
      }
    }
  }

  if (options.length < 2) return null

  if (valueMinimum !== null && valueMaximum !== null && valueMinimum > valueMaximum) {
    valueMaximum = null
  }

  return {
    eventId: ev.id.toLowerCase(),
    authorPubkey: ev.pubkey.toLowerCase(),
    createdAt: ev.created_at,
    question: (ev.content || '').trim(),
    options,
    valueMinimum,
    valueMaximum,
    closedAt: closedAt ?? expiration,
    pollType,
  }
}

export function buildZapPollTags(params: {
  options: readonly string[]
  valueMinimum?: number | null
  valueMaximum?: number | null
  closedAt?: number | null
  pollType?: ZapPollType
}): string[][] {
  const cleanedOptions = params.options
    .map((o) => o.trim().slice(0, 120))
    .filter((o) => o.length > 0)

  if (cleanedOptions.length < 2) {
    throw new Error('Zap poll must have at least 2 options')
  }
  if (cleanedOptions.length > 10) {
    throw new Error('Zap poll supports at most 10 options')
  }

  const tags: string[][] = cleanedOptions.map((label, index) => [
    'poll_option',
    String(index),
    label,
  ])

  const minSats = params.valueMinimum ?? null
  const maxSats = params.valueMaximum ?? null
  if (minSats !== null) {
    if (!Number.isSafeInteger(minSats) || minSats < 1) {
      throw new Error('Minimum zap amount must be a positive integer')
    }
  }
  if (maxSats !== null) {
    if (!Number.isSafeInteger(maxSats) || maxSats < 1) {
      throw new Error('Maximum zap amount must be a positive integer')
    }
  }
  if (minSats !== null && maxSats !== null && minSats > maxSats) {
    throw new Error('Minimum zap amount cannot exceed maximum zap amount')
  }

  if (minSats !== null) tags.push(['value_minimum', String(minSats)])
  if (maxSats !== null) tags.push(['value_maximum', String(maxSats)])

  if (params.closedAt != null) {
    if (!Number.isSafeInteger(params.closedAt) || params.closedAt <= 0) {
      throw new Error('Poll closing timestamp must be a valid positive Unix timestamp')
    }
    tags.push(['closed_at', String(params.closedAt)])
  }

  if (params.pollType) {
    tags.push(['polltype', params.pollType])
  }

  return tags
}

interface ValidPollVote {
  id: string
  createdAt: number
  senderPubkey: string
  optionId: string
  sats: number
}

export function tallyZapPollVotes(
  poll: ParsedZapPoll,
  receiptEvents: readonly Event[],
  myPubkey?: string | null,
): ZapPollTally {
  const optionSet = new Set(poll.options.map((o) => o.id))
  const seenReceiptIds = new Set<string>()
  const validVotes: ValidPollVote[] = []

  for (const ev of receiptEvents) {
    if (!ev || ev.kind !== 9735 || seenReceiptIds.has(ev.id)) continue
    seenReceiptIds.add(ev.id)
    if (!verifyEvent(ev)) continue
    if (poll.closedAt !== null && ev.created_at > poll.closedAt) continue

    const bolt11 = ev.tags.find((t) => t[0] === 'bolt11' && t[1])?.[1]
    const rawSats = bolt11 ? (parseBolt11AmountSats(bolt11) ?? 0) : 0
    if (rawSats <= 0) continue

    let outerTargetId = ev.tags
      .find((t) => t[0] === 'e' && typeof t[1] === 'string' && isValidHex64(t[1]))?.[1]
      ?.trim()
      .toLowerCase()
    const upperPTag = ev.tags
      .find((t) => t[0] === 'P' && typeof t[1] === 'string' && isValidHex64(t[1]))?.[1]
      ?.trim()
      .toLowerCase()
    const outerOption = ev.tags
      .find((t) => t[0] === 'poll_option' && typeof t[1] === 'string')?.[1]
      ?.trim()

    let sats = rawSats
    let descPubkey: string | undefined
    let descTargetId: string | undefined
    let descOption: string | undefined

    const desc = ev.tags.find((t) => t[0] === 'description' && t[1])?.[1]
    if (desc) {
      try {
        const parsed = JSON.parse(desc) as { pubkey?: unknown; tags?: unknown }
        if (typeof parsed.pubkey === 'string' && isValidHex64(parsed.pubkey)) {
          descPubkey = parsed.pubkey.trim().toLowerCase()
        }
        if (Array.isArray(parsed.tags)) {
          for (const t of parsed.tags) {
            if (!Array.isArray(t) || typeof t[0] !== 'string') continue
            if (t[0] === 'amount' && typeof t[1] === 'string') {
              const msats = Number(t[1])
              if (Number.isFinite(msats) && msats > 0) {
                const reqSats = Math.floor(msats / 1000)
                if (Math.abs(reqSats - rawSats) > 1) {
                  sats = 0
                }
              }
            } else if (!descTargetId && t[0] === 'e' && typeof t[1] === 'string' && isValidHex64(t[1])) {
              descTargetId = t[1].trim().toLowerCase()
            } else if (!descOption && t[0] === 'poll_option' && typeof t[1] === 'string') {
              descOption = t[1].trim()
            }
          }
        }
      } catch {
        // Ignore malformed description JSON and reject if amount check cannot be satisfied
      }
    }

    if (sats <= 0) continue

    const targetEventId = descTargetId ?? outerTargetId
    if (!targetEventId || targetEventId !== poll.eventId) continue
    if (descTargetId && outerTargetId && descTargetId !== outerTargetId) continue

    const optionId = descOption ?? outerOption
    if (!optionId || !optionSet.has(optionId)) continue

    if (poll.valueMinimum !== null && sats < poll.valueMinimum) continue
    if (poll.valueMaximum !== null && sats > poll.valueMaximum) continue

    const senderPubkey = descPubkey ?? upperPTag ?? ev.pubkey.toLowerCase()
    validVotes.push({
      id: ev.id,
      createdAt: ev.created_at,
      senderPubkey,
      optionId,
      sats,
    })
  }

  validVotes.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))

  const satsByOption = new Map<string, number>()
  const votersByOption = new Map<string, Set<string>>()
  for (const opt of poll.options) {
    satsByOption.set(opt.id, 0)
    votersByOption.set(opt.id, new Set<string>())
  }

  const allVoters = new Set<string>()
  const latestOptionByVoter = new Map<string, string>()

  if (poll.pollType === 'singlechoice') {
    for (const v of validVotes) {
      latestOptionByVoter.set(v.senderPubkey, v.optionId)
    }
    for (const v of validVotes) {
      if (latestOptionByVoter.get(v.senderPubkey) !== v.optionId) continue
      satsByOption.set(v.optionId, (satsByOption.get(v.optionId) || 0) + v.sats)
      votersByOption.get(v.optionId)?.add(v.senderPubkey)
      allVoters.add(v.senderPubkey)
    }
  } else {
    for (const v of validVotes) {
      satsByOption.set(v.optionId, (satsByOption.get(v.optionId) || 0) + v.sats)
      votersByOption.get(v.optionId)?.add(v.senderPubkey)
      allVoters.add(v.senderPubkey)
    }
  }

  let totalSats = 0
  for (const opt of poll.options) {
    totalSats += satsByOption.get(opt.id) || 0
  }
  const totalVoters = allVoters.size

  const myClean = myPubkey?.trim().toLowerCase() || null
  const myVotedOptions: string[] = []

  const options: ZapPollOptionTally[] = poll.options.map((opt) => {
    const sats = satsByOption.get(opt.id) || 0
    const votersSet = votersByOption.get(opt.id)!
    const voters = votersSet.size
    if (myClean && votersSet.has(myClean)) {
      myVotedOptions.push(opt.id)
    }
    return {
      id: opt.id,
      label: opt.label,
      sats,
      voters,
      satsPct: totalSats > 0 ? Math.round((sats / totalSats) * 100) : 0,
      votersPct: totalVoters > 0 ? Math.round((voters / totalVoters) * 100) : 0,
    }
  })

  return {
    options,
    totalSats,
    totalVoters,
    myVotedOptions,
  }
}

export function formatPollTimeRemaining(
  closedAt: number | null,
  nowSec = Math.floor(Date.now() / 1000),
): { closed: boolean; label: string } {
  if (closedAt === null) {
    return { closed: false, label: 'Open' }
  }
  const diff = closedAt - nowSec
  if (diff <= 0) {
    return { closed: true, label: 'Closed' }
  }
  const days = Math.floor(diff / 86400)
  const hours = Math.floor((diff % 86400) / 3600)
  const mins = Math.floor((diff % 3600) / 60)
  if (days > 0) {
    return { closed: false, label: `Ends in ${days}d ${hours}h` }
  }
  if (hours > 0) {
    return { closed: false, label: `Ends in ${hours}h ${mins}m` }
  }
  if (mins > 0) {
    return { closed: false, label: `Ends in ${mins}m` }
  }
  return { closed: false, label: 'Ends in <1m' }
}
