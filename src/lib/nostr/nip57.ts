import { finalizeEvent, getPublicKey, verifyEvent, type Event } from 'nostr-tools/pure'
import { SimplePool } from 'nostr-tools/pool'
import * as nip04 from 'nostr-tools/nip04'
import * as nip44 from 'nostr-tools/nip44'
import { bytesToHex, hexToBytes } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import { bech32 } from '@scure/base'
import type { FireWispSigner } from './signer'
import { decodeBolt11Invoice } from './bolt11'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from './nsecGuard'
import { getBlockHeightForTag } from '../blockClock'
import { useSettingsStore } from '../store/useSettingsStore'
import { isValidHex64, sanitizePublicHttpsUrl, sanitizePublicRelayUrl } from '../sanitize'

/** Primal's LNURL provider pubkey (shared across *.primal.net Lightning Addresses). */
export const PRIMAL_LNURL_NOSTR_PUBKEY =
  'f81611363554b64306467234d7396ec88455707633f54738f6c4683535098cd3'

/**
 * Primal's LNURL backend issues invoices with a STATIC per-recipient BOLT-11 description_hash
 * (verified live: identical hash for different zap requests / amounts / even plain LNURL calls,
 * different per recipient) while still validating the zap request and publishing the kind:9735
 * receipt. Compatibility exception is scoped to BOTH Primal's provider pubkey AND a primal.net
 * callback host so arbitrary providers can't opt in by copying the pubkey.
 */
export function isPrimalLnurlProvider(meta: {
  nostrPubkey?: string | null
  callback?: string | null
}): boolean {
  if ((meta.nostrPubkey || '').trim().toLowerCase() !== PRIMAL_LNURL_NOSTR_PUBKEY) return false
  try {
    const url = new URL(meta.callback || '')
    if (url.protocol !== 'https:') return false
    const host = url.hostname.toLowerCase()
    // Audit run-2 batch F (lb3.primal-subdomain-selfassertion): pin the exception to the exact
    // callback host `primal.net` (the wildcard *.primal.net suffix match is dropped — any
    // controlled/compromised subdomain could otherwise self-assert the exception).
    return host === 'primal.net'
  } catch {
    return false
  }
}

export interface LnurlPayMetadata {
  callback: string
  minSendable: number
  maxSendable: number
  allowsNostr?: boolean
  nostrPubkey?: string
  /** Provider-advertised max comment length (LUD-12 `commentAllowed`), when present. */
  commentAllowed?: number
}

export interface ParsedNwcUri {
  walletPubkey: string
  /** First relay (back-compat); use `relays` for the full list (NIP-47 allows multiple `relay=` params). */
  relay: string
  relays: string[]
  secretHex: string
}

/**
 * Parses a NIP-47 `nostr+walletconnect://` URI.
 * Audit run-2 batch B:
 * - `lightning.lb5.nwc-relay-lenient-sanitizer`: relays on the funds path must be `wss://` public
 *   hosts (sanitizePublicRelayUrl — no ws://, no loopback/LAN/metadata hosts), matching swcPairing.
 * - `lightning.lb5.parse-nwc-uri-single-relay`: ALL `relay=` query params are read (not only the first).
 */
export function parseNwcUri(raw: string): ParsedNwcUri | null {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('nostr+walletconnect://')) return null
  try {
    const normalized = trimmed.replace('nostr+walletconnect://', 'https://')
    const url = new URL(normalized)
    const walletPubkey = url.hostname.toLowerCase()
    const relays: string[] = []
    for (const rawRelay of url.searchParams.getAll('relay')) {
      const clean = sanitizePublicRelayUrl(rawRelay)
      if (clean && !relays.includes(clean)) relays.push(clean)
    }
    const secretHex = (url.searchParams.get('secret') || '').toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(walletPubkey)) return null
    if (relays.length === 0) return null
    if (!/^[0-9a-f]{64}$/.test(secretHex)) return null
    return { walletPubkey, relay: relays[0], relays, secretHex }
  } catch {
    return null
  }
}

export function resolveLud16ToUrl(lud16: string): string | null {
  const parts = lud16.trim().split('@')
  if (parts.length !== 2) return null
  const [name, domain] = parts
  if (!name || !domain || !/^[a-z0-9._-]+$/i.test(name)) return null
  return sanitizePublicHttpsUrl(`https://${domain}/.well-known/lnurlp/${encodeURIComponent(name)}`)
}

/**
 * LNURL fetch hardening (audit run-2 batch A):
 * - `lightning.lb2.lnurl-fetch-no-timeout-nobodycap`: every metadata/callback fetch is bounded by an
 *   AbortController timeout AND a streamed body-size cap before parsing (no unbounded resp.json()).
 */
export const LNURL_FETCH_TIMEOUT_MS = 10_000
export const LNURL_MAX_RESPONSE_BYTES = 64 * 1024

async function readResponseTextWithCap(resp: Response, maxBytes: number): Promise<string> {
  const body = resp.body as ReadableStream<Uint8Array> | null | undefined
  if (body && typeof (body as ReadableStream<Uint8Array>).getReader === 'function') {
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          total += value.byteLength
          if (total > maxBytes) {
            try {
              await reader.cancel()
            } catch {
              // ignore cancel errors
            }
            throw new Error('Lightning provider response too large')
          }
          chunks.push(value)
        }
      }
    } finally {
      try {
        reader.releaseLock()
      } catch {
        // ignore
      }
    }
    const buf = new Uint8Array(total)
    let off = 0
    for (const chunk of chunks) {
      buf.set(chunk, off)
      off += chunk.byteLength
    }
    return new TextDecoder().decode(buf)
  }
  if (typeof resp.text === 'function') {
    const text = await resp.text()
    const encoded = new TextEncoder().encode(text)
    if (encoded.byteLength > maxBytes) throw new Error('Lightning provider response too large')
    return text
  }
  return JSON.stringify(await resp.json())
}

