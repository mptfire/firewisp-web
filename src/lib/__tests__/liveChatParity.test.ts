import { beforeEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { startLiveStreamSubscription } from '../nostr/liveStreamSub'
import { FireWispPool, type RelaySubscribeFn } from '../nostr/pool'
import { useLiveStore } from '../store/useLiveStore'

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
