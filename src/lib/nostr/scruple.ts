import { bech32m } from '@scure/base'
import { verifyEvent, type Event, type UnsignedEvent } from 'nostr-tools/pure'
import { nostrPool } from './pool'
import type { FireWispSigner } from './signer'
import { isValidHex64, sanitizePublicRelayUrl } from '../sanitize'

export const KIND_PAYMENT_TARGETS = 10133

const SCRUPLE_BECH32_RE = /^(?:xsl|txsl|dxsl)1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{38,110}$/
const SCRUPLE_LEGACY_HEX_RE = /^(?:xsl1|xsl2):[0-9a-f]{64}$/
const SCRUPLE_IN_TEXT_RE =
  /\b((?:xsl|txsl|dxsl)1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{38,110}|(?:xsl1|xsl2):[0-9a-f]{64})\b/i

const PAYMENT_CACHE_TTL_MS = 5 * 60_000
const PAYMENT_CACHE_MAX = 200

const paymentTargetsCache = new Map<string, { event: Event | null; fetchedAt: number }>()

function setPaymentCache(pubkey: string, event: Event | null): void {
  if (paymentTargetsCache.has(pubkey)) {
    paymentTargetsCache.delete(pubkey)
  } else if (paymentTargetsCache.size >= PAYMENT_CACHE_MAX) {
    const oldestKey = paymentTargetsCache.keys().next().value
    if (oldestKey !== undefined) paymentTargetsCache.delete(oldestKey)
  }
  paymentTargetsCache.set(pubkey, { event, fetchedAt: Date.now() })
}

export function clearScruplePaymentCacheForTests(): void {
  paymentTargetsCache.clear()
}

/**
 * Validates and normalizes a Scruple Bech32m (`xsl1…`, `txsl1…`, `dxsl1…`) or legacy hex address.
 */
export function sanitizeScrupleAddress(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null
  const stripped = raw.trim().replace(/^scruple:/i, '').trim().toLowerCase()
  if (!stripped) return null
  if (SCRUPLE_LEGACY_HEX_RE.test(stripped)) {
    return stripped
  }
  if (!SCRUPLE_BECH32_RE.test(stripped)) {
    return null
  }
  try {
    const decoded = bech32m.decode(stripped as `${string}1${string}`, 120)
    if (decoded.prefix !== 'xsl' && decoded.prefix !== 'txsl' && decoded.prefix !== 'dxsl') {
      return null
    }
    if (decoded.words.length < 32) {
      return null
    }
    return stripped
  } catch {
    return null
  }
}

/**
 * Extracts the first valid Scruple address from free-form text (e.g. profile bio).
 */
export function extractScrupleAddressFromText(text?: string | null): string | null {
  if (!text || typeof text !== 'string') return null
  const match = SCRUPLE_IN_TEXT_RE.exec(text)
  if (!match?.[1]) return null
  return sanitizeScrupleAddress(match[1])
}

/**
 * Reads a validated Scruple `payto` target from a NIP-A3 (`kind: 10133`) event.
 */
export function extractScrupleFromPaymentTargetsEvent(
  event: Pick<Event, 'kind' | 'tags'> | null | undefined,
): string | null {
  if (!event || event.kind !== KIND_PAYMENT_TARGETS || !Array.isArray(event.tags)) return null
  for (const tag of event.tags) {
    if (!Array.isArray(tag) || tag[0] !== 'payto') continue
    const method = tag[1]?.trim().toLowerCase()
    if (method !== 'scruple' && method !== 'xsl') continue
    const clean = sanitizeScrupleAddress(tag[2])
    if (clean) return clean
  }
  return null
}

/**
 * Builds an updated unsigned NIP-A3 (`kind: 10133`) payment targets event while preserving all
 * unrelated `payto` tags (Bitcoin, Lightning, Monero, etc.).
 */
export function buildScruplePaymentTargetsEvent(
  existingEvent: (Pick<Event, 'tags' | 'content'> & { created_at?: number }) | null | undefined,
  nextAddressRaw: string | null | undefined,
  pubkey: string,
  createdAt?: number,
): UnsignedEvent {
  const existingTags = Array.isArray(existingEvent?.tags) ? existingEvent.tags : []
  const nextTags: string[][] = []
  for (const tag of existingTags) {
    if (!Array.isArray(tag)) continue
    if (
      tag[0] === 'payto' &&
      (tag[1]?.trim().toLowerCase() === 'scruple' || tag[1]?.trim().toLowerCase() === 'xsl')
    ) {
      continue
    }
    nextTags.push([...tag])
  }

  const trimmed = typeof nextAddressRaw === 'string' ? nextAddressRaw.trim() : ''
  if (trimmed.length > 0) {
    const clean = sanitizeScrupleAddress(trimmed)
    if (!clean) {
      throw new Error('Scruple address must be a valid xsl1… / txsl1… / dxsl1… address.')
    }
    nextTags.push(['payto', 'scruple', clean])
  }

  const baseTs = typeof existingEvent?.created_at === 'number' ? existingEvent.created_at : 0
  const nextCreatedAt =
    createdAt ?? Math.max(Math.floor(Date.now() / 1000), baseTs > 0 ? baseTs + 1 : 0)

  return {
    kind: KIND_PAYMENT_TARGETS,
    pubkey: pubkey.toLowerCase(),
    created_at: nextCreatedAt,
    tags: nextTags,
    content: typeof existingEvent?.content === 'string' ? existingEvent.content : '',
  }
}

