import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as nip04 from 'nostr-tools/nip04'
import * as nip44 from 'nostr-tools/nip44'
import { SimplePool } from 'nostr-tools/pool'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { bytesToHex, hexToBytes } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeBolt11Invoice } from '../nostr/bolt11'
import { NWC_INFO_WAIT_MS, nwcErrorToMessage, parseNwcUri, payInvoiceWithNwc } from '../nostr/nip57'
import {
  encodeBolt11ForTests,
  encodeBolt11WithFields,
  testConvertBits,
} from './helpers/bolt11TestEncoder'

/**
 * Audit run-2 Batch B — LB-4 (BOLT-11 decoder) + LB-5 (NWC client).
 * - lb4.tag23-wronglen-silent-skip: known tag with malformed length fails closed
 * - lb4.duplicate-tags-first-wins: duplicate singleton tags fail closed
 * - lb4.signature-never-verified: all-zero signature / recovery id > 3 rejected (no direct secp256k1 dep;
 *   full verification delegated to the paying wallet); test encoder moved out of production
 * - lb5.nip04-only-no-negotiation: kind 13194 `encryption` negotiation (nip44_v2 preferred, nip04 legacy)
 * - lb5.decoded-invoice-null-no-reject: undecodable/expired invoice rejected before paying
 * - lb5.nwc-error-codes-unmapped: NIP-47 error codes mapped, result_type validated
 * - lb5.nwc-relay-lenient-sanitizer: parseNwcUri requires wss:// public relays
 * - lb5.parse-nwc-uri-single-relay: all `relay=` params read; multi-relay publish/subscribe
 */

const walletSk = generateSecretKey()
const walletPk = getPublicKey(walletSk)
const secretHex = '44'.repeat(32)
const clientPk = getPublicKey(hexToBytes(secretHex))

function nwcUri(relays: string[]): string {
  const q = relays.map((r) => `relay=${encodeURIComponent(r)}`).join('&')
  return `nostr+walletconnect://${walletPk}?${q}&secret=${secretHex}`
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Batch B — LB-4 BOLT-11 decoder strictness', () => {
  it('tag 23 (description hash) with dataLen !== 52 fails closed (returns null)', () => {
    const words = testConvertBits(hexToBytes('ab'.repeat(32)), 8, 5, true)!
    const wrongLen = encodeBolt11WithFields({
      amountMsats: 21_000,
      taggedFields: [{ type: 23, words: words.slice(0, 50) }],
    })
    expect(decodeBolt11Invoice(wrongLen)).toBeNull()
    // sanity: a correct 52-word tag decodes
    const good = encodeBolt11ForTests({ amountMsats: 21_000, descriptionHash: 'ab'.repeat(32) })
    expect(decodeBolt11Invoice(good)?.descriptionHash).toBe('ab'.repeat(32))
  })

  it('tag 1 (payment hash) with dataLen !== 52 fails closed', () => {
    const words = testConvertBits(hexToBytes('cd'.repeat(32)), 8, 5, true)!
    const wrongLen = encodeBolt11WithFields({
      amountMsats: 21_000,
      taggedFields: [{ type: 1, words: words.slice(0, 40) }],
    })
    expect(decodeBolt11Invoice(wrongLen)).toBeNull()
  })

  it('duplicate singleton tags are rejected (tag 1 and tag 13)', () => {
    const phWords = testConvertBits(hexToBytes('ab'.repeat(32)), 8, 5, true)!
    const dupPayment = encodeBolt11WithFields({
      amountMsats: 21_000,
      taggedFields: [
        { type: 1, words: phWords },
        { type: 1, words: phWords },
      ],
    })
    expect(decodeBolt11Invoice(dupPayment)).toBeNull()
    const descWords = testConvertBits(new TextEncoder().encode('first'), 8, 5, true)!
    const dupDesc = encodeBolt11WithFields({
      amountMsats: 21_000,
      taggedFields: [
        { type: 13, words: descWords },
        { type: 13, words: descWords },
      ],
    })
    expect(decodeBolt11Invoice(dupDesc)).toBeNull()
  })

  it('all-zero signature and recovery id > 3 are rejected; synthetic non-zero signature decodes', () => {
    const zeroSig = encodeBolt11ForTests({ amountMsats: 21_000, signatureBytes: new Array(65).fill(0) })
    expect(decodeBolt11Invoice(zeroSig)).toBeNull()
    const badRecid = [...new Array(64).fill(0x11), 4]
    const badRecidInvoice = encodeBolt11ForTests({ amountMsats: 21_000, signatureBytes: badRecid })
    expect(decodeBolt11Invoice(badRecidInvoice)).toBeNull()
    const ok = encodeBolt11ForTests({ amountMsats: 21_000 })
    expect(decodeBolt11Invoice(ok)).not.toBeNull()
  })

  it('dependency pin: nostr-tools still ships the 4.4 s Relay.publish timeout the rejected finding relied on', () => {
    const pkgRoot = resolve(process.cwd(), 'node_modules/nostr-tools')
    const version = JSON.parse(readFileSync(resolve(pkgRoot, 'package.json'), 'utf8')).version as string
    const relaySrc = readFileSync(resolve(pkgRoot, 'lib/esm/relay.js'), 'utf8')
    expect(version).toBe('2.26.1')
    expect(relaySrc).toMatch(/publishTimeout\s*=\s*4400/)
  })
})

