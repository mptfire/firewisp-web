import * as nip19 from 'nostr-tools/nip19'
import { verifyEvent, type Event } from 'nostr-tools/pure'
import { isValidHex64 } from '../sanitize'
import { normalizeMuteValue } from './lists'
import { nostrPool, type FireWispPool } from './pool'

export const HIDDEN_WORDS_LIST_KINDS = new Set([10000, 30000, 30001, 30003, 30078])
export const MAX_SUBSCRIBED_WORD_LISTS = 20
export const MAX_WORDS_PER_SUBSCRIBED_LIST = 500

export interface SubscribedWordList {
  coordinate: string
  kind: number
  pubkey: string
  dTag: string
  title: string
  words: string[]
  updatedAt: number
}

export interface ParsedWordListRef {
  kind: number
  pubkey: string
  dTag: string
  coordinate: string
}

export function parseHiddenWordsListRef(raw: string): ParsedWordListRef | null {
  const clean = raw.trim()
  if (!clean) return null

  if (/^naddr1[0-9a-z]+$/i.test(clean)) {
    try {
      const dec = nip19.decode(clean)
      if (dec.type !== 'naddr') return null
      const { kind, pubkey, identifier } = dec.data
      const pk = pubkey.toLowerCase()
      if (!HIDDEN_WORDS_LIST_KINDS.has(kind) || !isValidHex64(pk)) return null
      const dTag = identifier ?? ''
      return { kind, pubkey: pk, dTag, coordinate: `${kind}:${pk}:${dTag}` }
    } catch {
      return null
    }
  }

  const parts = clean.split(':')
  if (parts.length >= 3) {
    const kind = Number.parseInt(parts[0], 10)
    const pk = parts[1].trim().toLowerCase()
    const dTag = parts.slice(2).join(':')
    if (!HIDDEN_WORDS_LIST_KINDS.has(kind) || !isValidHex64(pk)) return null
    return { kind, pubkey: pk, dTag, coordinate: `${kind}:${pk}:${dTag}` }
  }

  return null
}

function normalizeDomainOrWord(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) return null
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const host = new URL(trimmed).hostname.toLowerCase()
      return host.length >= 3 ? host : null
    } catch {
      return null
    }
  }
  return trimmed.length >= 3 ? trimmed : null
}

export function extractHiddenWordsFromEvent(ev: Pick<Event, 'tags'>): {
  title: string
  words: string[]
} {
  let title = ''
  const words = new Set<string>()
  let dTag = ''

  for (const tag of ev.tags) {
    if (!Array.isArray(tag) || typeof tag[0] !== 'string' || typeof tag[1] !== 'string') continue
    const key = tag[0]
    const val = tag[1]
    if ((key === 'title' || key === 'name') && val.trim() && !title) {
      title = val.trim().slice(0, 80)
    } else if (key === 'd' && val.trim() && !dTag) {
      dTag = val.trim()
    } else if (key === 'word') {
      const clean = normalizeMuteValue('word', val)
      if (clean && words.size < MAX_WORDS_PER_SUBSCRIBED_LIST) words.add(clean)
    } else if (key === 't') {
      const clean = normalizeMuteValue('t', val)
      if (clean && clean.length >= 2 && words.size < MAX_WORDS_PER_SUBSCRIBED_LIST) {
        words.add(clean)
      }
    } else if (key === 'r') {
      const clean = normalizeDomainOrWord(val)
      if (clean && words.size < MAX_WORDS_PER_SUBSCRIBED_LIST) words.add(clean)
    }
  }

  return {
    title: title || dTag || 'Hidden words list',
    words: [...words],
  }
}

export async function fetchHiddenWordsList(
  ref: ParsedWordListRef,
  relays: readonly string[],
  pool: FireWispPool = nostrPool,
): Promise<SubscribedWordList | null> {
  if (relays.length === 0) return null
  const filter = ref.dTag
    ? { kinds: [ref.kind], authors: [ref.pubkey], '#d': [ref.dTag], limit: 3 }
    : { kinds: [ref.kind], authors: [ref.pubkey], limit: 3 }
  const events = await pool.query(relays.slice(0, 10), filter, 4000)
  const valid = events
    .filter((ev) => ev.pubkey.toLowerCase() === ref.pubkey && verifyEvent(ev))
    .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))
  const newest = valid[0]
  if (!newest) return null
  const extracted = extractHiddenWordsFromEvent(newest)
  return {
    coordinate: ref.coordinate,
    kind: ref.kind,
    pubkey: ref.pubkey,
    dTag: ref.dTag,
    title: extracted.title,
    words: extracted.words,
    updatedAt: newest.created_at,
  }
}
