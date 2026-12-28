import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as nip19 from 'nostr-tools/nip19'
import type { Filter } from 'nostr-tools/filter'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { bytesToHex } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import { extractZapReceiptBlockHeight, resetBlockHeightCacheForTests } from '../blockClock'
import { FIREWISP_RELAY } from '../constants'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'
import { mergeLiveChatRelays, startLiveStreamSubscription } from '../nostr/liveStreamSub'
import {
  applyMentionInsertion,
  detectMentionTrigger,
  extractMentionPubkeysFromContent,
  rankMentionCandidates,
} from '../nostr/mentions'
import { LIVE_DISCOVERY_RELAYS } from '../nostr/nip53'
import { requestZapInvoice } from '../nostr/nip57'
import { FireWispPool, type RelaySubscribeFn } from '../nostr/pool'
import { buildProfileReceivedAndSentZaps } from '../nostr/profileView'
import { LocalKeySigner } from '../nostr/signer'
import { fetchGlobalTrendingEvents } from '../nostr/trending'
import { parseLiveZapReceipt } from '../nostr/zapsFeed'
import { selectNip45CountRelays } from '../store/useLiveStore'
import { useSettingsStore } from '../store/useSettingsStore'

describe('Wave 1 roadmap features', () => {
  beforeEach(() => {
    resetBlockHeightCacheForTests()
    useSettingsStore.setState({ blockHeightTagEnabled: true, strictRelayOnly: false })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    resetBlockHeightCacheForTests()
    useSettingsStore.setState({ blockHeightTagEnabled: true, strictRelayOnly: false })
  })

  it('stamps blockheight onto signed kind-9734 zap requests when enabled and omits when disabled', async () => {
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)
    const recipient = getPublicKey(generateSecretKey())

    let capturedUrls: string[] = []
    const mockFetch: typeof fetch = vi.fn(async (input) => {
      const url = String(input)
      capturedUrls.push(url)
      if (url.includes('/.well-known/lnurlp/')) {
        return {
          ok: true,
          json: async () => ({
            callback: 'https://wallet.example.com/lnurlp/cb',
            minSendable: 1000,
            maxSendable: 100_000_000,
            allowsNostr: true,
          }),
        } as Response
      }
      const nostrParam = new URL(url).searchParams.get('nostr') || ''
      const descriptionHash = bytesToHex(sha256(new TextEncoder().encode(nostrParam)))
      return {
        ok: true,
        json: async () => ({
          pr: encodeBolt11ForTests({ amountMsats: 21_000, descriptionHash }),
        }),
      } as Response
    })

    await requestZapInvoice({
      lud16: 'alice@example.com',
      amountSats: 21,
      recipientPubkey: recipient,
      relays: ['wss://relay.firewisp.de'],
      signer,
      fetchImpl: mockFetch,
      blockHeight: 978241,
    })

    const cbUrl1 = new URL(capturedUrls[1])
    const nostrParam1 = JSON.parse(cbUrl1.searchParams.get('nostr') || '{}') as {
      kind: number
      tags: string[][]
    }
    expect(nostrParam1.kind).toBe(9734)
    expect(nostrParam1.tags).toContainEqual(['blockheight', '978241'])

    capturedUrls = []
    await requestZapInvoice({
      lud16: 'alice@example.com',
      amountSats: 21,
      recipientPubkey: recipient,
      relays: ['wss://relay.firewisp.de'],
      signer,
      fetchImpl: mockFetch,
      blockHeight: null,
    })

    const cbUrl2 = new URL(capturedUrls[1])
    const nostrParam2 = JSON.parse(cbUrl2.searchParams.get('nostr') || '{}') as {
      kind: number
      tags: string[][]
    }
    expect(nostrParam2.tags.some((t) => t[0] === 'blockheight')).toBe(false)
  })

  it('extracts blockheight from kind-9735 description tags and propagates across live/profile zaps', () => {
    const relaySk = generateSecretKey()
    const senderSk = generateSecretKey()
    const senderPk = getPublicKey(senderSk)
    const recipientPk = getPublicKey(generateSecretKey())
    const now = Math.floor(Date.now() / 1000)

    // Batch D: inner kind:9734 zap request must be a validly signed event (verifyEvent required).
    const validDesc = JSON.stringify(
      finalizeEvent(
        {
          kind: 9734,
          created_at: now - 31,
          content: 'stacking blocks',
          tags: [
            ['amount', '21000'],
            ['p', recipientPk],
            ['blockheight', '978241'],
          ],
        },
        senderSk,
      ),
    )
    const validZap = finalizeEvent(
      {
        kind: 9735,
        created_at: now - 30,
        tags: [
          ['p', recipientPk],
          ['P', senderPk],
          [
            'bolt11',
            encodeBolt11ForTests({
              amountMsats: 21_000,
              descriptionHash: bytesToHex(sha256(new TextEncoder().encode(validDesc))),
            }),
          ],
          ['description', validDesc],
        ],
        content: '',
      },
      relaySk,
    )

    const invalidHeightZap = finalizeEvent(
      {
        kind: 9735,
        created_at: now - 20,
        tags: [
          ['p', recipientPk],
          ['bolt11', encodeBolt11ForTests({ amountMsats: 21_000 })],
          [
            'description',
            JSON.stringify({
              pubkey: senderPk,
              content: 'bad height',
              tags: [
                ['amount', '21000'],
                ['blockheight', 'not-a-block'],
              ],
            }),
          ],
        ],
        content: '',
      },
      relaySk,
    )

    expect(extractZapReceiptBlockHeight(validZap)).toBe(978241)
    expect(extractZapReceiptBlockHeight(invalidHeightZap)).toBeNull()

    const embeddedPreferredZap = finalizeEvent(
      {
        kind: 9735,
        created_at: now - 10,
        tags: [
          ['p', recipientPk],
          ['bolt11', encodeBolt11ForTests({ amountMsats: 21_000 })],
          ['blockheight', '978999'],
          [
            'description',
            JSON.stringify({
              pubkey: senderPk,
              content: 'embedded wins',
              tags: [['blockheight', '978241']],
            }),
          ],
        ],
        content: '',
      },
      relaySk,
    )
    const outerFallbackZap = finalizeEvent(
      {
        kind: 9735,
        created_at: now - 5,
        tags: [
          ['p', recipientPk],
          ['bolt11', encodeBolt11ForTests({ amountMsats: 21_000 })],
          ['blockheight', '978500'],
          [
            'description',
            JSON.stringify({
              pubkey: senderPk,
              content: 'no embedded height',
              tags: [['amount', '21000']],
            }),
          ],
        ],
        content: '',
      },
      relaySk,
    )
    expect(extractZapReceiptBlockHeight(embeddedPreferredZap)).toBe(978241)
    expect(extractZapReceiptBlockHeight(outerFallbackZap)).toBe(978500)

    const liveItem = parseLiveZapReceipt(validZap, now)
    expect(liveItem?.blockHeight).toBe(978241)

    const profileZaps = buildProfileReceivedAndSentZaps([validZap], [validZap], recipientPk)
    expect(profileZaps.received[0]?.blockHeight).toBe(978241)
  })

  it('skips external trending cache and NIP-45 relays when strictRelayOnly is enabled', async () => {
    const bundle = await fetchGlobalTrendingEvents(500, { strictRelayOnly: true })
    expect(bundle).toEqual({
      hotNotes: [],
      trending24hNotes: [],
      profiles: [],
      zaps: [],
    })

    expect(selectNip45CountRelays(true)).not.toContain('wss://relay.primal.net')
    expect(selectNip45CountRelays(true)).toContain('wss://relay.damus.io')
    expect(selectNip45CountRelays(false)).toContain('wss://relay.primal.net')
  })

  it('merges live chat relays without host NIP-65 crowding and subscribes to #e zaps for stream activity', () => {
    const manyHostRelays = Array.from({ length: 10 }, (_, i) => `wss://host-${i + 1}.example.com`)
    const merged = mergeLiveChatRelays({
      firewispRelay: FIREWISP_RELAY,
      naddrRelays: ['wss://hint.example.com'],
      hostRelays: manyHostRelays,
      discoveryRelays: LIVE_DISCOVERY_RELAYS,
      userReadRelays: ['wss://user-read.example.com'],
    })

    expect(merged).toContain(FIREWISP_RELAY)
    for (const r of LIVE_DISCOVERY_RELAYS) {
      expect(merged).toContain(r)
    }
    expect(merged).toContain('wss://user-read.example.com')
    expect(merged).toContain('wss://host-1.example.com')
    expect(merged).toContain('wss://host-4.example.com')
    expect(merged).not.toContain('wss://host-5.example.com')

    const seenFilters: Filter[] = []
    const mockSub: RelaySubscribeFn = async (_url, filters) => {
      for (const f of Array.isArray(filters) ? filters : [filters]) {
        seenFilters.push(f)
      }
      return { close: vi.fn() }
    }
    const pool = new FireWispPool({ subscribeRelayImpl: mockSub })
    const hostPk = getPublicKey(generateSecretKey())
    const activityId = 'b'.repeat(64)

    const handle = startLiveStreamSubscription({
      streamCoord: `30311:${hostPk}:show`,
      hostPubkey: hostPk,
      dTag: 'show',
      streamRelays: ['wss://relay.firewisp.de'],
      activityEventId: activityId,
      onActivityUpdate: vi.fn(),
      onChatOrZapBatch: vi.fn(),
      registerLivenessDomain: () => () => {},
      notifyRelayDrop: vi.fn(),
      pool,
    })

    expect(
      seenFilters.some(
        (f) => Array.isArray(f.kinds) && f.kinds.includes(9735) && Array.isArray(f['#e']) && f['#e'][0] === activityId,
      ),
    ).toBe(true)
    handle.close()
  })

  it('detects @ mention triggers cleanly, ranks Host > Chatter > Follow > Cached, and extracts nprofile p-tags', () => {
    expect(detectMentionTrigger('@al', 3)).toEqual({ startIndex: 0, endIndex: 3, query: 'al' })
    expect(detectMentionTrigger('gm @', 4)).toEqual({ startIndex: 3, endIndex: 4, query: '' })
    expect(detectMentionTrigger('email alice@example.com', 23)).toBeNull()

    const hostPk = '1'.repeat(64)
    const chatterPk = '2'.repeat(64)
    const followPk = '3'.repeat(64)
    const cachedPk = '4'.repeat(64)

    const ranked = rankMentionCandidates({
      query: 'al',
      hostPubkey: hostPk,
      chatterPubkeys: [chatterPk],
      followPubkeys: [followPk],
      profiles: {
        [cachedPk]: { display_name: 'Alice Cached', name: 'alicecached' },
        [followPk]: { display_name: 'Alice Follow', name: 'alicefollow' },
        [chatterPk]: { display_name: 'Alice Chatter', name: 'alicechat' },
        [hostPk]: { display_name: 'Alice Host', name: 'alicehost' },
      },
    })

    expect(ranked.map((r) => r.pubkey)).toEqual([hostPk, chatterPk, followPk, cachedPk])
    expect(ranked.map((r) => r.badge)).toEqual(['Host', 'Chatter', 'Following', undefined])

    const inserted = applyMentionInsertion('gm @al how are you?', 3, 6, hostPk, [
      'wss://relay.firewisp.de',
    ])
    expect(inserted.text).toBe(`gm nostr:${inserted.bech32}  how are you?`)
    expect(extractMentionPubkeysFromContent(inserted.text)).toEqual([hostPk])

    const npub = nip19.npubEncode(followPk)
    expect(extractMentionPubkeysFromContent(`hi nostr:${npub}`)).toEqual([followPk])
  })
})
