import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import { FIREWISP_RELAY } from '../constants'
import { isValidHex64, sanitizeRelayUrl } from '../sanitize'

const QUOTE_URI_RE =
  /https?:\/\/[^\s]+|(?:nostr:|(?<![a-zA-Z0-9_/:@]))(nevent1[0-9a-z]{30,}|note1[0-9a-z]{30,})/gi
const STANDALONE_QUOTE_URI_RE = /(^|\s)nostr:(?:nevent1|note1)[0-9a-z]+(?=$|\s)/gi

export interface ExtractedQuoteRef {
  eventId: string
  qTag: string[]
  authorPubkey?: string
}

/**
 * Builds the `content` and NIP-18 `tags` (`q` + `p`) for quoting a Nostr note via `nostr:nevent1...`.
 */
export function buildQuoteNotePayload(params: {
  comment: string
  target: Pick<Event, 'id' | 'pubkey'>
  relayHint?: string
  placement?: 'below' | 'above'
}): {
  content: string
  extraTags: string[][]
  nevent: string
  nostrUri: string
} {
  const cleanId = params.target.id.toLowerCase()
  const cleanPubkey = params.target.pubkey.toLowerCase()
  const safeRelay = sanitizeRelayUrl(params.relayHint) || FIREWISP_RELAY

  const nevent = nip19.neventEncode({
    id: cleanId,
    author: cleanPubkey,
    relays: [safeRelay],
  })
  const nostrUri = `nostr:${nevent}`
  const trimmed = params.comment.trim()
  const content = !trimmed
    ? nostrUri
    : params.placement === 'above'
      ? `${nostrUri}\n\n${trimmed}`
      : `${trimmed}\n\n${nostrUri}`

  const extraTags: string[][] = [
    ['q', cleanId, safeRelay, cleanPubkey],
    ['p', cleanPubkey],
  ]

  return { content, extraTags, nevent, nostrUri }
}

/**
 * Extracts deduplicated NIP-18 `q` tag descriptors from inline `nostr:nevent1...` / `nostr:note1...` URIs.
 */
export function extractQuoteTagsFromContent(
  content: string,
  knownEvents?: Record<string, Event>,
  defaultRelay = FIREWISP_RELAY,
): ExtractedQuoteRef[] {
  if (!content || !/(?:note1|nevent1)/i.test(content)) return []

  const seen = new Set<string>()
  const out: ExtractedQuoteRef[] = []
  const fallbackRelay = defaultRelay ? sanitizeRelayUrl(defaultRelay) || '' : ''

  QUOTE_URI_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = QUOTE_URI_RE.exec(content)) !== null) {
    const bech32 = match[1]
    if (!bech32) continue
    try {
      const decoded = nip19.decode(bech32)
      let eventId = ''
      let authorRaw: string | undefined
      let relay = fallbackRelay

      if (decoded.type === 'note') {
        eventId = decoded.data.toLowerCase()
        authorRaw = knownEvents?.[eventId]?.pubkey
      } else if (decoded.type === 'nevent') {
        eventId = decoded.data.id.toLowerCase()
        authorRaw = decoded.data.author || knownEvents?.[eventId]?.pubkey
        const hintRelay = decoded.data.relays
          ?.map((r) => sanitizeRelayUrl(r))
          .find((r): r is string => Boolean(r))
        if (hintRelay) relay = hintRelay
      } else {
        continue
      }

      if (!isValidHex64(eventId) || seen.has(eventId)) continue
      seen.add(eventId)

      const cleanAuthor =
        authorRaw && isValidHex64(authorRaw) ? authorRaw.toLowerCase() : undefined
      const qTag = cleanAuthor
        ? ['q', eventId, relay, cleanAuthor]
        : relay
          ? ['q', eventId, relay]
          : ['q', eventId]

      out.push({
        eventId,
        qTag,
        authorPubkey: cleanAuthor,
      })
    } catch {
      // Ignore malformed bech32 tokens
    }
  }

  return out
}

function hasReplyOrRootETag(tags: string[][]): boolean {
  return tags.some(
    (et) => et[0] === 'e' && et[3] !== 'mention' && et[3] !== 'quote',
  )
}

/**
 * Classifies whether an incoming event is a NIP-18 quote of one of `myPubkey`'s notes.
 */
export function isQuoteNotification(
  ev: Pick<Event, 'kind' | 'pubkey' | 'tags' | 'content'>,
  myPubkey: string,
  knownEvents?: Record<string, Event>,
): { isQuote: boolean; quotedEventId?: string } {
  if (ev.kind !== 1 && ev.kind !== 1111) return { isQuote: false }

  const cleanMe = (myPubkey || '').toLowerCase()
  if (!isValidHex64(cleanMe) || ev.pubkey.toLowerCase() === cleanMe) {
    return { isQuote: false }
  }

  const tags = Array.isArray(ev.tags) ? ev.tags : []
  const hasPTagForMe = tags.some(
    (pt) => pt[0] === 'p' && pt[1]?.toLowerCase() === cleanMe,
  )
  const isReply = hasReplyOrRootETag(tags)

  for (const t of tags) {
    if (t[0] !== 'q' || !t[1]) continue

    if (isValidHex64(t[1])) {
      const qId = t[1].toLowerCase()
      const qAuthor =
        t[3] && isValidHex64(t[3])
          ? t[3].toLowerCase()
          : knownEvents?.[qId]?.pubkey?.toLowerCase()

      if (qAuthor === cleanMe) {
        return { isQuote: true, quotedEventId: qId }
      }
      if (!qAuthor && hasPTagForMe && !isReply) {
        return { isQuote: true, quotedEventId: qId }
      }
    } else if (t[1].includes(':')) {
      const parts = t[1].split(':')
      if (parts[1]?.toLowerCase() === cleanMe) {
        return { isQuote: true }
      }
    }
  }

  // Fallback for legacy clients that embed `nostr:nevent1...` / `nostr:note1...` without a `q` tag
  if (!isReply) {
    const refs = extractQuoteTagsFromContent(ev.content || '', knownEvents, '')
    for (const ref of refs) {
      if (ref.authorPubkey === cleanMe) {
        return { isQuote: true, quotedEventId: ref.eventId }
      }
    }
  }

  return { isQuote: false }
}

/**
 * Strips standalone `nostr:nevent1...` / `nostr:note1...` URIs so quote notifications preview clean commentary.
 */
export function stripTrailingQuoteUris(content: string): string {
  const trimmed = (content || '').trim()
  if (!trimmed) return ''
  const stripped = trimmed
    .replace(STANDALONE_QUOTE_URI_RE, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return stripped || trimmed
}
