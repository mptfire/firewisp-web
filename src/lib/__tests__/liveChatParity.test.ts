import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { resetBlockHeightCacheForTests } from '../blockClock'
import { startLiveStreamSubscription } from '../nostr/liveStreamSub'
import { FireWispPool, nostrPool, type RelaySubscribeFn } from '../nostr/pool'
import { LocalKeySigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useLiveStore } from '../store/useLiveStore'
import { useSettingsStore } from '../store/useSettingsStore'

function signZap(
  skRelay: Uint8Array,
  senderPk: string,
  hostPk: string,
  aTag: string,
  sats: number,
  comment: string,
  createdAt = 1_700_000_000,
  overrideDescAmountMsats?: number,
): Event {
  const amountMsats = overrideDescAmountMsats ?? sats * 1000
  return finalizeEvent(
    {
      kind: 9735,
      created_at: createdAt,
      tags: [
        ['p', hostPk],
        ['P', senderPk],
        ['a', aTag],
        ['bolt11', `lnbc${sats * 10}n1p3mock`],
        [
          'description',
          JSON.stringify({
            pubkey: senderPk,
            content: comment,
            tags: [
              ['amount', String(amountMsats)],
              ['p', hostPk],
              ['a', aTag],
            ],
          }),
        ],
      ],
      content: '',
    },
    skRelay,
  )
}

describe('live stream zap ingestion and relay capacity', () => {
  beforeEach(() => {
    useLiveStore.setState({
      focusedChatATag: null,
      currentChatMessages: [],
      streamZapTotal: 0,
      streamZappers: {},
      miniPlayer: null,
      miniChatMessages: [],
    })
  })

  it('ingestLiveZapEvents appends verified stream zaps to focused + mini chat, dedupes duplicates, and drops mismatched amounts', () => {
    const skRelay = generateSecretKey()
    const hostPk = getPublicKey(generateSecretKey())
    const senderPk = getPublicKey(generateSecretKey())
    const aTag = `30311:${hostPk}:stream-1`

    useLiveStore.setState({
      focusedChatATag: aTag,
      miniPlayer: {
        aTag,
        naddr: 'naddr1test',
        streamUrl: 'https://cdn.example.com/live.m3u8',
        title: 'Live Test',
        hostName: 'Host',
        isLive: true,
      },
    })

    const validZap = signZap(skRelay, senderPk, hostPk, aTag, 21, 'gamestr', 2_000)
    const bogusZap = signZap(skRelay, senderPk, hostPk, aTag, 21, 'tampered', 2_100, 9_999_000)

    useLiveStore.getState().ingestLiveZapEvents(aTag, [validZap, bogusZap, validZap])

    const state = useLiveStore.getState()
    expect(state.streamZapTotal).toBe(21)
    expect(state.streamZappers[senderPk]).toMatchObject({
      pubkey: senderPk,
      totalSats: 21,
      zapCount: 1,
    })
    expect(state.currentChatMessages).toHaveLength(1)
    expect(state.currentChatMessages[0]).toMatchObject({
      id: `zap-${validZap.id}`,
      senderPubkey: senderPk,
      content: 'gamestr',
      isZapAnnouncement: true,
      zapAmountSats: 21,
    })
    expect(state.miniChatMessages).toHaveLength(1)
    expect(state.miniChatMessages[0].id).toBe(`zap-${validZap.id}`)

    // Re-ingesting the same zap ID does not double-count totals
    useLiveStore.getState().ingestLiveZapEvents(aTag, [validZap])
    expect(useLiveStore.getState().streamZapTotal).toBe(21)
    expect(useLiveStore.getState().currentChatMessages).toHaveLength(1)
  })

  it('startLiveStreamSubscription preserves up to 8 stream relays instead of truncating at 6', () => {
    const seenUrls = new Set<string>()
    const mockSub: RelaySubscribeFn = async (url) => {
      seenUrls.add(url)
      return { close: vi.fn() }
    }
    const pool = new FireWispPool({ subscribeRelayImpl: mockSub })
    const hostPk = getPublicKey(generateSecretKey())
    const relays = [
      'wss://r1.example.com',
      'wss://r2.example.com',
      'wss://r3.example.com',
      'wss://r4.example.com',
      'wss://r5.example.com',
      'wss://r6.example.com',
      'wss://r7.example.com',
      'wss://r8.example.com',
      'wss://r9.example.com',
    ]

    const sub = startLiveStreamSubscription({
      streamCoord: `30311:${hostPk}:d1`,
      hostPubkey: hostPk,
      dTag: 'd1',
      streamRelays: relays,
      onActivityUpdate: vi.fn(),
      onChatOrZapBatch: vi.fn(),
      registerLivenessDomain: () => () => {},
      notifyRelayDrop: vi.fn(),
      pool,
    })

    expect(seenUrls.size).toBe(8)
    expect(seenUrls.has('wss://r7.example.com')).toBe(true)
    expect(seenUrls.has('wss://r8.example.com')).toBe(true)
    expect(seenUrls.has('wss://r9.example.com')).toBe(false)
    sub.close()
  })
})

