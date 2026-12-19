// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import * as nip04 from 'nostr-tools/nip04'
import * as nip44 from 'nostr-tools/nip44'
import { SimplePool } from 'nostr-tools/pool'
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, verifyEvent, type Event } from 'nostr-tools/pure'
import { bytesToHex, hexToBytes } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BlossomBlobMedia, clearBlossomProbeCacheForTests } from '../../components/BlossomBlobMedia'
import {
  ChatQuotedNoteCard,
  clearQuotedEventFetchCacheForTests,
  fetchQuotedEventOnce,
} from '../../components/ChatQuotedNoteCard'
import { EmoteText } from '../../components/emotes/EmoteText'
import { QuoteNoteModal } from '../../components/QuoteNoteModal'
import { encryptNcryptsec } from '../crypto/nip49'
import { decodeBolt11Invoice } from '../nostr/bolt11'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'
import { formatChatDayLabel } from '../nostr/dmView'
import { unwrapGiftWrapPayload, KIND_DM_RUMOR, KIND_GIFT_WRAP, KIND_SEAL } from '../nostr/nip17'
import {
  clearLnurlNostrPubkeyCacheForTests,
  payInvoiceWithNwc,
  requestZapInvoice,
  verifyZapReceiptEnvelope,
} from '../nostr/nip57'
import { nostrPool } from '../nostr/pool'
import { LocalKeySigner } from '../nostr/signer'
import { KIND_ZAP_POLL, parseZapPollEvent, tallyZapPollVotes } from '../nostr/zapPolls'
import { parseZapReceiptInfo } from '../store/nostrStoreHelpers'
import { useAuthStore } from '../store/useAuthStore'
import { useLiveStore } from '../store/useLiveStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function makeStorageMock(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => {
      map.delete(k)
    },
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
  }
}