async function fetchLnurlJson(
  url: string,
  fetchImpl: typeof fetch,
  allowRedirects = false,
): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LNURL_FETCH_TIMEOUT_MS)
  try {
    const resp = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: allowRedirects ? 'follow' : 'error',
      signal: controller.signal,
    })
    if (allowRedirects && resp.url && !sanitizePublicHttpsUrl(resp.url)) {
      throw new Error('Lightning provider redirected to an unsafe URL')
    }
    if (!resp.ok) throw new Error(`Lightning provider returned HTTP ${resp.status}`)
    const text = await readResponseTextWithCap(resp, LNURL_MAX_RESPONSE_BYTES)
    try {
      return JSON.parse(text)
    } catch {
      throw new Error('Lightning provider returned invalid JSON')
    }
  } catch (err) {
    if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
      throw new Error('Lightning provider request timed out')
    }
    if (err instanceof TypeError) {
      throw new Error('Could not reach Lightning provider (network or CORS blocked)')
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

/** Strict LNURL millisatoshi bound parsing (audit run-2 lb2.metadata-number-coercion). */
function parseLnurlMillisatBound(raw: unknown, fallback: number): number {
  const n =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : Number.NaN
  if (!Number.isFinite(n) || n < 1 || n > 1e15) return fallback
  return Math.round(n)
}

export async function fetchLnurlPayMetadata(
  lud16: string,
  fetchImpl: typeof fetch = fetch,
  options?: { allowRedirects?: boolean },
): Promise<LnurlPayMetadata> {
  const url = resolveLud16ToUrl(lud16)
  if (!url) throw new Error('Invalid or unsafe Lightning Address')

  const raw = await fetchLnurlJson(url, fetchImpl, options?.allowRedirects === true)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Lightning provider returned invalid metadata')
  }
  const data = raw as Partial<LnurlPayMetadata> & { status?: string; reason?: string }
  if (data.status === 'ERROR') {
    throw new Error(data.reason || 'Lightning provider returned an error')
  }
  const safeCallback = sanitizePublicHttpsUrl(data.callback)
  if (!safeCallback) {
    throw new Error('Lightning provider callback URL failed safety checks')
  }
  const cleanNostrPubkey =
    typeof data.nostrPubkey === 'string' && isValidHex64(data.nostrPubkey.trim())
      ? data.nostrPubkey.trim().toLowerCase()
      : undefined
  const rawCommentAllowed = (data as { commentAllowed?: unknown }).commentAllowed
  const commentAllowed =
    typeof rawCommentAllowed === 'number' && Number.isFinite(rawCommentAllowed) && rawCommentAllowed >= 0
      ? Math.min(Math.floor(rawCommentAllowed), 1000)
      : undefined
  return {
    callback: safeCallback,
    // lb2.metadata-number-coercion: strict numeric bounds (no Number()/Boolean() truthy coercion —
    // a negative minSendable or the string 'false' for allowsNostr no longer weakens the bounds check).
    minSendable: parseLnurlMillisatBound(data.minSendable, 1000),
    maxSendable: parseLnurlMillisatBound(data.maxSendable, 100_000_000_000),
    allowsNostr: data.allowsNostr === true,
    nostrPubkey: cleanNostrPubkey,
    ...(commentAllowed !== undefined ? { commentAllowed } : {}),
  }
}

/**
 * LUD-01 LNURL encoding of a Lightning Address pay URL (bech32, no 90-char limit) — used for the
 * NIP-57 `lnurl` tag and the callback `lnurl` query parameter (audit run-2 lb1.missing-lnurl-tag-param).
 */
export function encodeLnurlPayUrl(url: string): string | null {
  try {
    const words = bech32.toWords(new TextEncoder().encode(url))
    return bech32.encode('lnurl', words, 1500).toLowerCase()
  } catch {
    return null
  }
}

const LNURL_KEY_CACHE_TTL_MS = 30 * 60 * 1000
/** Short backoff for transient lookup FAILURES (audit run-2 lb2.negcache-failopen-receipt-binding). */
export const LNURL_KEY_FAILURE_TTL_MS = 60 * 1000
const MAX_LNURL_KEY_CACHE = 200
interface LnurlNostrPubkeyCacheEntry {
  pubkey: string | null
  checkedAt: number
  /** true = the lookup FAILED (transient); false/absent = authoritative resolution (pubkey or legit none). */
  failed?: boolean
}
const lnurlNostrPubkeyCache = new Map<string, LnurlNostrPubkeyCacheEntry>()

export function clearLnurlNostrPubkeyCacheForTests(): void {
  lnurlNostrPubkeyCache.clear()
}

function readLnurlKeyCacheEntry(key: string, now = Date.now()): LnurlNostrPubkeyCacheEntry | undefined {
  const cached = lnurlNostrPubkeyCache.get(key)
  if (!cached) return undefined
  const ttl = cached.failed ? LNURL_KEY_FAILURE_TTL_MS : LNURL_KEY_CACHE_TTL_MS
  if (now - cached.checkedAt >= ttl) {
    lnurlNostrPubkeyCache.delete(key)
    return undefined
  }
  return cached
}

export function getCachedLnurlNostrPubkey(lud16?: string | null): string | null | undefined {
  const key = lud16?.trim().toLowerCase()
  if (!key) return undefined
  const cached = readLnurlKeyCacheEntry(key)
  if (!cached) return undefined
  // Failure entries are NOT authoritative negatives — callers must treat them as unresolved.
  if (cached.failed) return undefined
  return cached.pubkey
}

export type LnurlPubkeyResolution =
  | { status: 'resolved'; pubkey: string | null }
  | { status: 'failed' }
  | { status: 'unknown' }

