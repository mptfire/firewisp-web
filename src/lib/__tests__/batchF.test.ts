import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestZapInvoice } from '../nostr/nip57'
import { LocalKeySigner } from '../nostr/signer'
import { buildExternalWalletUri } from '../nostr/externalWallets'
import { createNwcBackupEvent } from '../nostr/nwcBackup'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'

/**
 * Audit run-2 Batch F — LB-1 / LB-3 / LB-9 / LB-10 (11 findings):
 * - lb1.comment-uncapped-signed-path: signed comment capped at min(commentAllowed, 200)
 * - lb1.extratags-no-allowlist: extraTags restricted to ['poll_option']
 * - lb1.missing-lnurl-tag-param: lnurl tag + callback lnurl param (LUD-01 bech32)
 * - lb3.primal-subdomain-selfassertion: exact host primal.net (covered in primalDescHash.test.ts)
 * - lb10.external-invoice-regex-not-decoder: buildExternalWalletUri uses the BOLT-11 decoder
 * - lb10.backup-relay-metadata-signal: `client` tag omitted from the NIP-78 backup event
 * - lb9.price-parse-type-coercion / no-negative-cache / manual regex / deploy smoke assertions
 */
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function zapInvoiceFetch(opts: { commentAllowed?: number } = {}) {
  let cbUrl = ''
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const u = String(input)
    if (u.includes('.well-known/lnurlp')) {
      return new Response(
        JSON.stringify({
          callback: 'https://example.com/cb',
          minSendable: 1000,
          maxSendable: 1_000_000_000,
          allowsNostr: true,
          nostrPubkey: 'ab'.repeat(32),
          ...(opts.commentAllowed !== undefined ? { commentAllowed: opts.commentAllowed } : {}),
        }),
        { status: 200 },
      )
    }
    cbUrl = u
    return new Response(
      JSON.stringify({ pr: encodeBolt11ForTests({ amountMsats: 21_000 }) }),
      { status: 200 },
    )
  }) as typeof fetch
  return { fetchImpl, getCbUrl: () => cbUrl }
}

describe('Batch F — LB-1 zap request build (comment cap, extraTags allowlist, lnurl tag/param)', () => {
  it('caps the signed comment at commentAllowed (and never above 200)', async () => {
    const signer = new LocalKeySigner(generateSecretKey())
    try {
      const { fetchImpl, getCbUrl } = zapInvoiceFetch({ commentAllowed: 50 })
      await requestZapInvoice({
        lud16: 'alice@example.com',
        amountSats: 21,
        recipientPubkey: 'cd'.repeat(32),
        relays: ['wss://relay.damus.io'],
        signer,
        fetchImpl,
        comment: 'x'.repeat(300),
      })
      const nostrParam = new URL(getCbUrl()).searchParams.get('nostr')
      const zapReq = JSON.parse(nostrParam!) as { content: string }
      expect(zapReq.content).toHaveLength(50)

      const noLimit = zapInvoiceFetch()
      await requestZapInvoice({
        lud16: 'alice@example.com',
        amountSats: 21,
        recipientPubkey: 'cd'.repeat(32),
        relays: ['wss://relay.damus.io'],
        signer,
        fetchImpl: noLimit.fetchImpl,
        comment: 'y'.repeat(300),
      })
      const zapReq2 = JSON.parse(new URL(noLimit.getCbUrl()).searchParams.get('nostr')!) as {
        content: string
      }
      expect(zapReq2.content).toHaveLength(200)
    } finally {
      signer.destroy()
    }
  })

  it('restricts extraTags to the allowlist and adds the lnurl tag + callback param', async () => {
    const signer = new LocalKeySigner(generateSecretKey())
    try {
      const { fetchImpl, getCbUrl } = zapInvoiceFetch()
      await requestZapInvoice({
        lud16: 'alice@example.com',
        amountSats: 21,
        recipientPubkey: 'cd'.repeat(32),
        relays: ['wss://relay.damus.io'],
        signer,
        fetchImpl,
        extraTags: [
          ['poll_option', '1'],
          ['amount', '999999'],
          ['relays', 'wss://evil.example'],
          ['lnurl', 'spoofed'],
        ],
      })
      const url = new URL(getCbUrl())
      const zapReq = JSON.parse(url.searchParams.get('nostr')!) as { tags: string[][] }
      const names = zapReq.tags.map((t) => t[0])
      // only the allowlisted poll_option extraTag survives
      expect(zapReq.tags.filter((t) => t[0] === 'poll_option')).toEqual([['poll_option', '1']])
      expect(zapReq.tags.filter((t) => t[0] === 'amount')).toEqual([['amount', '21000']])
      expect(zapReq.tags.filter((t) => t[0] === 'relays')).toEqual([
        ['relays', 'wss://relay.damus.io'],
      ])
      // lnurl tag (LUD-01 bech32 of the well-known pay URL) + callback lnurl query param
      const lnurlTags = zapReq.tags.filter((t) => t[0] === 'lnurl')
      expect(lnurlTags).toHaveLength(1)
      expect(lnurlTags[0][1]).toMatch(/^lnurl1/)
      expect(url.searchParams.get('lnurl')).toBe(lnurlTags[0][1])
      expect(names.length).toBeGreaterThan(0)
    } finally {
      signer.destroy()
    }
  })
})