describe('Batch B — LB-5 parseNwcUri (multi-relay + strict wss public relays)', () => {
  it('reads every relay= param and dedupes; relay = first', () => {
    const parsed = parseNwcUri(
      nwcUri(['wss://relay.damus.io', 'wss://relay.getalby.com/v1', 'wss://relay.damus.io']),
    )
    expect(parsed?.relays).toEqual(['wss://relay.damus.io', 'wss://relay.getalby.com/v1'])
    expect(parsed?.relay).toBe('wss://relay.damus.io')
  })

  it('rejects ws://, loopback, LAN and metadata relays on the funds path', () => {
    expect(parseNwcUri(nwcUri(['ws://relay.example.com']))).toBeNull()
    expect(parseNwcUri(nwcUri(['wss://127.0.0.1:7777']))).toBeNull()
    expect(parseNwcUri(nwcUri(['wss://192.168.1.50']))).toBeNull()
    expect(parseNwcUri(nwcUri(['wss://169.254.169.254']))).toBeNull()
    expect(parseNwcUri(nwcUri(['ws://localhost:7777']))).toBeNull()
    // valid among invalid → only the valid one is kept
    const parsed = parseNwcUri(nwcUri(['ws://relay.example.com', 'wss://relay.damus.io']))
    expect(parsed?.relays).toEqual(['wss://relay.damus.io'])
  })
})