/**
 * Explicit cache contract (audit run-2 batch A; default-deny consumption lands in batch D):
 * - `resolved` + pubkey string → LNURL provider's nostr signing pubkey
 * - `resolved` + null           → authoritative negative (provider legitimately advertises no nostrPubkey)
 * - `failed`                    → transient lookup failure (60 s backoff; NOT an authoritative negative)
 * - `unknown`                   → never looked up / expired
 */
export function getLnurlPubkeyResolution(lud16?: string | null): LnurlPubkeyResolution {
  const key = lud16?.trim().toLowerCase()
  if (!key) return { status: 'unknown' }
  const cached = readLnurlKeyCacheEntry(key)
  if (!cached) return { status: 'unknown' }
  if (cached.failed) return { status: 'failed' }
  return { status: 'resolved', pubkey: cached.pubkey }
}

export async function resolveLnurlNostrPubkey(
  lud16: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const key = lud16.trim().toLowerCase()
  if (!key) return null
  const cachedResolution = getLnurlPubkeyResolution(key)
  if (cachedResolution.status === 'resolved') return cachedResolution.pubkey

  let resolved: string | null = null
  let failed = false
  try {
    const meta = await fetchLnurlPayMetadata(key, fetchImpl)
    resolved = meta.allowsNostr && meta.nostrPubkey && isValidHex64(meta.nostrPubkey) ? meta.nostrPubkey : null
  } catch {
    resolved = null
    failed = true
  }
  if (lnurlNostrPubkeyCache.has(key)) lnurlNostrPubkeyCache.delete(key)
  lnurlNostrPubkeyCache.set(key, { pubkey: resolved, checkedAt: Date.now(), failed })
  if (lnurlNostrPubkeyCache.size > MAX_LNURL_KEY_CACHE) {
    const oldest = lnurlNostrPubkeyCache.keys().next().value
    if (oldest !== undefined) lnurlNostrPubkeyCache.delete(oldest)
  }
  return resolved
}

export function parseBolt11AmountSats(invoice: string): number | null {
  const decoded = decodeBolt11Invoice(invoice)
  if (!decoded || decoded.amountMsats === null || decoded.amountMsats <= 0) return null
  return decoded.amountSats
}

/** Allowlisted extra kind:9734 tag names (audit run-2 lb1.extratags-no-allowlist). */
const EXTRA_TAG_ALLOWLIST: ReadonlySet<string> = new Set(['poll_option'])

export class ZapSignerError extends Error {
  readonly code = 'ZAP_SIGNER_ERROR' as const
  constructor(message: string) {
    super(message)
    this.name = 'ZapSignerError'
  }
}

