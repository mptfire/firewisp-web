import { verifyEvent, type EventTemplate, type VerifiedEvent } from 'nostr-tools/pure'
import { sanitizeRelayUrl } from '../sanitize'
import type { FireWispSigner } from './signer'

export const KIND_RELAY_AUTH = 22242

const NIP11_CACHE_TTL_MS = 6 * 60 * 60_000
const NIP11_ERROR_TTL_MS = 10 * 60_000
const NIP11_CACHE_MAX = 200
const NIP11_FETCH_TIMEOUT_MS = 2500
const AUTH_REQUIRED_RE = /auth-required/i

export type RelayAuthSignFn = (evt: EventTemplate) => Promise<VerifiedEvent>
export type RelayAuthResolver = (relayUrl: string) => RelayAuthSignFn | undefined

export interface ScopedRelayAuthParams {
  allowedRelays: Iterable<string>
  signer: Pick<FireWispSigner, 'canSign' | 'pubkey' | 'signEvent'>
  getActivePubkey: () => string | null
  /** Explicit opt-in for user-selected admission-gated forum relays (e.g. talk.firewisp.de). Default false. */
  allowPaidRelays?: boolean
  isRelayPaymentRequiredImpl?: (relayUrl: string) => Promise<boolean>
}

interface Nip11CacheEntry {
  paymentRequired: boolean
  expiresAt: number
}

const nip11Cache = new Map<string, Nip11CacheEntry>()

export function clearRelayNip11Cache(): void {
  nip11Cache.clear()
}

export function isAuthRequiredReason(reasons: readonly string[] | string | undefined): boolean {
  if (!reasons) return false
  if (typeof reasons === 'string') return AUTH_REQUIRED_RE.test(reasons)
  return reasons.some((r) => typeof r === 'string' && AUTH_REQUIRED_RE.test(r))
}

function setNip11CacheEntry(url: string, paymentRequired: boolean, ttlMs: number): void {
  if (nip11Cache.has(url)) {
    nip11Cache.delete(url)
  } else if (nip11Cache.size >= NIP11_CACHE_MAX) {
    const oldest = nip11Cache.keys().next().value
    if (oldest !== undefined) nip11Cache.delete(oldest)
  }
  nip11Cache.set(url, { paymentRequired, expiresAt: Date.now() + ttlMs })
}

function relayToNip11HttpUrl(cleanRelayUrl: string): string | null {
  try {
    const u = new URL(cleanRelayUrl)
    if (u.protocol === 'wss:') {
      u.protocol = 'https:'
    } else if (u.protocol === 'ws:') {
      u.protocol = 'http:'
    } else {
      return null
    }
    return u.toString()
  } catch {
    return null
  }
}

export async function isRelayPaymentRequired(
  relayUrl: string,
  fetchImpl: typeof fetch | undefined = typeof fetch === 'function' ? fetch : undefined,
): Promise<boolean> {
  const cleanUrl = sanitizeRelayUrl(relayUrl)
  if (!cleanUrl) return false

  const now = Date.now()
  const cached = nip11Cache.get(cleanUrl)
  if (cached && now < cached.expiresAt) {
    return cached.paymentRequired
  }

  const httpUrl = relayToNip11HttpUrl(cleanUrl)
  if (!httpUrl || !fetchImpl) {
    return false
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), NIP11_FETCH_TIMEOUT_MS)
  try {
    const res = await fetchImpl(httpUrl, {
      headers: { Accept: 'application/nostr+json' },
      signal: controller.signal,
    })
    if (!res.ok) {
      setNip11CacheEntry(cleanUrl, false, NIP11_ERROR_TTL_MS)
      return false
    }
    const json = (await res.json()) as unknown
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      setNip11CacheEntry(cleanUrl, false, NIP11_ERROR_TTL_MS)
      return false
    }
    const limitation = (json as Record<string, unknown>).limitation
    const paymentRequired = Boolean(
      limitation &&
        typeof limitation === 'object' &&
        !Array.isArray(limitation) &&
        (limitation as Record<string, unknown>).payment_required === true,
    )
    setNip11CacheEntry(cleanUrl, paymentRequired, NIP11_CACHE_TTL_MS)
    return paymentRequired
  } catch {
    // Fail open on network/CORS errors: legitimate relays often omit CORS headers on NIP-11
    setNip11CacheEntry(cleanUrl, false, NIP11_ERROR_TTL_MS)
    return false
  } finally {
    clearTimeout(timer)
  }
}

export function createScopedRelayAuthHandler(params: ScopedRelayAuthParams): RelayAuthResolver {
  const allowedSet = new Set<string>()
  for (const raw of params.allowedRelays) {
    const clean = sanitizeRelayUrl(raw)
    if (clean) allowedSet.add(clean)
  }

  const expectedPubkey = params.signer.pubkey.toLowerCase()
  const paymentCheck = params.isRelayPaymentRequiredImpl ?? isRelayPaymentRequired

  return (relayUrl: string): RelayAuthSignFn | undefined => {
    const cleanTarget = sanitizeRelayUrl(relayUrl)
    if (!cleanTarget || !allowedSet.has(cleanTarget)) {
      return undefined
    }

    return async (evt: EventTemplate): Promise<VerifiedEvent> => {
      if (!params.signer.canSign || params.getActivePubkey()?.toLowerCase() !== expectedPubkey) {
        throw new Error('NIP-42 auth aborted: active signer changed')
      }

      if (evt.kind !== KIND_RELAY_AUTH) {
        throw new Error('NIP-42 auth rejected: invalid event kind')
      }

      const tags = Array.isArray(evt.tags) ? evt.tags : []
      const challengeTag = tags.find(
        (t) => Array.isArray(t) && t[0] === 'challenge' && typeof t[1] === 'string' && t[1].trim().length > 0,
      )
      if (!challengeTag) {
        throw new Error('NIP-42 auth rejected: missing challenge tag')
      }

      const relayTag = tags.find(
        (t) => Array.isArray(t) && t[0] === 'relay' && typeof t[1] === 'string',
      )
      const cleanTagRelay = relayTag ? sanitizeRelayUrl(relayTag[1]) : null
      if (!cleanTagRelay || cleanTagRelay !== cleanTarget) {
        throw new Error('NIP-42 auth rejected: relay tag mismatch')
      }

      if (!params.allowPaidRelays) {
        const paywalled = await paymentCheck(cleanTarget)
        if (paywalled) {
          throw new Error('NIP-42 auth skipped: relay requires payment')
        }
      }

      if (!params.signer.canSign || params.getActivePubkey()?.toLowerCase() !== expectedPubkey) {
        throw new Error('NIP-42 auth aborted: active signer changed')
      }

      const signed = await params.signer.signEvent(evt)
      if (
        !signed ||
        signed.kind !== KIND_RELAY_AUTH ||
        signed.pubkey.toLowerCase() !== expectedPubkey ||
        !verifyEvent(signed)
      ) {
        throw new Error('NIP-42 auth rejected: invalid signed event')
      }

      return signed as VerifiedEvent
    }
  }
}