describe('Batch B — LB-5 payInvoiceWithNwc negotiation, validation and error mapping', () => {
  const invoice = encodeBolt11ForTests({ amountMsats: 21_000 })

  function setupPool(opts: { encryptionTag?: string } = {}) {
    const published: { relays: string[]; ev: Event }[] = []
    const subs: { relays: string[]; filter: Record<string, unknown> }[] = []
    let responseHandler: ((ev: Event) => void) | null = null
    vi.spyOn(SimplePool.prototype, 'subscribeMany').mockImplementation(((
      relays: string[],
      filter: Record<string, unknown>,
      params?: { onevent?: (ev: Event) => void },
    ) => {
      subs.push({ relays, filter })
      if (Array.isArray(filter.kinds) && (filter.kinds as number[]).includes(13194)) {
        if (opts.encryptionTag !== undefined) {
          const info = finalizeEvent(
            {
              kind: 13194,
              created_at: Math.floor(Date.now() / 1000),
              tags: [['encryption', opts.encryptionTag]],
              content: '',
            },
            walletSk,
          )
          queueMicrotask(() => params?.onevent?.(info))
        }
      } else if (Array.isArray(filter.kinds) && (filter.kinds as number[]).includes(23195)) {
        responseHandler = (ev: Event) => void params?.onevent?.(ev)
      }
      return { close: vi.fn() } as unknown as ReturnType<SimplePool['subscribeMany']>
    }) as never)
    vi.spyOn(SimplePool.prototype, 'publish').mockImplementation(((relays: string[], ev: Event) => {
      published.push({ relays, ev })
      return [Promise.resolve('ok')]
    }) as never)
    vi.spyOn(SimplePool.prototype, 'close').mockImplementation(() => {})
    return { published, subs, respond: (ev: Event) => responseHandler?.(ev), hasHandler: () => Boolean(responseHandler) }
  }

  it('rejects an undecodable invoice before touching any relay', async () => {
    const poolSpy = vi.spyOn(SimplePool.prototype, 'publish')
    await expect(payInvoiceWithNwc(nwcUri(['wss://relay.damus.io']), 'not-a-bolt11')).rejects.toThrow(
      'Invalid BOLT-11 invoice',
    )
    expect(poolSpy).not.toHaveBeenCalled()
  })

  it('rejects an expired invoice before paying', async () => {
    const expired = encodeBolt11ForTests({
      amountMsats: 21_000,
      timestamp: Math.floor(Date.now() / 1000) - 10_000,
      expirySeconds: 100,
    })
    await expect(payInvoiceWithNwc(nwcUri(['wss://relay.damus.io']), expired)).rejects.toThrow(
      /expired/,
    )
  })

  it('prefers NIP-44 v2 when kind:13194 advertises it: encryption tag, nip44 payload, nip44 response', async () => {
    const { published, respond, hasHandler } = setupPool({ encryptionTag: 'nip44_v2 nip04' })
    const preimageBytes = new Uint8Array(32).fill(7)
    const preimageHex = bytesToHex(preimageBytes)
    const paymentHash = bytesToHex(sha256(preimageBytes))
    const inv = encodeBolt11ForTests({ amountMsats: 21_000, paymentHash })
    const p = payInvoiceWithNwc(nwcUri(['wss://relay.damus.io', 'wss://relay.getalby.com/v1']), inv)
    await vi.waitFor(() => expect(published.length).toBe(1), { timeout: 3000 })
    const req = published[0].ev
    expect(req.tags.find((t) => t[0] === 'encryption')?.[1]).toBe('nip44_v2')
    // multi-relay: request published to ALL parsed relays
    expect(published[0].relays).toEqual(['wss://relay.damus.io', 'wss://relay.getalby.com/v1'])
    // payload decrypts with nip44 using the conversation key from the URI secret
    const convKey = nip44.v2.utils.getConversationKey(hexToBytes(secretHex), walletPk)
    const decodedReq = JSON.parse(nip44.v2.decrypt(req.content, convKey)) as { method: string }
    expect(decodedReq.method).toBe('pay_invoice')
    await vi.waitFor(() => expect(hasHandler()).toBe(true), { timeout: 3000 })
    const resp = finalizeEvent(
      {
        kind: 23195,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['p', clientPk],
          ['e', req.id],
        ],
        content: nip44.v2.encrypt(
          JSON.stringify({ result_type: 'pay_invoice', result: { preimage: preimageHex } }),
          convKey,
        ),
      },
      walletSk,
    )
    respond(resp)
    await expect(p).resolves.toBe(preimageHex)
  }, 10_000)

  it('legacy wallet with no kind:13194 falls back to nip04 (request tag nip04, nip04 response)', async () => {
    const { published, respond, hasHandler } = setupPool({ encryptionTag: undefined })
    const preimageBytes = new Uint8Array(32).fill(5)
    const preimageHex = bytesToHex(preimageBytes)
    const paymentHash = bytesToHex(sha256(preimageBytes))
    const inv = encodeBolt11ForTests({ amountMsats: 21_000, paymentHash })
    const p = payInvoiceWithNwc(nwcUri(['wss://relay.damus.io']), inv)
    await vi.waitFor(() => expect(published.length).toBe(1), { timeout: 3000 })
    const req = published[0].ev
    expect(req.tags.find((t) => t[0] === 'encryption')?.[1]).toBe('nip04')
    const decodedReq = JSON.parse(await nip04.decrypt(secretHex, walletPk, req.content))
    expect(decodedReq.method).toBe('pay_invoice')
    await vi.waitFor(() => expect(hasHandler()).toBe(true), { timeout: 3000 })
    const resp = finalizeEvent(
      {
        kind: 23195,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['p', clientPk],
          ['e', req.id],
        ],
        content: await nip04.encrypt(secretHex, walletPk, JSON.stringify({ result: { preimage: preimageHex } })),
      },
      walletSk,
    )
    respond(resp)
    await expect(p).resolves.toBe(preimageHex)
  }, 10_000)

  it('maps NIP-47 error codes to stable user messages', async () => {
    const { published, respond, hasHandler } = setupPool({ encryptionTag: 'nip04' })
    const p = payInvoiceWithNwc(nwcUri(['wss://relay.damus.io']), invoice)
    await vi.waitFor(() => expect(published.length).toBe(1), { timeout: 3000 })
    const req = published[0].ev
    await vi.waitFor(() => expect(hasHandler()).toBe(true), { timeout: 3000 })
    const rateLimited = finalizeEvent(
      {
        kind: 23195,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['p', clientPk],
          ['e', req.id],
        ],
        content: await nip04.encrypt(
          secretHex,
          walletPk,
          JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'slow down' } }),
        ),
      },
      walletSk,
    )
    respond(rateLimited)
    await expect(p).rejects.toThrow(/rate-limited/i)
  }, 10_000)

  it('rejects a response whose result_type does not match pay_invoice', async () => {
    const { published, respond, hasHandler } = setupPool({ encryptionTag: 'nip04' })
    const p2 = payInvoiceWithNwc(nwcUri(['wss://relay.damus.io']), invoice)
    await vi.waitFor(() => expect(published.length).toBe(1), { timeout: 3000 })
    const req2 = published[0].ev
    await vi.waitFor(() => expect(hasHandler()).toBe(true), { timeout: 3000 })
    const wrongType = finalizeEvent(
      {
        kind: 23195,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['p', clientPk],
          ['e', req2.id],
        ],
        content: await nip04.encrypt(
          secretHex,
          walletPk,
          JSON.stringify({ result_type: 'list_transactions', result: {} }),
        ),
      },
      walletSk,
    )
    respond(wrongType)
    await expect(p2).rejects.toThrow(/unexpected result_type/)
  }, 10_000)

  it('nwcErrorToMessage maps known codes and falls back to the wallet message', () => {
    expect(nwcErrorToMessage('RATE_LIMITED')).toMatch(/rate-limited/i)
    expect(nwcErrorToMessage('UNSUPPORTED_ENCRYPTION')).toMatch(/encryption/i)
    expect(nwcErrorToMessage('PAYMENT_FAILED')).toMatch(/failed to pay/i)
    expect(nwcErrorToMessage('SOMETHING_ELSE', 'wallet says no')).toBe('wallet says no')
    expect(nwcErrorToMessage(undefined, 'fallback')).toBe('fallback')
    expect(NWC_INFO_WAIT_MS).toBeLessThanOrEqual(1000)
  })
})