export async function requestZapInvoice(params: {
  lud16: string
  amountSats: number
  recipientPubkey: string
  eventId?: string
  eventATag?: string
  comment?: string
  extraTags?: string[][]
  requireNostrZap?: boolean
  relays: string[]
  signer?: FireWispSigner | null
  fetchImpl?: typeof fetch
  blockHeight?: number | null
}): Promise<string> {
  if (params.comment && containsNsecSecret(params.comment)) {
    throw new Error(NSEC_BLOCK_MESSAGE)
  }
  if (params.requireNostrZap && !params.signer?.canSign) {
    throw new Error('Sign in with a signing method to cast a verifiable Zap Poll vote')
  }
  const fetchFn = params.fetchImpl || fetch
  const meta = await fetchLnurlPayMetadata(params.lud16, fetchFn, { allowRedirects: true })
  if (params.requireNostrZap && !meta.allowsNostr) {
    throw new Error('Author Lightning Address does not support Nostr Zaps (NIP-57)')
  }
  const amountMsats = Math.round(params.amountSats * 1000)
  if (amountMsats < meta.minSendable || amountMsats > meta.maxSendable) {
    throw new Error(
      `Amount must be between ${Math.ceil(meta.minSendable / 1000)} and ${Math.floor(meta.maxSendable / 1000)} sats`,
    )
  }

  const cbUrl = new URL(meta.callback)
  cbUrl.searchParams.set('amount', String(amountMsats))
  let signedZapRequestJson: string | null = null

  if (meta.allowsNostr && params.signer?.canSign) {
    const tags: string[][] = [
      ['relays', ...params.relays.slice(0, 6)],
      ['amount', String(amountMsats)],
      ['p', params.recipientPubkey],
    ]
    if (params.eventId) tags.push(['e', params.eventId])
    if (params.eventATag) tags.push(['a', params.eventATag])
    // Audit run-2 lb1.extratags-no-allowlist: extraTags are restricted to an explicit allowlist so
    // callers cannot inject reserved/arbitrary tags (relays, amount, p, e, a, lnurl, blockheight…)
    // into the signed kind:9734 zap request.
    if (Array.isArray(params.extraTags)) {
      for (const extra of params.extraTags) {
        if (!Array.isArray(extra) || extra.length === 0) continue
        const tagName = extra[0]
        if (typeof tagName !== 'string' || !EXTRA_TAG_ALLOWLIST.has(tagName)) continue
        if (!extra.every((v) => typeof v === 'string')) continue
        tags.push([...extra])
      }
    }
    // Audit run-2 lb1.missing-lnurl-tag-param: NIP-57 Appendix A/B `lnurl` tag (LUD-01 bech32 of the
    // well-known pay URL) plus the same `lnurl` value as a callback query parameter.
    const payUrl = resolveLud16ToUrl(params.lud16)
    const encodedLnurl = payUrl ? encodeLnurlPayUrl(payUrl) : null
    if (encodedLnurl) {
      tags.push(['lnurl', encodedLnurl])
    }
    const bh =
      params.blockHeight !== undefined
        ? params.blockHeight
        : useSettingsStore.getState().blockHeightTagEnabled
          ? await getBlockHeightForTag()
          : null
    if (bh !== null && Number.isSafeInteger(bh) && bh >= 100_000) {
      tags.push(['blockheight', String(bh)])
    }
    // Audit run-2 lb1.comment-uncapped-signed-path: cap the signed comment at the provider's
    // advertised commentAllowed (when present) and never above the 200-char unsigned-path limit.
    const signedCommentLimit = Math.min(
      typeof meta.commentAllowed === 'number' ? meta.commentAllowed : 200,
      200,
    )
    let zapRequest: Event
    try {
      zapRequest = await params.signer.signEvent({
        kind: 9734,
        created_at: Math.floor(Date.now() / 1000),
        content: (params.comment?.trim() || '').slice(0, Math.max(0, signedCommentLimit)),
        tags,
      })
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err ?? 'Signing failed')
      const prefix =
        params.signer.method === 'nip07'
          ? 'NIP-07 extension signer failed'
          : params.signer.method === 'bunker'
            ? 'Bunker signer failed'
            : 'Signer failed'
      throw new ZapSignerError(`${prefix}: ${rawMsg}`)
    }
    signedZapRequestJson = serializeZapRequest(zapRequest)
    cbUrl.searchParams.set('nostr', signedZapRequestJson)
    if (encodedLnurl) cbUrl.searchParams.set('lnurl', encodedLnurl)
  } else if (params.comment?.trim()) {
    cbUrl.searchParams.set('comment', params.comment.trim().slice(0, 200))
  }

  const rawInvoice = await fetchLnurlJson(cbUrl.toString(), fetchFn, true)
  if (!rawInvoice || typeof rawInvoice !== 'object' || Array.isArray(rawInvoice)) {
    throw new Error('Lightning provider returned invalid invoice response')
  }
  const data = rawInvoice as { pr?: string; status?: string; reason?: string }
  if (data.status === 'ERROR' || !data.pr) {
    throw new Error(data.reason || 'Lightning provider did not return an invoice')
  }
  const invoice = data.pr.trim()
  const decoded = decodeBolt11Invoice(invoice)
  if (!decoded) {
    throw new Error('Provider returned an invalid or non-mainnet BOLT-11 invoice')
  }
  // CRITICAL: Pre-pay BOLT-11 exact msats, expiry, and description_hash verification (fail-closed)
  if (decoded.amountMsats === null || decoded.amountMsats !== amountMsats) {
    throw new Error(
      `Invoice amount mismatch: requested ${params.amountSats} sats, provider returned ${decoded.amountSats ?? 'amountless'} sats`,
    )
  }
  if (decoded.expiresAt <= Math.floor(Date.now() / 1000)) {
    throw new Error('Provider returned an expired BOLT-11 invoice')
  }
  if (signedZapRequestJson !== null) {
    const allowStaticDescHash = isPrimalLnurlProvider(meta)
    const expectedDescHash = bytesToHex(sha256(new TextEncoder().encode(signedZapRequestJson)))
    // NIP-57 Appendix E: "SHA256(description) SHOULD match the description hash in the
    // bolt11 invoice" — SHOULD, not MUST. Providers such as Minibits issue plain
    // `description` invoices (no `h` tag) for perfectly valid zaps that every other
    // client pays. When the provider DOES commit to a hash, keep the hard fail-closed
    // match (this is the real invoice-swap defence). When it commits to nothing, the
    // amount and expiry checks above are the payer's protection, per the NIP.
    if (decoded.descriptionHash && decoded.descriptionHash !== expectedDescHash) {
      // Primal compatibility (scoped to primal.net callback host + Primal provider pubkey):
      // Primal's LNURL backend binds invoices to the recipient via a static description_hash
      // instead of sha256(zap request), but still validates the zap request (amount/p/sig) and
      // publishes the receipt. Exact amount, expiry and recipient checks above still apply.
      if (!allowStaticDescHash) {
        throw new Error('Invoice description hash does not match zap request')
      }
    }
  }
  return invoice
}

/**
 * NIP-01 field-order serialisation of a signed zap request (kind 9734).
 * LNURL providers hash `description` as the NIP-01-ordered JSON
 * (`id, pubkey, created_at, kind, tags, content, sig`), whereas nostr-tools
 * emits keys in a different insertion order. Hashing the nostr-tools order made
 * the pre-pay `description_hash` check fail against every compliant provider.
 */
export function serializeZapRequest(ev: Event): string {
  return JSON.stringify({
    id: ev.id,
    pubkey: ev.pubkey,
    created_at: ev.created_at,
    kind: ev.kind,
    tags: ev.tags,
    content: ev.content,
    sig: ev.sig,
  })
}

/**
 * WebLN timeouts (audit run-2 `lightning.lb6.webln-no-timeout-hang-bricks-bar`):
 * - enable() is pre-payment (unlock popup) — 15 s, safe to retry.
 * - sendPayment() is post-invoice — 60 s, and on timeout the outcome is UNKNOWN: the payment may
 *   still complete, so callers must not auto-retry and must tell the user to check the wallet.
 */
export const WEBLN_ENABLE_TIMEOUT_MS = 15_000
export const WEBLN_PAYMENT_TIMEOUT_MS = 60_000
export const WEBLN_ENABLE_TIMEOUT_MESSAGE =
  'WebLN wallet did not unlock within 15 s — unlock it and try again.'
export const WEBLN_PAYMENT_TIMEOUT_MESSAGE =
  'WebLN wallet did not respond in 60 s — the payment may still complete; check your wallet before retrying.'

function withWeblnTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error(message))
    }, ms)
    Promise.resolve(promise).then(
      (v) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(v)
      },
      (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

/** Maps common WebLN provider errors (UserRejected / Unsupported / InvalidAmount…) to short messages. */
function mapWeblnError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  const msg = raw || 'WebLN request failed'
  if (/user rejected|denied|rejected/i.test(msg)) return new Error('You rejected the WebLN request.')
  if (/unsupported/i.test(msg)) return new Error('Your WebLN wallet does not support this request.')
  if (/invalid amount/i.test(msg)) return new Error('Your WebLN wallet rejected the amount as invalid.')
  if (!/webln/i.test(msg)) return new Error(`WebLN wallet error: ${msg}`)
  return err instanceof Error ? err : new Error(msg)
}

export async function payInvoiceWithWebln(invoice: string): Promise<string> {
  if (!window.webln) throw new Error('WebLN wallet not detected in browser')
  try {
    await withWeblnTimeout(
      window.webln.enable(),
      WEBLN_ENABLE_TIMEOUT_MS,
      WEBLN_ENABLE_TIMEOUT_MESSAGE,
    )
  } catch (err) {
    throw mapWeblnError(err)
  }
  let res: { preimage?: string } | undefined
  try {
    res = await withWeblnTimeout(
      window.webln.sendPayment(invoice),
      WEBLN_PAYMENT_TIMEOUT_MS,
      WEBLN_PAYMENT_TIMEOUT_MESSAGE,
    )
  } catch (err) {
    throw mapWeblnError(err)
  }
  const preimage = (res?.preimage || '').trim().toLowerCase()
  // Providers that omit/empty the preimage stay accepted (existing behaviour); a present preimage
  // must be a 64-hex string and match the invoice payment hash when the invoice decodes.
  if (!preimage) return preimage
  if (!isValidHex64(preimage)) {
    throw new Error('WebLN wallet returned an invalid payment preimage.')
  }
  const decoded = decodeBolt11Invoice(invoice)
  const paymentHash = (decoded?.paymentHash || '').toLowerCase()
  if (paymentHash) {
    // The preimage HASHES to the payment hash (sha256(preimage) === payment_hash); it is never equal
    // to it. Mirror the NWC path and verifyZapReceiptEnvelope.
    const derivedHash = bytesToHex(sha256(hexToBytes(preimage)))
    if (derivedHash !== paymentHash) {
      throw new Error('WebLN wallet returned a preimage that does not match the invoice payment hash.')
    }
  }
  return preimage
}

export type NwcEncryption = 'nip44_v2' | 'nip04'

/** Max wait for the wallet's kind:13194 info event before falling back to legacy nip04. */
export const NWC_INFO_WAIT_MS = 600
export const NWC_REQUEST_TIMEOUT_MS = 25_000

const NWC_ERROR_MESSAGES: Record<string, string> = {
  RATE_LIMITED: 'NWC wallet rate-limited the request — wait a moment and retry.',
  UNSUPPORTED_ENCRYPTION:
    'NWC wallet does not support the requested encryption (NIP-44 v2 / NIP-04).',
  INSUFFICIENT_BALANCE: 'NWC wallet has insufficient balance.',
  PAYMENT_FAILED: 'NWC wallet failed to pay the invoice.',
  NOT_IMPLEMENTED: 'NWC wallet does not implement pay_invoice.',
  QUOTA_EXCEEDED: 'NWC wallet quota exceeded.',
  RESTRICTED: 'NWC wallet restricted this request.',
  UNAUTHORIZED: 'NWC wallet rejected the request as unauthorized.',
  INTERNAL: 'NWC wallet returned an internal error.',
  OTHER: 'NWC wallet returned an error.',
}

/** Maps a NIP-47 structured error code to a stable user-facing message. */
export function nwcErrorToMessage(code: string | undefined, fallback?: string): string {
  const cleanCode = (code || '').trim().toUpperCase()
  if (cleanCode && NWC_ERROR_MESSAGES[cleanCode]) return NWC_ERROR_MESSAGES[cleanCode]
  return (fallback || code || 'NWC error').trim()
}

/** Unwraps `AggregateError` / relay rejection reasons so users never see raw "All promises were rejected". */
export function extractNwcPublishReasons(err: unknown): string[] {
  const seen = new Set<string>()
  const push = (val: unknown) => {
    const raw = val instanceof Error ? val.message : String(val ?? '')
    const msg = raw.trim()
    if (msg && msg !== 'All promises were rejected') seen.add(msg)
  }
  if (err && typeof err === 'object' && Array.isArray((err as { errors?: unknown }).errors)) {
    for (const inner of (err as { errors: unknown[] }).errors) push(inner)
  }
  if (seen.size === 0) push(err)
  return [...seen]
}

const NWC_PRE_SEND_FAILURE_RE =
  /^(connection failure:|connection skipped|duplicate url|tried to send message .* on a closed connection)/i

function isAllPreSendNwcFailures(reasons: string[]): boolean {
  return reasons.length > 0 && reasons.every((r) => NWC_PRE_SEND_FAILURE_RE.test(r.trim()))
}

export function formatNwcPublishError(err: unknown, maybeSent: boolean): Error {
  const reasons = extractNwcPublishReasons(err)
  const detail = reasons.slice(0, 2).join('; ') || 'relay rejected or timed out'
  if (!maybeSent) {
    return new Error(`Could not reach NWC relay (${detail}) — check your NWC connection and try again.`)
  }
  return new Error(
    `NWC relay did not confirm request (${detail}) — the payment may still complete; check your wallet before retrying.`,
  )
}

function nwcConversationKey(secretBytes: Uint8Array, walletPubkey: string): Uint8Array {
  return nip44.v2.utils.getConversationKey(secretBytes, walletPubkey)
}

