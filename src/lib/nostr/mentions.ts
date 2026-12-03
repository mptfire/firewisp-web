import * as nip19 from 'nostr-tools/nip19'
import { isValidHex64, sanitizePublicRelayUrl } from '../sanitize'
import type { ProfileSearchHit } from './profileSearch'

export interface MentionTrigger {
  startIndex: number
  endIndex: number
  query: string
}

export interface MentionCandidate {
  pubkey: string
  displayName: string
  name?: string
  nip05?: string
  picture?: string
  badge?: 'Host' | 'Chatter' | 'Following'
}

const MENTION_QUERY_RE = /^[a-zA-Z0-9._-]{0,40}$/
const MENTION_URI_RE = /nostr:(npub1[0-9a-z]+|nprofile1[0-9a-z]+)/gi

function isBoundaryChar(ch: string): boolean {
  return /\s/.test(ch) || ch === '(' || ch === '[' || ch === '{' || ch === '"' || ch === "'" || ch === ','
}

/**
 * Detects an active `@query` mention token immediately before `cursorPos`.
 * Rejects email-like mid-word `@` tokens such as `alice@example.com`.
 */
export function detectMentionTrigger(text: string, cursorPos: number): MentionTrigger | null {
  if (!text || cursorPos <= 0 || cursorPos > text.length) return null
  const before = text.slice(0, cursorPos)
  const atIndex = before.lastIndexOf('@')
  if (atIndex === -1) return null
  if (atIndex > 0 && !isBoundaryChar(before[atIndex - 1])) return null

  const query = before.slice(atIndex + 1)
  if (!MENTION_QUERY_RE.test(query)) return null

  return {
    startIndex: atIndex,
    endIndex: cursorPos,
    query,
  }
}

function buildDisplayName(
  pubkey: string,
  profile?: { name?: string; display_name?: string },
): string {
  const dn = profile?.display_name?.trim()
  if (dn) return dn
  const n = profile?.name?.trim()
  if (n) return n
  try {
    return `${nip19.npubEncode(pubkey).slice(0, 14)}…`
  } catch {
    return `${pubkey.slice(0, 10)}…`
  }
}

function matchesMentionQuery(
  cleanQuery: string,
  pubkey: string,
  profile?: { name?: string; display_name?: string; nip05?: string },
): { matched: boolean; scoreBoost: number } {
  if (!cleanQuery) return { matched: true, scoreBoost: 0 }
  const dn = (profile?.display_name || '').toLowerCase()
  const n = (profile?.name || '').toLowerCase()
  const nip05 = (profile?.nip05 || '').toLowerCase()
  if (n.startsWith(cleanQuery) || dn.startsWith(cleanQuery)) {
    return { matched: true, scoreBoost: 2 }
  }
  if (dn.includes(cleanQuery) || n.includes(cleanQuery) || nip05.includes(cleanQuery)) {
    return { matched: true, scoreBoost: 1 }
  }
  try {
    if (nip19.npubEncode(pubkey).toLowerCase().includes(cleanQuery)) {
      return { matched: true, scoreBoost: 0 }
    }
  } catch {
    // ignore invalid hex
  }
  return { matched: false, scoreBoost: 0 }
}

/**
 * Ranks mention autocomplete candidates:
 * Tier 0: Host -> Tier 1: Active stream chatters -> Tier 2: Follows -> Tier 3: Cached / NIP-50 hits.
 */