/**
 * Fetches and verifies the latest NIP-A3 (`kind: 10133`) payment targets event for a pubkey.
 */
export async function fetchPaymentTargetsEvent(
  pubkey: string,
  relays: readonly string[],
  options?: { force?: boolean; throwOnError?: boolean },
): Promise<Event | null> {
  const cleanPk = pubkey.trim().toLowerCase()
  if (!isValidHex64(cleanPk)) return null

  if (!options?.force) {
    const cached = paymentTargetsCache.get(cleanPk)
    if (cached && Date.now() - cached.fetchedAt < PAYMENT_CACHE_TTL_MS) {
      return cached.event
    }
  }

  const cleanRelays = [
    ...new Set(
      relays.map((r) => sanitizePublicRelayUrl(r)).filter((r): r is string => Boolean(r)),
    ),
  ].slice(0, 10)
  if (cleanRelays.length === 0) return null

  try {
    const evs = await nostrPool.query(
      cleanRelays,
      { kinds: [KIND_PAYMENT_TARGETS], authors: [cleanPk], limit: 3 },
      3000,
    )
    let newest: Event | null = null
    for (const ev of evs) {
      if (!ev || ev.kind !== KIND_PAYMENT_TARGETS) continue
      if (ev.pubkey.toLowerCase() !== cleanPk) continue
      if (!verifyEvent(ev)) continue
      if (!newest || ev.created_at > newest.created_at) {
        newest = ev
      }
    }
    setPaymentCache(cleanPk, newest)
    return newest
  } catch (err) {
    if (options?.throwOnError) {
      throw err instanceof Error ? err : new Error('Failed to fetch existing NIP-A3 targets')
    }
    return null
  }
}

/**
 * Signs and publishes an updated NIP-A3 (`kind: 10133`) Scruple `payto` target without clobbering
 * other existing payment targets.
 */
export async function publishScruplePaymentTarget(params: {
  pubkey: string
  scrupleAddress: string
  signer: FireWispSigner
  readRelays: readonly string[]
  writeRelays: readonly string[]
  existingEvent?: Event | null
}): Promise<{
  event: Event
  okCount: number
  totalRelays: number
  address: string | null
}> {
  const cleanPk = params.pubkey.trim().toLowerCase()
  if (!isValidHex64(cleanPk)) {
    throw new Error('Invalid signing pubkey.')
  }
  const trimmedInput = params.scrupleAddress.trim()
  if (trimmedInput.length > 0 && !sanitizeScrupleAddress(trimmedInput)) {
    throw new Error('Scruple address must be a valid xsl1… / txsl1… / dxsl1… address.')
  }

  const cleanWriteRelays = [
    ...new Set(
      params.writeRelays
        .map((r) => sanitizePublicRelayUrl(r))
        .filter((r): r is string => Boolean(r)),
    ),
  ]
  if (cleanWriteRelays.length === 0) {
    throw new Error('No write relays configured.')
  }

  const baseEvent =
    params.existingEvent ??
    (await fetchPaymentTargetsEvent(cleanPk, params.readRelays, { force: true, throwOnError: true }))
  const unsigned = buildScruplePaymentTargetsEvent(baseEvent, trimmedInput, cleanPk)
  const signed = await params.signer.signEvent(unsigned)
  if (!verifyEvent(signed)) {
    throw new Error('Signed NIP-A3 payment targets event failed verification.')
  }

  const results = await nostrPool.publish(cleanWriteRelays, signed)
  const okCount = results.filter((r) => r.ok).length
  if (okCount === 0) {
    throw new Error('Relays did not accept the NIP-A3 payment targets update.')
  }

  setPaymentCache(cleanPk, signed)
  return {
    event: signed,
    okCount,
    totalRelays: cleanWriteRelays.length,
    address: extractScrupleFromPaymentTargetsEvent(signed),
  }
}