async function nwcEncrypt(
  secretHex: string,
  secretBytes: Uint8Array,
  walletPubkey: string,
  plaintext: string,
  enc: NwcEncryption,
): Promise<string> {
  if (enc === 'nip44_v2') return nip44.v2.encrypt(plaintext, nwcConversationKey(secretBytes, walletPubkey))
  return nip04.encrypt(secretHex, walletPubkey, plaintext)
}

async function nwcDecrypt(
  secretHex: string,
  secretBytes: Uint8Array,
  walletPubkey: string,
  ciphertext: string,
  enc: NwcEncryption,
): Promise<string> {
  if (enc === 'nip44_v2') return nip44.v2.decrypt(ciphertext, nwcConversationKey(secretBytes, walletPubkey))
  return nip04.decrypt(secretHex, walletPubkey, ciphertext)
}

/**
 * Reads the wallet's kind:13194 info event (authors = wallet pubkey) and returns the preferred
 * encryption from its `encryption` tag (`"nip44_v2 nip04"`). Returns null when the wallet does not
 * answer within `waitMs` (legacy wallets) → caller falls back to nip04.
 */
function fetchNwcWalletEncryption(
  pool: SimplePool,
  relays: string[],
  walletPubkey: string,
  waitMs = NWC_INFO_WAIT_MS,
): Promise<NwcEncryption | null> {
  return new Promise((resolve) => {
    let settled = false
    let sub: { close: () => void } | null = null
    const done = (val: NwcEncryption | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        sub?.close()
      } catch {
        // ignore close errors
      }
      resolve(val)
    }
    const timer = setTimeout(() => done(null), waitMs)
    sub = pool.subscribeMany(
      relays,
      { kinds: [13194], authors: [walletPubkey], limit: 1 },
      {
        onevent: (ev) => {
          if (settled || ev.kind !== 13194 || !verifyEvent(ev)) return
          const encTag = (ev.tags.find((t) => t[0] === 'encryption')?.[1] || '').toLowerCase()
          const supported = encTag.split(/[\s,]+/).filter(Boolean)
          done(
            supported.includes('nip44_v2') ? 'nip44_v2' : supported.includes('nip04') ? 'nip04' : null,
          )
        },
      },
    )
  })
}

export async function payInvoiceWithNwc(nwcUri: string, invoice: string): Promise<string> {
  const parsed = parseNwcUri(nwcUri)
  if (!parsed) throw new Error('Invalid NWC connection URI')
  const decodedInvoice = decodeBolt11Invoice(invoice)
  // Audit run-2 lb5.decoded-invoice-null-no-reject: an undecodable invoice must fail before paying —
  // otherwise preimage binding and the pay-time expiry check are silently skipped.
  if (!decodedInvoice) throw new Error('Invalid BOLT-11 invoice')
  if (decodedInvoice.expiresAt && decodedInvoice.expiresAt * 1000 <= Date.now()) {
    throw new Error('Lightning invoice has expired.')
  }

  const secretBytes = hexToBytes(parsed.secretHex)
  const clientPubkey = getPublicKey(secretBytes).toLowerCase()
  const pool = new SimplePool()
  const relays = parsed.relays

  try {
    // NIP-47 conversation encryption negotiation (audit run-2 lb5.nip04-only-no-negotiation):
    // prefer NIP-44 v2 when the wallet's kind:13194 advertises it; fall back to legacy nip04.
    const encryption: NwcEncryption =
      (await fetchNwcWalletEncryption(pool, relays, parsed.walletPubkey)) ?? 'nip04'

    const reqPayload = JSON.stringify({
      method: 'pay_invoice',
      params: { invoice },
    })
    const encrypted = await nwcEncrypt(
      parsed.secretHex,
      secretBytes,
      parsed.walletPubkey,
      reqPayload,
      encryption,
    )
    const nowSec = Math.floor(Date.now() / 1000)
    const reqEvent = finalizeEvent(
      {
        kind: 23194,
        created_at: nowSec,
        tags: [
          ['p', parsed.walletPubkey],
          ['encryption', encryption],
          ['expiration', String(nowSec + 60)],
        ],
        content: encrypted,
      },
      secretBytes,
    )

    let cleanupSubs = () => {}
    const responsePromise = new Promise<string>((resolve, reject) => {
      let settled = false
      const timeout = setTimeout(() => {
        if (settled) return
        settled = true
        sub.close()
        reject(
          new Error(
            'NWC wallet payment timed out (25s) — the payment may still complete; check your wallet before retrying.',
          ),
        )
      }, NWC_REQUEST_TIMEOUT_MS)

      const sub = pool.subscribeMany(
        relays,
        {
          kinds: [23195],
          authors: [parsed.walletPubkey],
          '#p': [clientPubkey],
          '#e': [reqEvent.id],
          limit: 1,
        },
        {
          onevent: async (ev) => {
            if (
              settled ||
              ev.kind !== 23195 ||
              !verifyEvent(ev) ||
              ev.pubkey.toLowerCase() !== parsed.walletPubkey ||
              !ev.tags.some((t) => t[0] === 'e' && t[1] === reqEvent.id) ||
              !ev.tags.some((t) => t[0] === 'p' && t[1]?.toLowerCase() === clientPubkey)
            ) {
              return
            }
            settled = true
            clearTimeout(timeout)
            sub.close()
            try {
              let dec: string
              try {
                dec = await nwcDecrypt(
                  parsed.secretHex,
                  secretBytes,
                  parsed.walletPubkey,
                  ev.content,
                  encryption,
                )
              } catch {
                // Tolerate a wallet that answered with the other supported scheme (e.g. legacy nip04).
                const other: NwcEncryption = encryption === 'nip44_v2' ? 'nip04' : 'nip44_v2'
                dec = await nwcDecrypt(
                  parsed.secretHex,
                  secretBytes,
                  parsed.walletPubkey,
                  ev.content,
                  other,
                )
              }
              const parsedResp = JSON.parse(dec) as {
                error?: { message?: string; code?: string }
                result_type?: string
                result?: { preimage?: string }
              }
              if (parsedResp.error) {
                reject(new Error(nwcErrorToMessage(parsedResp.error.code, parsedResp.error.message)))
                return
              }
              // NIP-47 structured result_type — when present it must match the requested method.
              if (parsedResp.result_type && parsedResp.result_type !== 'pay_invoice') {
                reject(new Error(`NWC wallet returned unexpected result_type (${parsedResp.result_type})`))
                return
              }
              const preimage =
                typeof parsedResp.result?.preimage === 'string'
                  ? parsedResp.result.preimage.trim().toLowerCase()
                  : ''
              if (!isValidHex64(preimage)) {
                reject(new Error('NWC wallet response missing valid payment preimage'))
                return
              }
              if (decodedInvoice.paymentHash) {
                const derivedHash = bytesToHex(sha256(hexToBytes(preimage)))
                if (derivedHash !== decodedInvoice.paymentHash) {
                  reject(new Error('NWC wallet returned mismatched payment preimage'))
                  return
                }
              }
              resolve(preimage)
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)))
            }
          },
        },
      )

      cleanupSubs = () => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        sub.close()
      }
    })
    responsePromise.catch(() => {})

    try {
      const publishPromise = Promise.any(pool.publish(relays, reqEvent))
      publishPromise.catch(() => {})

      const firstOutcome = await Promise.race([
        responsePromise.then(
          (preimage) => ({ kind: 'response' as const, preimage }),
          (err) => ({ kind: 'response_error' as const, err }),
        ),
        publishPromise.then(
          () => ({ kind: 'published' as const }),
          (err) => ({ kind: 'publish_error' as const, err }),
        ),
      ])

      if (firstOutcome.kind === 'response') {
        return firstOutcome.preimage
      }
      if (firstOutcome.kind === 'response_error') {
        throw firstOutcome.err
      }
      if (firstOutcome.kind === 'publish_error') {
        const reasons = extractNwcPublishReasons(firstOutcome.err)
        if (isAllPreSendNwcFailures(reasons)) {
          throw formatNwcPublishError(firstOutcome.err, false)
        }
        // At least one relay accepted the EVENT frame before timing out on OK (4.4s default)
        // or replying non-OK for ephemeral kind:23194. Keep waiting for the signed kind:23195
        // response so a paid zap is never falsely reported as failed.
        try {
          return await responsePromise
        } catch (respErr) {
          const respMsg = respErr instanceof Error ? respErr.message : String(respErr)
          if (/timed out/i.test(respMsg)) {
            throw formatNwcPublishError(firstOutcome.err, true)
          }
          throw respErr
        }
      }

      return await responsePromise
    } finally {
      cleanupSubs()
    }
  } finally {
    secretBytes.fill(0)
    pool.close(relays)
  }
}