describe('Batch F — LB-10 external wallet deep-link + NWC backup metadata', () => {
  it('buildExternalWalletUri validates with the BOLT-11 decoder (loose lnbc junk is rejected)', () => {
    const real = encodeBolt11ForTests({ amountMsats: 21_000 })
    expect(buildExternalWalletUri('zeus', real)).toBe(`zeusln:lightning:${real}`)
    expect(buildExternalWalletUri('zeus', `lightning:${real}`)).toBe(`zeusln:lightning:${real}`)
    // matches the old lnbc regex but is not a checksum-valid invoice
    expect(buildExternalWalletUri('zeus', 'lnbc210n1p3testinvoice0000000')).toBeNull()
    expect(buildExternalWalletUri('zeus', 'javascript:alert(1)')).toBeNull()
  })

  it('createNwcBackupEvent omits the plaintext client tag', async () => {
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)
    try {
      const uri = `nostr+walletconnect://${'cd'.repeat(32)}?relay=${encodeURIComponent('wss://relay.damus.io')}&secret=${'ef'.repeat(32)}`
      const ev = await createNwcBackupEvent(signer, uri)
      expect(ev.tags.some((t) => t[0] === 'client')).toBe(false)
      expect(ev.tags.some((t) => t[0] === 'd')).toBe(true)
      expect(ev.tags.some((t) => t[0] === 'encryption')).toBe(true)
      expect(getPublicKey(sk)).toBe(signer.pubkey)
    } finally {
      signer.destroy()
    }
  })
})

describe('Batch F — LB-9 price helper (strict parsing, failure backoff) + deploy/edge pins', () => {
  it('rejects non-number prices and out-of-band values; remembers a failure for 30 s', async () => {
    vi.resetModules()
    const mod = await import('../btcPrice')
    // non-number types are not coerced
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ usd: true }), { status: 200 })))
    expect(await mod.getBtcUsdPrice()).toBeNull()
    mod.resetBtcPriceCacheForTests()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ usd: [65000] }), { status: 200 })))
    expect(await mod.getBtcUsdPrice()).toBeNull()
    mod.resetBtcPriceCacheForTests()
    // implausible band
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ usd: 500 }), { status: 200 })))
    expect(await mod.getBtcUsdPrice()).toBeNull()
    mod.resetBtcPriceCacheForTests()

    // failure backoff: one failed lookup suppresses further fetches for 30 s
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-19T20:00:00Z'))
    const fetchFail = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchFail)
    const p = mod.getBtcUsdPrice()
    await vi.advanceTimersByTimeAsync(400) // let the single retry (350 ms) run and fail
    expect(await p).toBeNull()
    const callsAfterFail = fetchFail.mock.calls.length
    expect(callsAfterFail).toBeGreaterThan(0)
    expect(await mod.getBtcUsdPrice()).toBeNull() // within backoff window → cached failure
    expect(fetchFail.mock.calls.length).toBe(callsAfterFail)
    vi.advanceTimersByTime(30_001)
    const fetchOk = vi.fn(async () => new Response(JSON.stringify({ usd: 45100 }), { status: 200 }))
    vi.stubGlobal('fetch', fetchOk)
    const p2 = mod.getBtcUsdPrice()
    await vi.advanceTimersByTimeAsync(0)
    expect(await p2).toBe(45100)
  })

  it('pins: deploy smoke asserts /api/btc-price headers + 405; manual regex has no duplicate comma; edge reference doc exists', () => {
    const root = process.cwd()
    const deploy = readFileSync(resolve(root, 'scripts/deploy.sh'), 'utf8')
    expect(deploy).toContain("grep -qi '^cache-control: no-store'")
    expect(deploy).toContain('must not send Access-Control-Allow')
    expect(deploy).toContain('must return 405')
    const streamBar = readFileSync(resolve(root, 'src/components/StreamZapBar.tsx'), 'utf8')
    expect(streamBar).not.toContain('[$,,\\s]')
    expect(streamBar).toContain('buildExternalWalletUri(externalZapWallet, invoice)')
    const edgeDoc = readFileSync(resolve(root, 'docs/edge/caddy-btc-price.md'), 'utf8')
    expect(edgeDoc).toContain('mempool.ninja')
    expect(edgeDoc).toContain('lb_policy first')
  })
})