export function rankMentionCandidates(params: {
  query: string
  profiles: Record<string, { name?: string; display_name?: string; nip05?: string; picture?: string }>
  hostPubkey?: string
  chatterPubkeys?: readonly string[]
  followPubkeys?: readonly string[]
  excludePubkey?: string | null
  extraHits?: readonly ProfileSearchHit[]
  limit?: number
}): MentionCandidate[] {
  const {
    query,
    profiles,
    hostPubkey,
    chatterPubkeys = [],
    followPubkeys = [],
    excludePubkey,
    extraHits = [],
    limit = 8,
  } = params

  const cleanQuery = query.trim().toLowerCase()
  const cleanHost = hostPubkey && isValidHex64(hostPubkey) ? hostPubkey.toLowerCase() : null
  const cleanExclude = excludePubkey && isValidHex64(excludePubkey) ? excludePubkey.toLowerCase() : null

  const chatterSet = new Set<string>()
  const orderedChatters: string[] = []
  for (const pk of chatterPubkeys) {
    const clean = pk.toLowerCase()
    if (isValidHex64(clean) && !chatterSet.has(clean)) {
      chatterSet.add(clean)
      orderedChatters.push(clean)
    }
  }

  const followSet = new Set<string>()
  const orderedFollows: string[] = []
  for (const pk of followPubkeys) {
    const clean = pk.toLowerCase()
    if (isValidHex64(clean) && !followSet.has(clean)) {
      followSet.add(clean)
      orderedFollows.push(clean)
    }
  }

  const extraByPk = new Map<string, ProfileSearchHit>()
  for (const h of extraHits) {
    const clean = h.pubkey.toLowerCase()
    if (isValidHex64(clean) && !extraByPk.has(clean)) {
      extraByPk.set(clean, h)
    }
  }

  const candidateOrder: string[] = []
  const seenCandidates = new Set<string>()
  const pushCandidate = (pk: string | null) => {
    if (!pk || !isValidHex64(pk) || pk === cleanExclude || seenCandidates.has(pk)) return
    seenCandidates.add(pk)
    candidateOrder.push(pk)
  }

  pushCandidate(cleanHost)
  for (const pk of orderedChatters) pushCandidate(pk)
  for (const pk of orderedFollows) pushCandidate(pk)
  for (const pk of extraByPk.keys()) pushCandidate(pk)
  for (const rawPk of Object.keys(profiles)) pushCandidate(rawPk.toLowerCase())

  const scored: Array<{ candidate: MentionCandidate; tier: number; boost: number; seq: number }> = []
  candidateOrder.forEach((pk, seq) => {
    const storeProf = profiles[pk]
    const extra = extraByPk.get(pk)
    const prof = storeProf || (extra
      ? {
          display_name: extra.display_name,
          name: extra.name,
          nip05: extra.nip05,
          picture: extra.picture,
        }
      : undefined)

    const { matched, scoreBoost } = matchesMentionQuery(cleanQuery, pk, prof)
    if (!matched) return

    const tier =
      pk === cleanHost
        ? 0
        : chatterSet.has(pk)
          ? 1
          : followSet.has(pk)
            ? 2
            : 3

    // For blank `@` with only local cache and no follows/host/chatters, require a known name
    if (!cleanQuery && tier === 3 && !prof?.display_name && !prof?.name) return

    const badge: MentionCandidate['badge'] =
      pk === cleanHost
        ? 'Host'
        : chatterSet.has(pk)
          ? 'Chatter'
          : followSet.has(pk)
            ? 'Following'
            : undefined

    scored.push({
      tier,
      boost: scoreBoost,
      seq,
      candidate: {
        pubkey: pk,
        displayName: buildDisplayName(pk, prof),
        name: prof?.name?.trim() || undefined,
        nip05: prof?.nip05?.trim() || undefined,
        picture: prof?.picture?.trim() || undefined,
        badge,
      },
    })
  })

  scored.sort((a, b) => a.tier - b.tier || b.boost - a.boost || a.seq - b.seq)
  return scored.slice(0, limit).map((item) => item.candidate)
}

/**
 * Replaces the `@query` token with `nostr:nprofile1... ` and returns the updated text & cursor position.
 */
export function applyMentionInsertion(
  text: string,
  startIndex: number,
  endIndex: number,
  pubkey: string,
  relayHints: readonly string[] = [],
): { text: string; cursorPos: number; bech32: string } {
  const cleanPk = pubkey.trim().toLowerCase()
  const cleanRelays = relayHints
    .map((r) => sanitizePublicRelayUrl(r))
    .filter((r): r is string => Boolean(r))
    .slice(0, 2)
  const bech32 = nip19.nprofileEncode({ pubkey: cleanPk, relays: cleanRelays })
  const token = `nostr:${bech32} `
  const nextText = text.slice(0, startIndex) + token + text.slice(endIndex)
  return {
    text: nextText,
    cursorPos: startIndex + token.length,
    bech32,
  }
}

/**
 * Extracts unique mentioned hex pubkeys from `nostr:npub1...` and `nostr:nprofile1...` tokens.
 */
export function extractMentionPubkeysFromContent(content: string, maxMentions = 25): string[] {
  if (!content) return []
  const out: string[] = []
  const seen = new Set<string>()
  MENTION_URI_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = MENTION_URI_RE.exec(content)) !== null) {
    try {
      const dec = nip19.decode(match[1])
      const pk =
        dec.type === 'npub'
          ? dec.data.toLowerCase()
          : dec.type === 'nprofile'
            ? dec.data.pubkey.toLowerCase()
            : null
      if (pk && isValidHex64(pk) && !seen.has(pk)) {
        seen.add(pk)
        out.push(pk)
        if (out.length >= maxMentions) break
      }
    } catch {
      // ignore invalid nip19
    }
  }
  return out
}