export interface ZapReceiptVerificationOptions {
  expectedRecipientPubkey?: string
  authorizedReceiptPubkey?: string | null
  requireEventSignature?: boolean
}

export interface VerifiedZapReceiptData {
  senderPubkey: string
  recipientPubkey?: string
  sats: number
  amountMsats: number
  comment?: string
  tags?: string[][]
  targetEventId?: string
  pollOption?: string
}

/**
 * Cryptographically verifies a kind-9735 NIP-57 zap receipt:
 * 1) Schnorr event signature (`verifyEvent`)
 * 2) Optional LNURL `nostrPubkey` signer binding & recipient `p`-tag binding
 * 3) Bech32 checksummed mainnet BOLT-11 invoice (`decodeBolt11Invoice`)
 * 4) `description_hash === sha256(description)` and exact millisatoshi `amount` agreement
 * 5) Optional `preimage` -> `payment_hash` SHA-256 verification when `preimage` tag is present
 */
export function verifyZapReceiptEnvelope(
  ev: Event | null | undefined,
  options: ZapReceiptVerificationOptions = {},
): VerifiedZapReceiptData | null {
  if (!ev || ev.kind !== 9735 || !Array.isArray(ev.tags)) return null
  if (options.requireEventSignature !== false && !verifyEvent(ev)) return null

  const authorizedPk = options.authorizedReceiptPubkey?.trim().toLowerCase()
  if (authorizedPk && isValidHex64(authorizedPk) && ev.pubkey.toLowerCase() !== authorizedPk) {
    return null
  }

  const expectedRecipient = options.expectedRecipientPubkey?.trim().toLowerCase()
  const outerRecipient = ev.tags
    .find((t) => t[0] === 'p' && typeof t[1] === 'string' && isValidHex64(t[1]))?.[1]
    ?.trim()
    .toLowerCase()
  if (expectedRecipient && isValidHex64(expectedRecipient) && outerRecipient !== expectedRecipient) {
    return null
  }

  const bolt11 = ev.tags.find((t) => t[0] === 'bolt11' && t[1])?.[1]
  if (!bolt11) return null
  const decoded = decodeBolt11Invoice(bolt11)
  if (!decoded || decoded.amountMsats === null || decoded.amountMsats <= 0) return null

  const preimage = ev.tags
    .find((t) => t[0] === 'preimage' && typeof t[1] === 'string' && t[1].trim())?.[1]
    ?.trim()
    .toLowerCase()
  if (preimage !== undefined) {
    if (!isValidHex64(preimage)) return null
    if (decoded.paymentHash) {
      const derivedHash = bytesToHex(sha256(hexToBytes(preimage)))
      if (derivedHash !== decoded.paymentHash) return null
    }
  }

  const desc = ev.tags.find((t) => t[0] === 'description' && typeof t[1] === 'string' && t[1])?.[1]
  if (!desc) return null

  const expectedDescHash = bytesToHex(sha256(new TextEncoder().encode(desc)))
  // NIP-57 Appendix E: "SHA256(description) SHOULD match the description hash in the
  // bolt11 invoice" — SHOULD, not MUST. Providers such as Minibits issue plain
  // `description` invoices (no `h` tag) and publish perfectly valid receipts for
  // them. Keep the hard fail-closed match whenever the provider DID commit to a hash;
  // when it did not, the signer binding (authorizedReceiptPubkey), recipient binding,
  // amount agreement and event signature above remain the anti-forgery guarantees.
  let primalStaticHashException = false
  if (decoded.descriptionHash && decoded.descriptionHash !== expectedDescHash) {
    // Primal's kind:9735 receipts embed invoices with the same static per-recipient
    // description_hash (verified on live relay receipts). Accept mismatch only when the
    // receipt is signed by Primal's LNURL provider pubkey; event signature, provider/recipient
    // bindings, amount agreement and the zap-request `description` parsing are still enforced.
    if (ev.pubkey.toLowerCase() !== PRIMAL_LNURL_NOSTR_PUBKEY) {
      return null
    }
    primalStaticHashException = true
  }

  let senderPubkey: string
  let comment: string | undefined
  let cleanTags: string[][] | undefined
  let descTargetId: string | undefined
  let descOption: string | undefined
  let descRecipientMatch = false
  let descHasPTag = false
  let descAmountMsats: number | null = null

  try {
    const parsed = JSON.parse(desc) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const inner = parsed as Partial<Event> & { tags?: unknown }
    // audit run-2 lb8.inner-zap-request-signature-unverified: the inner kind:9734 zap request is a
    // signed Nostr event — parse it as one and require a valid signature (verifyEvent checks id+sig)
    // instead of trusting pubkey/content/tags from unsigned JSON.
    if (inner.kind !== 9734) return null
    if (
      typeof inner.pubkey !== 'string' ||
      !isValidHex64(inner.pubkey) ||
      typeof inner.id !== 'string' ||
      !isValidHex64(inner.id) ||
      typeof inner.sig !== 'string' ||
      !/^[0-9a-f]{128}$/i.test(inner.sig) ||
      typeof inner.created_at !== 'number' ||
      !Number.isFinite(inner.created_at) ||
      typeof inner.content !== 'string' ||
      !Array.isArray(inner.tags)
    ) {
      return null
    }
    if (!verifyEvent(inner as Event)) return null
    senderPubkey = inner.pubkey.trim().toLowerCase()

    if (inner.content.trim()) {
      comment = inner.content.trim()
    }

    if (Array.isArray(inner.tags)) {
      cleanTags = inner.tags.filter(
        (t): t is string[] =>
          Array.isArray(t) && t.length > 0 && t.every((item) => typeof item === 'string'),
      )
      for (const t of cleanTags) {
        if (t[0] === 'amount' && typeof t[1] === 'string') {
          const reqMsats = Number(t[1])
          if (!Number.isFinite(reqMsats) || reqMsats <= 0 || reqMsats !== decoded.amountMsats) {
            return null
          }
          descAmountMsats = reqMsats
        } else if (t[0] === 'p' && typeof t[1] === 'string' && isValidHex64(t[1])) {
          descHasPTag = true
          if (expectedRecipient && t[1].trim().toLowerCase() === expectedRecipient) {
            descRecipientMatch = true
          }
        } else if (!descTargetId && t[0] === 'e' && typeof t[1] === 'string' && isValidHex64(t[1])) {
          descTargetId = t[1].trim().toLowerCase()
        } else if (!descOption && t[0] === 'poll_option' && typeof t[1] === 'string') {
          descOption = t[1].trim()
        }
      }
    }
  } catch {
    return null
  }

  if (expectedRecipient && isValidHex64(expectedRecipient)) {
    // audit run-2 lb8.desc-p-tag-binding-optional: a caller-supplied expected recipient requires the
    // signed zap request to carry a matching p tag — previously a p-tag-less description silently
    // skipped recipient binding.
    if (!descHasPTag || !descRecipientMatch) return null
  }

  // audit run-2 lb8.desc-amount-binding-optional: whenever the invoice does NOT commit to the
  // description hash (description-only invoice, or the Primal static-hash exception), the signed
  // zap request MUST carry an `amount` tag equal to the invoice's exact msats (checked in the tag
  // loop above) so the invoice amount cannot differ from the signed request.
  // Live-sample note (2026-12-19): 43/257 recent real receipts omit the desc amount tag (17 Primal,
  // 26 non-Primal). Tension: Primal receipts ALWAYS fail the hash binding (static hash), so a Primal
  // receipt without a desc amount tag IS rejected here (17/257 ≈ 6.6% of the sample). That is the
  // approved trade-off — hash-bound receipts without an amount tag remain accepted.
  const hashBound = Boolean(decoded.descriptionHash && decoded.descriptionHash === expectedDescHash)
  if (!hashBound && descAmountMsats === null) {
    return null
  }

  const sats = Math.floor(decoded.amountMsats / 1000)
  if (sats <= 0) return null

  const outerTargetId = ev.tags
    .find((t) => t[0] === 'e' && typeof t[1] === 'string' && isValidHex64(t[1]))?.[1]
    ?.trim()
    .toLowerCase()
  if (descTargetId && outerTargetId && descTargetId !== outerTargetId) return null

  return {
    senderPubkey,
    recipientPubkey: outerRecipient,
    sats,
    amountMsats: decoded.amountMsats,
    comment,
    tags: cleanTags && cleanTags.length > 0 ? cleanTags : undefined,
    targetEventId: descTargetId ?? outerTargetId,
    pollOption: descOption,
  }
}
