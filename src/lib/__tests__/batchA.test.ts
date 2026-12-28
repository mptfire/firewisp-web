import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LNURL_FETCH_TIMEOUT_MS,
  LNURL_KEY_FAILURE_TTL_MS,
  LNURL_MAX_RESPONSE_BYTES,
  clearLnurlNostrPubkeyCacheForTests,
  fetchLnurlPayMetadata,
  getCachedLnurlNostrPubkey,
  getLnurlPubkeyResolution,
  resolveLnurlNostrPubkey,
} from '../nostr/nip57'

/**
 * Audit run-2 Batch A — LB-2 (LNURL fetch/cache):
 * - lb2.lnurl-fetch-no-timeout-nobodycap: AbortController timeout + 64 KB streamed body cap
 * - lb2.metadata-number-coercion: strict minSendable/maxSendable/allowsNostr parsing
 * - lb2.negcache-failopen-receipt-binding: failure vs authoritative negative split (60 s backoff)
 */
const LUD16 = 'alice@example.com'
const okMeta = (extra: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      callback: 'https://example.com/cb',
      minSendable: 1000,
      maxSendable: 1_000_000_000,
      allowsNostr: true,
      nostrPubkey: 'ab'.repeat(32),
      ...extra,
    }),
    { status: 200 },
  )

afterEach(() => {
  vi.useRealTimers()
  clearLnurlNostrPubkeyCacheForTests()
})

describe('Batch A — LB-2 LNURL fetch timeout + body-size cap', () => {
  it('aborts a hanging LNURL metadata fetch after the timeout', async () => {
    vi.useFakeTimers()
    const hangingFetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        )
      })) as typeof fetch
    const p = fetchLnurlPayMetadata(LUD16, hangingFetch)
    const assertion = expect(p).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(LNURL_FETCH_TIMEOUT_MS)
    await assertion
    expect(LNURL_MAX_RESPONSE_BYTES).toBe(64 * 1024)
  })

  it('rejects an oversized LNURL metadata response (body cap)', async () => {
    const huge = JSON.stringify({
      callback: 'https://example.com/cb',
      minSendable: 1000,
      maxSendable: 1_000_000_000,
      pad: 'x'.repeat(LNURL_MAX_RESPONSE_BYTES + 100),
    })
    const bigFetch = (async () => new Response(huge, { status: 200 })) as typeof fetch
    await expect(fetchLnurlPayMetadata(LUD16, bigFetch)).rejects.toThrow(/too large/)
  })

  it('strict metadata parsing: negative/oversized bounds fall back, allowsNostr must be literal true', async () => {
    const badFetch = (async () =>
      okMeta({ minSendable: -1, maxSendable: 1e18, allowsNostr: 'false' })) as typeof fetch
    const meta = await fetchLnurlPayMetadata(LUD16, badFetch)
    expect(meta.minSendable).toBe(1000)
    expect(meta.maxSendable).toBe(100_000_000_000)
    expect(meta.allowsNostr).toBe(false)
    const goodFetch = (async () => okMeta()) as typeof fetch
    const good = await fetchLnurlPayMetadata(LUD16, goodFetch)
    expect(good.minSendable).toBe(1000)
    expect(good.allowsNostr).toBe(true)
    expect(good.nostrPubkey).toBe('ab'.repeat(32))
  })
})

