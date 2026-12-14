import { verifyEvent, type Event } from 'nostr-tools/pure'
import { isValidHex64, sanitizePublicRelayUrl } from '../sanitize'

export const KIND_POLL = 1068
export const KIND_POLL_RESPONSE = 1018

export type Nip88PollType = 'singlechoice' | 'multiplechoice'

export interface Nip88PollOption {
  id: string
  label: string
}

export interface ParsedNip88Poll {
  eventId: string
  authorPubkey: string
  createdAt: number
  question: string
  options: Nip88PollOption[]
  pollType: Nip88PollType
  endsAt: number | null
  relays: string[]
}

export interface Nip88PollOptionTally {
  id: string
  label: string
  votes: number
  pct: number
}

export interface Nip88PollTally {
  options: Nip88PollOptionTally[]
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

/**
 * Parses a NIP-88 kind:1068 poll event, returning null when fewer than 2 valid options exist.
 */
export function parseNip88PollEvent(ev: Event | null | undefined): ParsedNip88Poll | null {
  if (!ev || ev.kind !== KIND_POLL || !Array.isArray(ev.tags)) return null

  const options: Nip88PollOption[] = []
  const seenOptionIds = new Set<string>()
  let pollType: Nip88PollType = 'singlechoice'
  let endsAt: number | null = null
  const relays: string[] = []
  const seenRelays = new Set<string>()

  for (const tag of ev.tags) {
    if (!Array.isArray(tag) || typeof tag[0] !== 'string') continue
    const key = tag[0]

    if (key === 'option' && typeof tag[1] === 'string' && typeof tag[2] === 'string') {
      if (options.length >= 10) continue
      const id = tag[1].trim()
      const label = tag[2].trim().slice(0, 120)
      if (!id || !label || seenOptionIds.has(id)) continue
      seenOptionIds.add(id)
      options.push({ id, label })
    } else if (key === 'polltype' && typeof tag[1] === 'string') {
      if (tag[1].trim().toLowerCase() === 'multiplechoice') {
        pollType = 'multiplechoice'
      }
    } else if (key === 'endsAt' && endsAt === null) {
      endsAt = parsePositiveIntTag(tag[1])
    } else if (key === 'relay' && typeof tag[1] === 'string' && relays.length < 4) {
      const clean = sanitizePublicRelayUrl(tag[1])
      if (clean && !seenRelays.has(clean)) {
        seenRelays.add(clean)
        relays.push(clean)
      }
    }
  }

  if (options.length < 2) return null

  return {
    eventId: ev.id.toLowerCase(),
    authorPubkey: ev.pubkey.toLowerCase(),
    createdAt: ev.created_at,
    question: (ev.content || '').trim(),
    options,
    pollType,
    endsAt,
    relays,
  }
}

/**
 * Builds validated NIP-88 kind:1068 poll tags.
 */
export function buildNip88PollTags(params: {
  options: readonly string[]
  pollType?: Nip88PollType
  endsAt?: number | null
  relays?: readonly string[]
}): string[][] {
  const cleanedOptions = params.options
    .map((o) => o.trim().slice(0, 120))
    .filter((o) => o.length > 0)

  if (cleanedOptions.length < 2) {
    throw new Error('Poll must have at least 2 options')
  }
  if (cleanedOptions.length > 10) {
    throw new Error('Poll supports at most 10 options')
  }

  const tags: string[][] = cleanedOptions.map((label, idx) => ['option', `opt-${idx}`, label])
  tags.push(['polltype', params.pollType === 'multiplechoice' ? 'multiplechoice' : 'singlechoice'])

  if (params.endsAt != null) {
    if (!Number.isSafeInteger(params.endsAt) || params.endsAt <= 0) {
      throw new Error('Poll closing timestamp must be a valid positive Unix timestamp')
    }
    tags.push(['endsAt', String(params.endsAt)])
  }

  if (params.relays && params.relays.length > 0) {
    const seen = new Set<string>()
    for (const raw of params.relays) {
      const clean = sanitizePublicRelayUrl(raw)
      if (!clean || seen.has(clean)) continue
      seen.add(clean)
      tags.push(['relay', clean])
      if (seen.size >= 4) break
    }
  }

  return tags
}

/**
 * Builds validated NIP-88 kind:1018 poll response tags.
 */
export function buildNip88VoteTags(pollEventId: string, optionIds: readonly string[]): string[][] {
  const cleanEventId = pollEventId.trim().toLowerCase()
  if (!isValidHex64(cleanEventId)) {
    throw new Error('Invalid poll event ID')
  }
  const deduped: string[] = []
  const seen = new Set<string>()
  for (const raw of optionIds) {
    const clean = raw.trim()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    deduped.push(clean)
    if (deduped.length >= 10) break
  }
  if (deduped.length === 0) {
    throw new Error('Select at least one poll option')
  }

  return [['e', cleanEventId], ...deduped.map((id) => ['response', id])]
}

/**
 * Tallies verified NIP-88 kind:1018 vote events, keeping the latest valid vote per voter.
 */
export function tallyNip88PollVotes(
  poll: ParsedNip88Poll,
  responseEvents: readonly Event[],
  myPubkey?: string | null,
): Nip88PollTally {
  const optionSet = new Set(poll.options.map((o) => o.id))
  const seenEventIds = new Set<string>()
  const latestByVoter = new Map<string, { event: Event; optionIds: string[] }>()

  for (const ev of responseEvents) {
    if (!ev || ev.kind !== KIND_POLL_RESPONSE || !Array.isArray(ev.tags)) continue
    const evIdLower = ev.id?.toLowerCase()
    if (!evIdLower || seenEventIds.has(evIdLower)) continue
    seenEventIds.add(evIdLower)
    if (!verifyEvent(ev)) continue
    if (poll.endsAt !== null && ev.created_at > poll.endsAt) continue

    const targetsPoll = ev.tags.some(
      (t) =>
        t[0] === 'e' &&
        typeof t[1] === 'string' &&
        t[1].trim().toLowerCase() === poll.eventId,
    )
    if (!targetsPoll) continue

    const picked: string[] = []
    const seenOpt = new Set<string>()
    for (const tag of ev.tags) {
      if (tag[0] !== 'response' || typeof tag[1] !== 'string') continue
      const optId = tag[1].trim()
      if (!optionSet.has(optId) || seenOpt.has(optId)) continue
      seenOpt.add(optId)
      picked.push(optId)
      if (poll.pollType === 'singlechoice') break
    }
    if (picked.length === 0) continue

    const voter = ev.pubkey.toLowerCase()
    const prev = latestByVoter.get(voter)
    if (
      !prev ||
      ev.created_at > prev.event.created_at ||
      (ev.created_at === prev.event.created_at && ev.id.localeCompare(prev.event.id) > 0)
    ) {
      latestByVoter.set(voter, { event: ev, optionIds: picked })
    }
  }

  const counts = new Map<string, number>()
  for (const opt of poll.options) counts.set(opt.id, 0)

  for (const { optionIds } of latestByVoter.values()) {
    for (const id of optionIds) {
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
  }

  const totalVoters = latestByVoter.size
  const myClean = myPubkey?.trim().toLowerCase() || ''
  const myVotedOptions = myClean ? [...(latestByVoter.get(myClean)?.optionIds ?? [])] : []

  const options: Nip88PollOptionTally[] = poll.options.map((opt) => {
    const votes = counts.get(opt.id) ?? 0
    return {
      id: opt.id,
      label: opt.label,
      votes,
      pct: totalVoters > 0 ? Math.round((votes / totalVoters) * 100) : 0,
    }
  })

  return {
    options,
    totalVoters,
    myVotedOptions,
  }
}
