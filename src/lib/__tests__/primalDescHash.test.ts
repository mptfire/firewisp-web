import { generateSecretKey, finalizeEvent, getPublicKey } from 'nostr-tools/pure'
import { bytesToHex, hexToBytes } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import { describe, expect, it } from 'vitest'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'
import {
  isPrimalLnurlProvider,
  PRIMAL_LNURL_NOSTR_PUBKEY,
  requestZapInvoice,
  verifyZapReceiptEnvelope,
} from '../nostr/nip57'
import { LocalKeySigner } from '../nostr/signer'

const STATIC_PRIMAL_HASH = 'cf6a90d379d35d6449cde645455f62d7b033868ff5f06f4ec30856126ea21271'

function makePrimalFetch(opts: {
  callbackHost?: string
  nostrPubkey?: string | null
  invoiceHash?: string
  amountMsats?: number
}): typeof fetch {
  const callbackHost = opts.callbackHost ?? 'primal.net'
  const callback = `https://${callbackHost}/lnurlp/host/callback`
  return (async (input: RequestInfo | URL) => {
    const u = new URL(String(input))
    if (u.pathname.includes('.well-known/lnurlp')) {
      return new Response(
        JSON.stringify({
          callback,
          minSendable: 1000,
          maxSendable: 1_000_000_000,
          allowsNostr: true,
          ...(opts.nostrPubkey === null ? {} : { nostrPubkey: opts.nostrPubkey ?? PRIMAL_LNURL_NOSTR_PUBKEY }),
        }),
        { status: 200 },
      )
    }
    return new Response(
      JSON.stringify({
        pr: encodeBolt11ForTests({
          amountMsats: opts.amountMsats ?? 21_000,
          descriptionHash: opts.invoiceHash ?? STATIC_PRIMAL_HASH,
        }),
      }),
      { status: 200 },
    )
  }) as typeof fetch
}

