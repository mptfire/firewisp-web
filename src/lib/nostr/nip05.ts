import { isPublicHostname, isValidHex64, sanitizePublicHttpsUrl } from '../sanitize'

export type Nip05Status = 'verified' | 'invalid' | 'error'

export interface Nip05CheckResult {
  status: Nip05Status
  handle: string
  displayHandle: string
  checkedAt: number
}

export interface ParsedNip05Handle {
  localPart: string
  domain: string
  handle: string
  displayHandle: string
  url: string
}

const LOCAL_PART_RE = /^[a-z0-9._-]+$/
const MAX_NIP05_CACHE = 500
const MAX_NIP05_BODY_BYTES = 512 * 1024
const VERIFIED_TTL_MS = 6 * 60 * 60 * 1000
const NEGATIVE_TTL_MS = 15 * 60 * 1000
const FETCH_TIMEOUT_MS = 5_000

const cache = new Map<string, Nip05CheckResult>()
const inFlight = new Map<string, Promise<Nip05CheckResult>>()

export function parseNip05Handle(raw: string | undefined | null): ParsedNip05Handle | null {
  if (!raw) return null
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed || trimmed.length > 320) return null
  const parts = trimmed.split('@')
  if (parts.length !== 2) return null

  const [localPart, rawDomain] = parts
  const domain = rawDomain.replace(/\.+$/, '')
  if (!localPart || !LOCAL_PART_RE.test(localPart)) return null
  if (!domain || !isPublicHostname(domain)) return null

  const url = sanitizePublicHttpsUrl(
    `https://${domain}/.well-known/nostr.json?name=${encodeURIComponent(localPart)}`,
  )
  if (!url) return null

  return {
    localPart,
    domain,
    handle: `${localPart}@${domain}`,
    displayHandle: localPart === '_' ? domain : `${localPart}@${domain}`,
    url,
  }
}

function cacheKey(cleanPubkey: string, handle: string): string {
  return `${cleanPubkey}:${handle}`
}

function isEntryFresh(entry: Nip05CheckResult, now = Date.now()): boolean {
  const ttl = entry.status === 'verified' ? VERIFIED_TTL_MS : NEGATIVE_TTL_MS
  return now - entry.checkedAt < ttl
}

function setCachedResult(key: string, result: Nip05CheckResult): void {
  if (cache.has(key)) cache.delete(key)
  cache.set(key, result)
  if (cache.size > MAX_NIP05_CACHE) {
    const oldestKey = cache.keys().next().value
    if (oldestKey !== undefined) cache.delete(oldestKey)
  }
}

export function getCachedNip05Result(
  nip05: string | undefined | null,
  pubkey: string,
): Nip05CheckResult | null {
  if (!isValidHex64(pubkey)) return null
  const parsed = parseNip05Handle(nip05)
  if (!parsed) return null

  const key = cacheKey(pubkey.trim().toLowerCase(), parsed.handle)
  const existing = cache.get(key)
  if (!existing) return null
  if (!isEntryFresh(existing)) {
    cache.delete(key)
    return null
  }
  return existing
}

export function clearNip05Cache(): void {
  cache.clear()
  inFlight.clear()
}

export function clearNip05CacheForTests(): void {
  clearNip05Cache()
}

export async function verifyNip05(
  nip05: string | undefined | null,
  pubkey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Nip05CheckResult> {
  const cleanPubkey = pubkey.trim().toLowerCase()
  const parsed = parseNip05Handle(nip05)

  if (!parsed || !isValidHex64(cleanPubkey)) {
    return {
      status: 'invalid',
      handle: (nip05 || '').trim().toLowerCase(),
      displayHandle: (nip05 || '').trim().replace(/^_@/i, ''),
      checkedAt: Date.now(),
    }
  }

  const cached = getCachedNip05Result(parsed.handle, cleanPubkey)
  if (cached) return cached

  const key = cacheKey(cleanPubkey, parsed.handle)
  const pending = inFlight.get(key)
  if (pending) return pending

  const task = (async (): Promise<Nip05CheckResult> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timer = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null

    try {
      const resp = await fetchImpl(parsed.url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        signal: controller?.signal,
      })

      if (!resp.ok) {
        const res: Nip05CheckResult = {
          status: 'error',
          handle: parsed.handle,
          displayHandle: parsed.displayHandle,
          checkedAt: Date.now(),
        }
        setCachedResult(key, res)
        return res
      }

      const contentLen = resp.headers?.get?.('content-length')
      if (contentLen !== null && contentLen !== undefined) {
        const numericLen = Number(contentLen)
        if (Number.isFinite(numericLen) && numericLen > MAX_NIP05_BODY_BYTES) {
          const res: Nip05CheckResult = {
            status: 'error',
            handle: parsed.handle,
            displayHandle: parsed.displayHandle,
            checkedAt: Date.now(),
          }
          setCachedResult(key, res)
          return res
        }
      }

      const rawText = await resp.text()
      if (new TextEncoder().encode(rawText).byteLength > MAX_NIP05_BODY_BYTES) {
        const res: Nip05CheckResult = {
          status: 'error',
          handle: parsed.handle,
          displayHandle: parsed.displayHandle,
          checkedAt: Date.now(),
        }
        setCachedResult(key, res)
        return res
      }

      const data = JSON.parse(rawText) as { names?: Record<string, unknown> } | null
      const names = data && typeof data === 'object' ? data.names : undefined
      let matchedHex: string | null = null

      if (names && typeof names === 'object' && !Array.isArray(names)) {
        const direct = names[parsed.localPart]
        if (typeof direct === 'string') {
          matchedHex = direct
        } else {
          for (const [k, v] of Object.entries(names)) {
            if (k.toLowerCase() === parsed.localPart && typeof v === 'string') {
              matchedHex = v
              break
            }
          }
        }
      }

      const status: Nip05Status =
        matchedHex && isValidHex64(matchedHex) && matchedHex.trim().toLowerCase() === cleanPubkey
          ? 'verified'
          : 'invalid'

      const res: Nip05CheckResult = {
        status,
        handle: parsed.handle,
        displayHandle: parsed.displayHandle,
        checkedAt: Date.now(),
      }
      setCachedResult(key, res)
      return res
    } catch {
      const res: Nip05CheckResult = {
        status: 'error',
        handle: parsed.handle,
        displayHandle: parsed.displayHandle,
        checkedAt: Date.now(),
      }
      setCachedResult(key, res)
      return res
    } finally {
      if (timer !== null) clearTimeout(timer)
      inFlight.delete(key)
    }
  })()

  inFlight.set(key, task)
  return task
}