describe('sendChatMessage blockheight stamping', () => {
  beforeEach(() => {
    resetBlockHeightCacheForTests()
    useSettingsStore.setState({ blockHeightTagEnabled: true })
    useLiveStore.setState({
      focusedChatATag: null,
      activeChatRelays: [],
      currentChatMessages: [],
      miniPlayer: null,
      miniChatRelays: [],
      miniChatMessages: [],
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    resetBlockHeightCacheForTests()
    useAuthStore.setState({ signer: null, pubkey: null, method: null })
    useSettingsStore.setState({ blockHeightTagEnabled: true })
  })

  it('attaches blockheight tag and populates blockHeight on focused and mini chat when enabled', async () => {
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)
    const hostPk = getPublicKey(generateSecretKey())
    const dTag = 'stream-bh'
    const aTag = `30311:${hostPk}:${dTag}`

    useAuthStore.setState({ signer, pubkey: signer.pubkey, method: 'local' })
    useLiveStore.setState({
      focusedChatATag: aTag,
      activeChatRelays: ['wss://relay.firewisp.de'],
      miniPlayer: {
        aTag,
        naddr: 'naddr1test',
        streamUrl: 'https://cdn.example.com/live.m3u8',
        title: 'Live Test',
        hostName: 'Host',
        isLive: true,
      },
      miniChatRelays: ['wss://relay.firewisp.de'],
    })

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () => '978400\n',
      }),
    )
    const publishSpy = vi
      .spyOn(nostrPool, 'publish')
      .mockResolvedValue([{ ok: true, relay: 'wss://relay.firewisp.de' }])

    await useLiveStore.getState().sendChatMessage(hostPk, dTag, 'gm timechain')

    expect(publishSpy).toHaveBeenCalledTimes(1)
    const publishedEvent = publishSpy.mock.calls[0][1]
    expect(publishedEvent.kind).toBe(1311)
    expect(publishedEvent.tags).toContainEqual(['blockheight', '978400'])

    const state = useLiveStore.getState()
    expect(state.currentChatMessages).toHaveLength(1)
    expect(state.currentChatMessages[0].blockHeight).toBe(978400)
    expect(state.miniChatMessages).toHaveLength(1)
    expect(state.miniChatMessages[0].blockHeight).toBe(978400)
  })

  it('omits blockheight tag and sets blockHeight to null when disabled', async () => {
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)
    const hostPk = getPublicKey(generateSecretKey())
    const dTag = 'stream-nobh'
    const aTag = `30311:${hostPk}:${dTag}`

    useSettingsStore.setState({ blockHeightTagEnabled: false })
    useAuthStore.setState({ signer, pubkey: signer.pubkey, method: 'local' })
    useLiveStore.setState({
      focusedChatATag: aTag,
      activeChatRelays: ['wss://relay.firewisp.de'],
      miniPlayer: {
        aTag,
        naddr: 'naddr1test',
        streamUrl: 'https://cdn.example.com/live.m3u8',
        title: 'Live Test',
        hostName: 'Host',
        isLive: true,
      },
      miniChatRelays: ['wss://relay.firewisp.de'],
    })

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => '978400\n',
    })
    vi.stubGlobal('fetch', fetchMock)
    const publishSpy = vi
      .spyOn(nostrPool, 'publish')
      .mockResolvedValue([{ ok: true, relay: 'wss://relay.firewisp.de' }])

    await useLiveStore.getState().sendChatMessage(hostPk, dTag, 'plain chat')

    expect(fetchMock).not.toHaveBeenCalled()
    expect(publishSpy).toHaveBeenCalledTimes(1)
    const publishedEvent = publishSpy.mock.calls[0][1]
    expect(publishedEvent.tags.some((t) => t[0]?.toLowerCase() === 'blockheight')).toBe(false)

    const state = useLiveStore.getState()
    expect(state.currentChatMessages).toHaveLength(1)
    expect(state.currentChatMessages[0].blockHeight).toBeNull()
    expect(state.miniChatMessages).toHaveLength(1)
    expect(state.miniChatMessages[0].blockHeight).toBeNull()
  })
})