describe('Primal static description_hash compatibility (NIP-57 SHOULD vs Primal implementation)', () => {
  it('isPrimalLnurlProvider requires BOTH the Primal provider pubkey and a primal.net callback host', () => {
    expect(
      isPrimalLnurlProvider({
        nostrPubkey: PRIMAL_LNURL_NOSTR_PUBKEY.toUpperCase(),
        callback: 'https://primal.net/lnurlp/x/callback',
      }),
    ).toBe(true)
    // Batch F (lb3.primal-subdomain-selfassertion): the exception is pinned to the EXACT host
    // primal.net — a *.primal.net subdomain can no longer self-assert it.
    expect(
      isPrimalLnurlProvider({
        nostrPubkey: PRIMAL_LNURL_NOSTR_PUBKEY,
        callback: 'https://cdn.primal.net/lnurlp/x/callback',
      }),
    ).toBe(false)
    // Wrong host even with Primal's pubkey
    expect(
      isPrimalLnurlProvider({
        nostrPubkey: PRIMAL_LNURL_NOSTR_PUBKEY,
        callback: 'https://evil.example/lnurlp/x/callback',
      }),
    ).toBe(false)
    expect(
      isPrimalLnurlProvider({
        nostrPubkey: PRIMAL_LNURL_NOSTR_PUBKEY,
        callback: 'https://primal.net.evil.example/cb',
      }),
    ).toBe(false)
    expect(
      isPrimalLnurlProvider({
        nostrPubkey: PRIMAL_LNURL_NOSTR_PUBKEY,
        callback: 'https://evilprimal.net/cb',
      }),
    ).toBe(false)
    expect(
      isPrimalLnurlProvider({
        nostrPubkey: PRIMAL_LNURL_NOSTR_PUBKEY,
        callback: 'http://primal.net/lnurlp/x/callback',
      }),
    ).toBe(false)
    // Right host, different provider pubkey
    expect(
      isPrimalLnurlProvider({
        nostrPubkey: 'aa'.repeat(32),
        callback: 'https://primal.net/lnurlp/x/callback',
      }),
    ).toBe(false)
    expect(isPrimalLnurlProvider({ callback: 'https://primal.net/cb' })).toBe(false)
    expect(isPrimalLnurlProvider({ nostrPubkey: PRIMAL_LNURL_NOSTR_PUBKEY, callback: 'not a url' })).toBe(false)
  })

  it('requestZapInvoice accepts Primal static description_hash mismatch (Primal metadata + primal.net callback)', async () => {
    const signer = new LocalKeySigner(hexToBytes('55'.repeat(32)))
    try {
      await expect(
        requestZapInvoice({
          lud16: 'host@primal.net',
          amountSats: 21,
          recipientPubkey: 'a'.repeat(64),
          relays: ['wss://relay.damus.io'],
          signer,
          fetchImpl: makePrimalFetch({}),
        }),
      ).resolves.toMatch(/^lnbc/)

      // Exact amount + expiry checks are NOT relaxed for Primal.
      await expect(
        requestZapInvoice({
          lud16: 'host@primal.net',
          amountSats: 21,
          recipientPubkey: 'a'.repeat(64),
          relays: ['wss://relay.damus.io'],
          signer,
          fetchImpl: makePrimalFetch({ amountMsats: 22_000 }),
        }),
      ).rejects.toThrow(/Invoice amount mismatch/)
    } finally {
      signer.destroy()
    }
  })

  it('still fail-closes a mismatched description_hash when the provider is not Primal-scoped', async () => {
    const signer = new LocalKeySigner(hexToBytes('66'.repeat(32)))
    try {
      // Primal pubkey claimed from a non-primal.net callback host
      await expect(
        requestZapInvoice({
          lud16: 'host@evil.example',
          amountSats: 21,
          recipientPubkey: 'a'.repeat(64),
          relays: ['wss://relay.damus.io'],
          signer,
          fetchImpl: makePrimalFetch({ callbackHost: 'evil.example' }),
        }),
      ).rejects.toThrow(/description hash does not match zap request/)
      // primal.net callback host but different provider pubkey
      await expect(
        requestZapInvoice({
          lud16: 'host@primal.net',
          amountSats: 21,
          recipientPubkey: 'a'.repeat(64),
          relays: ['wss://relay.damus.io'],
          signer,
          fetchImpl: makePrimalFetch({ nostrPubkey: 'bb'.repeat(32) }),
        }),
      ).rejects.toThrow(/description hash does not match zap request/)
      // primal.net callback host but allowsNostr without Primal pubkey (null → no pubkey)
      await expect(
        requestZapInvoice({
          lud16: 'host@primal.net',
          amountSats: 21,
          recipientPubkey: 'a'.repeat(64),
          relays: ['wss://relay.damus.io'],
          signer,
          fetchImpl: makePrimalFetch({ nostrPubkey: null }),
        }),
      ).rejects.toThrow(/description hash does not match zap request/)
    } finally {
      signer.destroy()
    }
  })

  it('verifyZapReceiptEnvelope accepts static-hash mismatch only from Primal provider pubkey, rejects others', () => {
    const recipientPk = 'aa'.repeat(32)
    // Batch D: inner kind:9734 zap request must be a validly signed event (verifyEvent).
    const zapReq = JSON.stringify(
      finalizeEvent(
        {
          kind: 9734,
          created_at: 1_750_000_000,
          tags: [
            ['relays', 'wss://relay.example'],
            ['amount', '21000'],
            ['p', recipientPk],
          ],
          content: '',
        },
        generateSecretKey(),
      ),
    )

    const mkReceipt = (pubkey: string, sk: Uint8Array | null) => {
      const base = {
        kind: 9735,
        created_at: 1_750_000_005,
        tags: [
          ['p', recipientPk],
          ['bolt11', encodeBolt11ForTests({ amountMsats: 21_000, descriptionHash: STATIC_PRIMAL_HASH })],
          ['description', zapReq],
        ],
        content: '',
      }
      if (sk) return finalizeEvent(base, sk)
      // unsigned stub with overridden pubkey (tested with requireEventSignature: false)
      return { ...finalizeEvent(base, generateSecretKey()), pubkey }
    }

    // Primal-signed (unsigned stub exercising the branch with signature requirement disabled)
    const primalReceipt = mkReceipt(PRIMAL_LNURL_NOSTR_PUBKEY, null)
    expect(
      verifyZapReceiptEnvelope(primalReceipt, {
        requireEventSignature: false,
        expectedRecipientPubkey: recipientPk,
        authorizedReceiptPubkey: PRIMAL_LNURL_NOSTR_PUBKEY,
      })?.sats,
    ).toBe(21)

    // Non-Primal provider with mismatched static hash → still rejected
    const otherSk = generateSecretKey()
    const otherPk = getPublicKey(otherSk)
    const otherReceipt = mkReceipt(otherPk, otherSk)
    expect(
      verifyZapReceiptEnvelope(otherReceipt, {
        expectedRecipientPubkey: recipientPk,
        authorizedReceiptPubkey: otherPk,
      }),
    ).toBeNull()

    // Primal exception path still requires the zap request `amount` tag (hash no longer binds
    // invoice amount): a Primal receipt whose description omits `amount` is rejected.
    const noAmountZapReq = JSON.stringify(
      finalizeEvent(
        {
          kind: 9734,
          created_at: 1_750_000_000,
          tags: [
            ['relays', 'wss://relay.example'],
            ['p', recipientPk],
          ],
          content: '',
        },
        generateSecretKey(),
      ),
    )
    const primalNoAmount = {
      ...finalizeEvent(
        {
          kind: 9735,
          created_at: 1_750_000_005,
          tags: [
            ['p', recipientPk],
            ['bolt11', encodeBolt11ForTests({ amountMsats: 21_000, descriptionHash: STATIC_PRIMAL_HASH })],
            ['description', noAmountZapReq],
          ],
          content: '',
        },
        generateSecretKey(),
      ),
      pubkey: PRIMAL_LNURL_NOSTR_PUBKEY,
    }
    expect(
      verifyZapReceiptEnvelope(primalNoAmount, {
        requireEventSignature: false,
        expectedRecipientPubkey: recipientPk,
        authorizedReceiptPubkey: PRIMAL_LNURL_NOSTR_PUBKEY,
      }),
    ).toBeNull()

    // Sanity: Primal receipt still requires matching amount/recipient (not relaxed)
    expect(
      verifyZapReceiptEnvelope(primalReceipt, {
        requireEventSignature: false,
        expectedRecipientPubkey: 'cc'.repeat(32),
        authorizedReceiptPubkey: PRIMAL_LNURL_NOSTR_PUBKEY,
      }),
    ).toBeNull()

    // Matching hash sanity (expected sha256(description)) accepted from any provider
    const goodSk = generateSecretKey()
    const goodHash = bytesToHex(sha256(new TextEncoder().encode(zapReq)))
    const good = finalizeEvent(
      {
        kind: 9735,
        created_at: 1_750_000_005,
        tags: [
          ['p', recipientPk],
          ['bolt11', encodeBolt11ForTests({ amountMsats: 21_000, descriptionHash: goodHash })],
          ['description', zapReq],
        ],
        content: '',
      },
      goodSk,
    )
    expect(
      verifyZapReceiptEnvelope(good, {
        expectedRecipientPubkey: recipientPk,
        authorizedReceiptPubkey: getPublicKey(goodSk),
      })?.sats,
    ).toBe(21)
  })
})