describe('Batch A — LB-2 LNURL pubkey cache: failure vs authoritative negative', () => {
  it('transient failure is cached as failed (60 s), NOT as an authoritative negative', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-19T12:00:00Z'))
    let fail = true
    const fetchImpl = (async () => {
      if (fail) throw new TypeError('Failed to fetch')
      return okMeta({ nostrPubkey: 'cd'.repeat(32) })
    }) as typeof fetch
    const first = await resolveLnurlNostrPubkey(LUD16, fetchImpl)
    expect(first).toBeNull()
    expect(getLnurlPubkeyResolution(LUD16)).toEqual({ status: 'failed' })
    // not exposed as a cached value for callers that treat null as authoritative
    expect(getCachedLnurlNostrPubkey(LUD16)).toBeUndefined()
    // retried after the short failure TTL
    fail = false
    vi.advanceTimersByTime(LNURL_KEY_FAILURE_TTL_MS + 1)
    expect(getLnurlPubkeyResolution(LUD16)).toEqual({ status: 'unknown' })
    const second = await resolveLnurlNostrPubkey(LUD16, fetchImpl)
    expect(second).toBe('cd'.repeat(32))
    expect(getLnurlPubkeyResolution(LUD16)).toEqual({ status: 'resolved', pubkey: 'cd'.repeat(32) })
    expect(getCachedLnurlNostrPubkey(LUD16)).toBe('cd'.repeat(32))
  })

  it('authoritative negative (provider advertises no nostrPubkey) is cached 30 min as resolved/null', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-19T12:00:00Z'))
    const fetchImpl = (async () => okMeta({ allowsNostr: false })) as typeof fetch
    expect(await resolveLnurlNostrPubkey(LUD16, fetchImpl)).toBeNull()
    expect(getLnurlPubkeyResolution(LUD16)).toEqual({ status: 'resolved', pubkey: null })
    expect(getCachedLnurlNostrPubkey(LUD16)).toBeNull()
    // still cached well past the failure backoff
    vi.advanceTimersByTime(LNURL_KEY_FAILURE_TTL_MS * 10)
    expect(getLnurlPubkeyResolution(LUD16)).toEqual({ status: 'resolved', pubkey: null })
    // expires at the 30-min TTL
    vi.advanceTimersByTime(30 * 60 * 1000)
    expect(getLnurlPubkeyResolution(LUD16)).toEqual({ status: 'unknown' })
  })
})

describe('LNURL redirect scoping (302 forwarders on explicit zaps only)', () => {
  it('keeps redirect: error for default / background metadata lookups', async () => {
    const seenRedirects: Array<RequestRedirect | undefined> = []
    const fetchImpl: typeof fetch = async (_input, init) => {
      seenRedirects.push(init?.redirect)
      return okMeta()
    }
    await resolveLnurlNostrPubkey('bros@nostrplebs.com', fetchImpl)
    expect(seenRedirects).toEqual(['error'])
  })

  it('allows public HTTPS redirects on explicit zap lookups and rejects private/HTTP redirect targets', async () => {
    const seenRedirects: Array<RequestRedirect | undefined> = []
    const safeRedirectFetch: typeof fetch = async (_input, init) => {
      seenRedirects.push(init?.redirect)
      const resp = okMeta({ callback: 'https://cake.cash/lnurlp/tallmagic976/invoice' })
      Object.defineProperty(resp, 'url', {
        value: 'https://cake.cash/.well-known/lnurlp/tallmagic976',
      })
      return resp
    }
    const meta = await fetchLnurlPayMetadata('bros@nostrplebs.com', safeRedirectFetch, {
      allowRedirects: true,
    })
    expect(seenRedirects).toEqual(['follow'])
    expect(meta.callback).toBe('https://cake.cash/lnurlp/tallmagic976/invoice')

    for (const unsafeUrl of [
      'https://127.0.0.1/.well-known/lnurlp/bros',
      'https://192.168.1.50/.well-known/lnurlp/bros',
      'http://cake.cash/.well-known/lnurlp/tallmagic976',
    ]) {
      const badRedirectFetch: typeof fetch = async () => {
        const resp = okMeta()
        Object.defineProperty(resp, 'url', { value: unsafeUrl })
        return resp
      }
      await expect(
        fetchLnurlPayMetadata('bros@nostrplebs.com', badRedirectFetch, { allowRedirects: true }),
      ).rejects.toThrow(/unsafe URL/i)
    }
  })

  it('maps browser TypeError(Failed to fetch) to a clearer network/CORS error', async () => {
    const netFailFetch: typeof fetch = async () => {
      throw new TypeError('Failed to fetch')
    }
    await expect(
      fetchLnurlPayMetadata('bros@nostrplebs.com', netFailFetch, { allowRedirects: true }),
    ).rejects.toThrow(/network or CORS blocked/i)
  })
})