describe('GHSA-7628-949c-vp9q Batch 1 security & privacy remediations', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(() => {
    clearBlossomProbeCacheForTests()
    clearQuotedEventFetchCacheForTests()
    clearLnurlNostrPubkeyCacheForTests()
    vi.spyOn(useNostrStore.getState(), 'fetchProfiles').mockResolvedValue()
    useSettingsStore.setState({
      inlineMediaPlayback: true,
      mobileDataSaving: false,
      strictRelayOnly: false,
    })
  })

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    container?.remove()
    container = null
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('#1: requires current vault passphrase before exporting ncryptsec for vault-backed accounts', async () => {
    const ls = makeStorageMock()
    vi.stubGlobal('localStorage', ls)
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)
    const currentPass = 'vault-pass-1234'
    const storedVault = encryptNcryptsec(sk, currentPass, 12)

    useAuthStore.setState({
      signer,
      pubkey: signer.pubkey,
      method: 'local',
      hasEncryptedVault: true,
      accounts: [
        {
          pubkey: signer.pubkey,
          method: 'vault',
          ncryptsec: storedVault,
          addedAt: Date.now(),
        },
      ],
    })

    await expect(useAuthStore.getState().exportNcryptsecAsync('export-pass-9999')).rejects.toThrow(
      /current browser vault passphrase/i,
    )
    await expect(
      useAuthStore.getState().exportNcryptsecAsync('export-pass-9999', 'wrong-passphrase'),
    ).rejects.toThrow(/incorrect/i)
    expect(() => useAuthStore.getState().exportNcryptsec('export-pass-9999')).toThrow(
      /current browser vault passphrase/i,
    )

    const exported = await useAuthStore
      .getState()
      .exportNcryptsecAsync('export-pass-9999', currentPass)
    expect(exported.startsWith('ncryptsec1')).toBe(true)

    signer.destroy()
    useAuthStore.setState({ signer: null, pubkey: null, method: null, accounts: [], hasEncryptedVault: false })
  })

  it('#2: defaults fresh profiles to session-only NWC storage (nwcRememberDevice = false)', async () => {
    vi.resetModules()
    const freshLs = makeStorageMock()
    const freshSs = makeStorageMock()
    vi.stubGlobal('localStorage', freshLs)
    vi.stubGlobal('sessionStorage', freshSs)

    const { useSettingsStore: freshSettings } = await import('../store/useSettingsStore')
    expect(freshSettings.getState().nwcRememberDevice).toBe(false)

    const sampleUri = `nostr+walletconnect://${'1a'.repeat(32)}?relay=${encodeURIComponent('wss://relay.damus.io')}&secret=${'2b'.repeat(32)}`
    freshSettings.getState().setNwcUri(sampleUri, freshSettings.getState().nwcRememberDevice)
    expect(freshSs.getItem('firewisp_nwc_v1')).toBe(sampleUri)
    expect(freshLs.getItem('firewisp_nwc_v1')).toBeNull()
  })

  it('#3 & #10: decodes BOLT-11 checksums, rejects mismatched descriptionHash/preimage/expiry/signer, and enforces verifyEvent in live zap ingest', async () => {
    const badInvoice = encodeBolt11ForTests({ amountMsats: 21_000 })
    const tamperedChecksum = `${badInvoice.slice(0, -1)}${badInvoice.endsWith('q') ? 'p' : 'q'}`
    expect(decodeBolt11Invoice(tamperedChecksum)).toBeNull()

    const senderSk = generateSecretKey()
    const signer = new LocalKeySigner(senderSk)
    const recipientPk = getPublicKey(generateSecretKey())
    const wrongDescFetch: typeof fetch = vi.fn(async (input) => {
      const url = String(input)
      if (url.includes('.well-known/lnurlp/')) {
        return new Response(
          JSON.stringify({
            callback: 'https://ln.example/cb',
            minSendable: 1000,
            maxSendable: 100_000_000,
            allowsNostr: true,
          }),
        )
      }
      return new Response(
        JSON.stringify({
          pr: encodeBolt11ForTests({
            amountMsats: 21_000,
            descriptionHash: 'f'.repeat(64), // does NOT match sha256(zapRequest)
          }),
        }),
      )
    })
    await expect(
      requestZapInvoice({
        lud16: 'alice@ln.example',
        amountSats: 21,
        recipientPubkey: recipientPk,
        relays: ['wss://relay.firewisp.de'],
        signer,
        fetchImpl: wrongDescFetch,
      }),
    ).rejects.toThrow(/description hash/i)

    const expiredFetch: typeof fetch = vi.fn(async (input) => {
      const url = String(input)
      if (url.includes('.well-known/lnurlp/')) {
        return new Response(
          JSON.stringify({
            callback: 'https://ln.example/cb',
            minSendable: 1000,
            maxSendable: 100_000_000,
            allowsNostr: false,
          }),
        )
      }
      return new Response(
        JSON.stringify({
          pr: encodeBolt11ForTests({
            amountMsats: 21_000,
            timestamp: 1_600_000_000,
            expirySeconds: 60,
          }),
        }),
      )
    })
    await expect(
      requestZapInvoice({
        lud16: 'alice@ln.example',
        amountSats: 21,
        recipientPubkey: recipientPk,
        relays: ['wss://relay.firewisp.de'],
        fetchImpl: expiredFetch,
      }),
    ).rejects.toThrow(/expired/i)

    // Zap Poll + Live receipt verification: wrong LNURL nostrPubkey and wrong preimage are rejected
    const authorSk = generateSecretKey()
    const authorPk = getPublicKey(authorSk)
    const authorizedRelaySk = generateSecretKey()
    const authorizedRelayPk = getPublicKey(authorizedRelaySk)
    const rogueRelaySk = generateSecretKey()

    const pollEv = finalizeEvent(
      {
        kind: KIND_ZAP_POLL,
        created_at: 1_750_000_000,
        tags: [
          ['poll_option', '0', 'Yes'],
          ['poll_option', '1', 'No'],
        ],
        content: 'Verify?',
      },
      authorSk,
    )
    const poll = parseZapPollEvent(pollEv)!
    const preimageBytes = new Uint8Array(32).fill(7)
    const paymentHash = bytesToHex(sha256(preimageBytes))
    // Batch D: the inner kind:9734 zap request must be a validly signed event (verifyEvent).
    const descJson = JSON.stringify(
      finalizeEvent(
        {
          kind: 9734,
          created_at: 1_750_000_001,
          tags: [
            ['amount', '21000'],
            ['p', authorPk],
            ['e', pollEv.id],
            ['poll_option', '0'],
          ],
          content: '',
        },
        senderSk,
      ),
    )
    const descHash = bytesToHex(sha256(new TextEncoder().encode(descJson)))
    const goodInvoice = encodeBolt11ForTests({
      amountMsats: 21_000,
      paymentHash,
      descriptionHash: descHash,
    })

    const validReceipt = finalizeEvent(
      {
        kind: 9735,
        created_at: 1_750_000_002,
        tags: [
          ['p', authorPk],
          ['e', pollEv.id],
          ['bolt11', goodInvoice],
          ['preimage', bytesToHex(preimageBytes)],
          ['description', descJson],
        ],
        content: '',
      },
      authorizedRelaySk,
    )
    const rogueReceipt = finalizeEvent(
      {
        kind: 9735,
        created_at: 1_750_000_003,
        tags: [
          ['p', authorPk],
          ['e', pollEv.id],
          ['bolt11', goodInvoice],
          ['description', descJson],
        ],
        content: '',
      },
      rogueRelaySk,
    )
    const forgedPreimageReceipt = finalizeEvent(
      {
        kind: 9735,
        created_at: 1_750_000_004,
        tags: [
          ['p', authorPk],
          ['e', pollEv.id],
          ['bolt11', goodInvoice],
          ['preimage', '0'.repeat(64)],
          ['description', descJson],
        ],
        content: '',
      },
      authorizedRelaySk,
    )

    const tally = tallyZapPollVotes(
      poll,
      [validReceipt, rogueReceipt, forgedPreimageReceipt],
      signer.pubkey,
      { authorizedReceiptPubkey: authorizedRelayPk },
    )
    expect(tally.totalSats).toBe(21)
    expect(tally.totalVoters).toBe(1)
    expect(tally.receiptSignerVerified).toBe(true)

    expect(
      verifyZapReceiptEnvelope(forgedPreimageReceipt, { expectedRecipientPubkey: authorPk }),
    ).toBeNull()
    expect(parseZapReceiptInfo(forgedPreimageReceipt).sats).toBe(0)

    // ingestLiveZapEvents rejects tampered signature (verifyEvent fails)
    const streamATag = `30311:${authorPk}:stream-sec`
    useLiveStore.setState({
      focusedChatATag: streamATag,
      currentChatMessages: [],
      streamZapTotal: 0,
      streamZappers: {},
    })
    const badSigStreamZap = {
      ...(JSON.parse(JSON.stringify(validReceipt)) as Event),
      tags: validReceipt.tags.map((t) => (t[0] === 'e' ? ['a', streamATag] : t)),
      sig: '0'.repeat(128),
    }
    useLiveStore.getState().ingestLiveZapEvents(streamATag, [badSigStreamZap])
    expect(useLiveStore.getState().streamZapTotal).toBe(0)

    signer.destroy()
  })

  it('#3 (NIP-57 SHOULD): accepts description-only (Minibits-style) receipts but keeps hash mismatch, rogue signer and bad signature rejected', () => {
    const recipientSk = generateSecretKey()
    const recipientPk = getPublicKey(recipientSk)
    const providerSk = generateSecretKey()
    const providerPk = getPublicKey(providerSk)
    const rogueSk = generateSecretKey()
    // Batch D: signed inner kind:9734 zap request (verifyEvent required).
    const zapReqEvent = finalizeEvent(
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
    )
    const zapReq = JSON.stringify(zapReqEvent)
    const goodHash = bytesToHex(sha256(new TextEncoder().encode(zapReq)))
    const mkReceipt = (bolt11: string, sk: Uint8Array) =>
      finalizeEvent(
        {
          kind: 9735,
          created_at: 1_750_000_005,
          tags: [
            ['p', recipientPk],
            ['bolt11', bolt11],
            ['description', zapReq],
          ],
          content: '',
        },
        sk,
      )
    const opts = { expectedRecipientPubkey: recipientPk, authorizedReceiptPubkey: providerPk }

    // Hash present + matches -> accepted
    const withHash = mkReceipt(encodeBolt11ForTests({ amountMsats: 21_000, descriptionHash: goodHash }), providerSk)
    expect(verifyZapReceiptEnvelope(withHash, opts)?.sats).toBe(21)

    // Hash present + WRONG -> still rejected (commitment must be honoured when made)
    const wrongHash = mkReceipt(encodeBolt11ForTests({ amountMsats: 21_000, descriptionHash: 'ab'.repeat(32) }), providerSk)
    expect(verifyZapReceiptEnvelope(wrongHash, opts)).toBeNull()

    // NO hash at all (Minibits: plain `d` tag) -> accepted, NIP-57 Appendix E says SHOULD
    const descriptionOnly = mkReceipt(encodeBolt11ForTests({ amountMsats: 21_000, description: '' }), providerSk)
    expect(verifyZapReceiptEnvelope(descriptionOnly, opts)?.sats).toBe(21)

    // ...but the signer binding is NOT relaxed: a rogue signer's description-only receipt is rejected
    const rogueDescriptionOnly = mkReceipt(encodeBolt11ForTests({ amountMsats: 21_000, description: '' }), rogueSk)
    expect(verifyZapReceiptEnvelope(rogueDescriptionOnly, opts)).toBeNull()

    // ...nor the event signature. Build a FRESH object (no nostr-tools `verifiedSymbol` memo
    // copied over by a spread), so the signature is actually re-verified.
    const badSig: Event = {
      id: descriptionOnly.id,
      pubkey: descriptionOnly.pubkey,
      created_at: descriptionOnly.created_at,
      kind: descriptionOnly.kind,
      tags: descriptionOnly.tags.map((t) => [...t]),
      content: descriptionOnly.content,
      sig: '0'.repeat(128),
    }
    expect(verifyEvent(badSig)).toBe(false)
    expect(verifyZapReceiptEnvelope(badSig, opts)).toBeNull()

    // ...nor the amount agreement between description and invoice
    const amountLiar = mkReceipt(encodeBolt11ForTests({ amountMsats: 99_000, description: '' }), providerSk)
    expect(verifyZapReceiptEnvelope(amountLiar, opts)).toBeNull()
  })

  it('L1 & L2: NWC tags request with expiration and rejects kind-23195 replies without matching #e or valid preimage', async () => {
    const walletSk = generateSecretKey()
    const walletPk = getPublicKey(walletSk)
    const secretHex = '44'.repeat(32)
    const clientPk = getPublicKey(hexToBytes(secretHex))
    const preimageBytes = new Uint8Array(32).fill(9)
    const preimageHex = bytesToHex(preimageBytes)
    const paymentHash = bytesToHex(sha256(preimageBytes))
    const invoice = encodeBolt11ForTests({ amountMsats: 21_000, paymentHash })
    const nwcUri = `nostr+walletconnect://${walletPk}?relay=${encodeURIComponent('wss://relay.damus.io')}&secret=${secretHex}`

    let capturedReq: Event | null = null
    let handler: ((ev: Event) => void) | null = null
    vi.spyOn(SimplePool.prototype, 'subscribeMany').mockImplementation((_relays, _filter, params) => {
      handler = (ev: Event) => void params.onevent?.(ev)
      return { close: vi.fn() } as unknown as ReturnType<SimplePool['subscribeMany']>
    })
    vi.spyOn(SimplePool.prototype, 'publish').mockImplementation((_relays, ev) => {
      capturedReq = ev
      return [Promise.resolve('ok')]
    })
    vi.spyOn(SimplePool.prototype, 'close').mockImplementation(() => {})

    const payPromise = payInvoiceWithNwc(nwcUri, invoice)
    await vi.waitFor(() => expect(capturedReq).not.toBeNull())
    expect(capturedReq!.tags.some((t) => t[0] === 'expiration')).toBe(true)

    // Unrelated #e tag response should be ignored; missing/mismatched preimage rejects cleanly
    const wrongETagResp = finalizeEvent(
      {
        kind: 23195,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['p', clientPk],
          ['e', 'a'.repeat(64)],
        ],
        content: await nip04.encrypt(secretHex, walletPk, JSON.stringify({ result: { preimage: preimageHex } })),
      },
      walletSk,
    )
    handler!(wrongETagResp)

    const validResp = finalizeEvent(
      {
        kind: 23195,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['p', clientPk],
          ['e', capturedReq!.id],
        ],
        content: await nip04.encrypt(secretHex, walletPk, JSON.stringify({ result: { preimage: preimageHex } })),
      },
      walletSk,
    )
    handler!(validResp)
    await expect(payPromise).resolves.toBe(preimageHex)
  })

  it('#4 & #5: Privacy mode / Data saver blocks BlossomBlobMedia HEAD probes, EmoteText imgs, and QuoteNoteModal imgs', () => {
    useSettingsStore.setState({ inlineMediaPlayback: false, mobileDataSaving: false })
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const blossomUrl = `https://blossom.primal.net/${'a'.repeat(64)}`
    const targetEvent = finalizeEvent(
      {
        kind: 1,
        created_at: 1_750_000_000,
        tags: [],
        content: 'Look https://example.com/quote-photo.jpg',
      },
      generateSecretKey(),
    )

    act(() => {
      root!.render(
        <MemoryRouter>
          <BlossomBlobMedia url={blossomUrl} display={blossomUrl} onOpenLightbox={() => {}} variant="note" />
          <EmoteText
            text="hi :party:"
            emojiMap={new Map([['party', 'https://emoji.example.com/party.webp']])}
          />
          <QuoteNoteModal target={targetEvent} onClose={() => {}} />
        </MemoryRouter>,
      )
    })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(document.body.querySelectorAll('img')).toHaveLength(0)
    expect(document.body.textContent).toContain('Load media (blossom.primal.net — reveals IP)')
    expect(document.body.textContent).toContain(':party:')
    expect(document.body.textContent).toContain('Load image (example.com — reveals IP)')
  })

  it('#16: DM nevent cards skip sender relay hints automatically and only probe them on explicit retry', async () => {
    const querySpy = vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    const targetId = '9'.repeat(64)
    const nevent = nip19.neventEncode({ id: targetId, relays: ['wss://hint.evil.example'] })

    await fetchQuotedEventOnce(targetId, nevent, { allowRelayHints: false })
    expect(querySpy).toHaveBeenCalledTimes(1)
    expect(querySpy.mock.calls[0][0]).not.toContain('wss://hint.evil.example')

    // Explicit click-to-retry with hints is NOT blocked by the prior hint-free miss cooldown
    await fetchQuotedEventOnce(targetId, nevent, { allowRelayHints: true })
    expect(querySpy).toHaveBeenCalledTimes(2)
    expect(querySpy.mock.calls[1][0]).toContain('wss://hint.evil.example')

    querySpy.mockClear()
    clearQuotedEventFetchCacheForTests()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root!.render(
        <MemoryRouter>
          <ChatQuotedNoteCard eventId={targetId} bech32={nevent} allowRelayHints={false} />
        </MemoryRouter>,
      )
      await Promise.resolve()
    })
    expect(querySpy).toHaveBeenCalledTimes(1)
    expect(querySpy.mock.calls[0][0]).not.toContain('wss://hint.evil.example')
    expect(container.textContent).toContain('Try relay hint (hint.evil.example')
  })

  it('L5: rejects out-of-range rumor timestamps during unwrap and guards formatChatDayLabel against RangeError', async () => {
    expect(formatChatDayLabel(Number.MAX_SAFE_INTEGER)).toBe('Unknown date')
    expect(formatChatDayLabel(Number.NaN)).toBe('Unknown date')

    const aliceSk = generateSecretKey()
    const bobSk = generateSecretKey()
    const bobPk = getPublicKey(bobSk)
    const aliceSigner = new LocalKeySigner(aliceSk)
    const bobSigner = new LocalKeySigner(bobSk)

    const badRumor = {
      kind: KIND_DM_RUMOR,
      pubkey: aliceSigner.pubkey,
      created_at: 999_999_999_999,
      tags: [['p', bobPk]],
      content: 'crash date formatter',
    }
    const rumorId = getEventHash(badRumor)
    const sealPayload = JSON.stringify({ ...badRumor, id: rumorId })
    const sealKey = nip44.v2.utils.getConversationKey(aliceSk, bobPk)
    const seal = finalizeEvent(
      {
        kind: KIND_SEAL,
        created_at: 1_750_000_000,
        tags: [],
        content: nip44.v2.encrypt(sealPayload, sealKey),
      },
      aliceSk,
    )
    const ephSk = generateSecretKey()
    const wrapKey = nip44.v2.utils.getConversationKey(ephSk, bobPk)
    const wrap = finalizeEvent(
      {
        kind: KIND_GIFT_WRAP,
        created_at: 1_750_000_000,
        tags: [['p', bobPk]],
        content: nip44.v2.encrypt(JSON.stringify(seal), wrapKey),
      },
      ephSk,
    )

    const unwrapped = await unwrapGiftWrapPayload(wrap, bobSigner)
    expect(unwrapped).toBeNull()

    aliceSigner.destroy()
    bobSigner.destroy()
  })
})
