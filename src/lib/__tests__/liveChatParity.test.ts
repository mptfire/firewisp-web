import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as nip19 from 'nostr-tools/nip19'
import type { Filter } from 'nostr-tools/filter'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { bytesToHex } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import { resetBlockHeightCacheForTests } from '../blockClock'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'
import { classifyMediaUrl, parseNoteContent, withVideoPreviewFragment } from '../nostr/content'
import {
  clearQuotedEventFetchCacheForTests,
  fetchQuotedEventOnce,
} from '../../components/ChatQuotedNoteCard'
import {
  clearBlossomProbeCacheForTests,
  probeBlossomMediaKind,
} from '../../components/BlossomBlobMedia'
import { startLiveStreamSubscription } from '../nostr/liveStreamSub'
import { FireWispPool, nostrPool, type RelaySubscribeFn } from '../nostr/pool'
import { LocalKeySigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { filterUnmutedStreamZappers, useLiveStore } from '../store/useLiveStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

function signZap(
  skRelay: Uint8Array,
  senderSk: Uint8Array,
  hostPk: string,
  aTag: string,
  sats: number,
  comment: string,
  createdAt = 1_700_000_000,
  overrideDescAmountMsats?: number,
): Event {
  const senderPk = getPublicKey(senderSk)
  const amountMsats = overrideDescAmountMsats ?? sats * 1000
  // Batch D: the inner kind:9734 zap request is a signed event (verifyEvent required).
  const descJson = JSON.stringify(
    finalizeEvent(
      {
        kind: 9734,
        created_at: createdAt,
        content: comment,
        tags: [
          ['amount', String(amountMsats)],
          ['p', hostPk],
          ['a', aTag],
        ],
      },
      senderSk,
    ),
  )
  const descHash = bytesToHex(sha256(new TextEncoder().encode(descJson)))
  return finalizeEvent(
    {
      kind: 9735,
      created_at: createdAt,
      tags: [
        ['p', hostPk],
        ['P', senderPk],
        ['a', aTag],
        ['bolt11', encodeBolt11ForTests({ amountMsats: sats * 1000, descriptionHash: descHash })],
        ['description', descJson],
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
      miniPlayers: [],
      miniChatByATag: {},
      miniChatRelaysByATag: {},
      audioOwner: 'main',
      lastMiniAudioATag: null,
    })
  })

  it('ingestLiveZapEvents appends verified stream zaps to focused + mini chat, dedupes duplicates, and drops mismatched amounts', () => {
    const skRelay = generateSecretKey()
    const hostPk = getPublicKey(generateSecretKey())
    const senderSk = generateSecretKey()
    const senderPk = getPublicKey(senderSk)
    const aTag = `30311:${hostPk}:stream-1`

    useLiveStore.setState({
      focusedChatATag: aTag,
      miniPlayers: [
        {
          aTag,
          naddr: 'naddr1test',
          streamUrl: 'https://cdn.example.com/live.m3u8',
          title: 'Live Test',
          hostName: 'Host',
          isLive: true,
        },
      ],
    })

    const validZap = signZap(skRelay, senderSk, hostPk, aTag, 21, 'gamestr', 2_000)
    const bogusZap = signZap(skRelay, senderSk, hostPk, aTag, 21, 'tampered', 2_100, 9_999_000)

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
    expect(state.miniChatByATag[aTag]).toHaveLength(1)
    expect(state.miniChatByATag[aTag][0].id).toBe(`zap-${validZap.id}`)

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
      miniPlayers: [],
      miniChatRelaysByATag: {},
      miniChatByATag: {},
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
      miniPlayers: [
        {
          aTag,
          naddr: 'naddr1test',
          streamUrl: 'https://cdn.example.com/live.m3u8',
          title: 'Live Test',
          hostName: 'Host',
          isLive: true,
        },
      ],
      miniChatRelaysByATag: { [aTag]: ['wss://relay.firewisp.de'] },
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
    expect(state.miniChatByATag[aTag]).toHaveLength(1)
    expect(state.miniChatByATag[aTag][0].blockHeight).toBe(978400)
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
      miniPlayers: [
        {
          aTag,
          naddr: 'naddr1test',
          streamUrl: 'https://cdn.example.com/live.m3u8',
          title: 'Live Test',
          hostName: 'Host',
          isLive: true,
        },
      ],
      miniChatRelaysByATag: { [aTag]: ['wss://relay.firewisp.de'] },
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
    expect(state.miniChatByATag[aTag]).toHaveLength(1)
    expect(state.miniChatByATag[aTag][0].blockHeight).toBeNull()
  })
})

describe('live chat mute handling, Top Zappers filtering, and dynamic #e zap sync', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    useSettingsStore.setState({ mutedPubkeys: [], privateMutedPubkeys: [] })
    useNostrStore.setState({
      confirmedDeletedIds: {},
      pendingEventDeletions: {},
      addressDeletions: {},
    })
  })

  it('subscribeFocusedChat dynamically attaches and rotates #e kind-9735 subscription when activeActivity eventId arrives or changes', async () => {
    const subCalls: Array<{ filter: Filter; close: ReturnType<typeof vi.fn>; onEvent?: (ev: Event) => void }> = []
    vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((_relays, filter, handlers) => {
      const closeSpy = vi.fn()
      const singleFilter = Array.isArray(filter) ? filter[0] : filter
      subCalls.push({
        filter: singleFilter,
        close: closeSpy,
        onEvent: (ev) => handlers.onevent?.(ev as never),
      })
      return { close: closeSpy }
    })

    const relaySk = generateSecretKey()
    const hostPk = getPublicKey(generateSecretKey())
    const senderSk2 = generateSecretKey()
    const senderPk = getPublicKey(senderSk2)
    const dTag = 'cold-load-stream'
    const aTag = `30311:${hostPk}:${dTag}`
    const evId1 = '1'.repeat(64)
    const evId2 = '2'.repeat(64)

    useLiveStore.setState({
      activeATag: aTag,
      activeActivity: null,
      liveStreams: {},
    })

    const unsub = useLiveStore.getState().subscribeFocusedChat(hostPk, dTag, ['wss://relay.firewisp.de'], 'Test')
    // Wait for initial relayListEvs query microtask to settle
    await new Promise((r) => setTimeout(r, 0))

    // Initially only kind:30311 + #a [1311, 9735] exist
    expect(subCalls.length).toBe(2)

    // Simulate subscribeActiveStream resolving activeActivity late
    useLiveStore.setState({
      activeActivity: {
        eventId: evId1,
        dTag,
        hostPubkey: hostPk,
        participants: [],
        relayHints: ['wss://relay.firewisp.de'],
        createdAt: 1_750_000_000,
      },
    })

    expect(subCalls.length).toBe(3)
    expect(subCalls[2].filter).toMatchObject({ kinds: [9735], '#e': [evId1] })

    // Verify receipts arriving via dynamic #e sub ingest into streamZapTotal + chat
    const zap1 = signZap(relaySk, senderSk2, hostPk, aTag, 42, 'late #e zap', 2_500)
    subCalls[2].onEvent?.(zap1)
    expect(useLiveStore.getState().streamZapTotal).toBe(42)

    // Rotate to newer kind:30311 eventId closes previous #e sub and opens new one
    useLiveStore.setState({
      activeActivity: {
        eventId: evId2,
        dTag,
        hostPubkey: hostPk,
        participants: [],
        relayHints: ['wss://relay.firewisp.de'],
        createdAt: 1_750_000_060,
      },
    })

    expect(subCalls[2].close).toHaveBeenCalledTimes(1)
    expect(subCalls.length).toBe(4)
    expect(subCalls[3].filter).toMatchObject({ kinds: [9735], '#e': [evId2] })

    unsub()
    expect(subCalls[3].close).toHaveBeenCalledTimes(1)
  })

  it('filterUnmutedStreamZappers excludes muted pubkeys case-insensitively and recalculates totalSats', () => {
    const pk1 = getPublicKey(generateSecretKey())
    const pk2 = getPublicKey(generateSecretKey())
    const zappers = {
      [pk1]: { pubkey: pk1, totalSats: 121, zapCount: 2, lastZapAt: 100 },
      [pk2]: { pubkey: pk2, totalSats: 69, zapCount: 1, lastZapAt: 120 },
    }

    const filtered = filterUnmutedStreamZappers(zappers, [pk2.toUpperCase()])
    expect(filtered.totalSats).toBe(121)
    expect(Object.keys(filtered.zappers)).toEqual([pk1])
  })

  it('ingestLiveZapEvents retains muted-sender zaps in raw chat state for UI toggle/unmute recovery while still dropping deleted events', () => {
    const skRelay = generateSecretKey()
    const hostPk = getPublicKey(generateSecretKey())
    const mutedSenderSk = generateSecretKey()
    const mutedSenderPk = getPublicKey(mutedSenderSk)
    const aTag = `30311:${hostPk}:stream-mute`

    useSettingsStore.setState({ mutedPubkeys: [mutedSenderPk] })
    useLiveStore.setState({
      focusedChatATag: aTag,
      currentChatMessages: [],
      streamZapTotal: 0,
      streamZappers: {},
      miniPlayers: [],
      miniChatByATag: {},
    })

    const mutedZap = signZap(skRelay, mutedSenderSk, hostPk, aTag, 50, 'hello', 3_000)
    const deletedZap = signZap(skRelay, mutedSenderSk, hostPk, aTag, 25, 'deleted', 3_100)
    useNostrStore.setState({ confirmedDeletedIds: { [deletedZap.id]: true } })

    useLiveStore.getState().ingestLiveZapEvents(aTag, [mutedZap, deletedZap])

    const state = useLiveStore.getState()
    expect(state.currentChatMessages).toHaveLength(1)
    expect(state.currentChatMessages[0].id).toBe(`zap-${mutedZap.id}`)
    // Top Zappers card / LiveStreamPage header scrub muted accounts at display time
    expect(filterUnmutedStreamZappers(state.streamZappers, [mutedSenderPk]).totalSats).toBe(0)
  })
})

describe('Live chat & note #fragment media parsing', () => {
  it('classifies media URLs carrying #fragment suffixes and avoids double #t=0.001 fragments', () => {
    const nostrBuildVideo =
      'https://video.nostr.build/b5ccad848f54d80f45c42f7c55df27d6e7eb18d974b71d8cdb54fdba11e15e6d.mp4#t=0.001'
    const imgWithFrag = 'https://example.com/photo.jpg#preview'
    const audioWithFrag = 'https://example.com/song.mp3#t=10'
    const plainVideo = 'https://example.com/clip.mp4'

    expect(classifyMediaUrl(nostrBuildVideo)).toBe('video')
    expect(classifyMediaUrl(imgWithFrag)).toBe('image')
    expect(classifyMediaUrl(audioWithFrag)).toBe('audio')

    const parsed = parseNoteContent({
      content: `Check this clip ${nostrBuildVideo}`,
      tags: [],
    })
    expect(parsed.media).toHaveLength(1)
    expect(parsed.media[0]).toMatchObject({
      url: nostrBuildVideo,
      kind: 'video',
    })
    expect(parsed.segments.some((s) => s.type === 'link')).toBe(false)

    expect(withVideoPreviewFragment(nostrBuildVideo)).toBe(nostrBuildVideo)
    expect(withVideoPreviewFragment(plainVideo)).toBe(`${plainVideo}#t=0.001`)
  })

  it('matches extensionless Blossom URLs across mirrors via imeta x hash, handles #t=0.001 and .m3u8, and defaults kind 21/22 to video', () => {
    const hashVideo = '1'.repeat(64)
    const mirrorVideoUrl = `https://blossom.primal.net/${hashVideo}`
    const imetaVideoUrl = `https://cdn.nostr.build/${hashVideo}`
    const parsedVideo = parseNoteContent({
      kind: 1,
      content: `Mirror clip ${mirrorVideoUrl}`,
      tags: [['imeta', `url ${imetaVideoUrl}`, `x ${hashVideo}`, 'm video/mp4']],
    })
    expect(parsedVideo.media).toHaveLength(1)
    expect(parsedVideo.media[0]).toMatchObject({ url: mirrorVideoUrl, kind: 'video' })

    const hashImg = '2'.repeat(64)
    const mirrorImgUrl = `https://blossom.firewisp.de/${hashImg}`
    const parsedImg = parseNoteContent({
      kind: 1,
      content: `Mirror photo ${mirrorImgUrl}`,
      tags: [['imeta', `url https://cdn.nostr.build/${hashImg}`, `x ${hashImg}`, 'm image/webp']],
    })
    expect(parsedImg.media).toHaveLength(1)
    expect(parsedImg.media[0]).toMatchObject({ url: mirrorImgUrl, kind: 'image' })

    const fragVideoUrl = 'https://video.nostr.build/clip.mp4'
    const parsedFrag = parseNoteContent({
      kind: 1,
      content: `Clip ${fragVideoUrl}#t=0.001`,
      tags: [['imeta', `url ${fragVideoUrl}`, 'alt Demo clip', 'm video/mp4']],
    })
    expect(parsedFrag.media).toHaveLength(1)
    expect(parsedFrag.media[0]).toMatchObject({
      url: `${fragVideoUrl}#t=0.001`,
      kind: 'video',
      alt: 'Demo clip',
    })

    expect(classifyMediaUrl('https://stream.example.com/live/index.m3u8')).toBe('video')

    const parsedKind21 = parseNoteContent({
      kind: 21,
      content: '',
      tags: [['imeta', `url https://blossom.primal.net/${'3'.repeat(64)}`]],
    })
    expect(parsedKind21.media).toHaveLength(1)
    expect(parsedKind21.media[0].kind).toBe('video')

    const parsedKind22 = parseNoteContent({
      kind: 22,
      content: '',
      tags: [['url', `https://blossom.primal.net/${'4'.repeat(64)}`]],
    })
    expect(parsedKind22.media).toHaveLength(1)
    expect(parsedKind22.media[0].kind).toBe('video')
  })

  it('probes extensionless Blossom URLs via BUD-01 HEAD Content-Type and falls back cleanly', async () => {
    clearBlossomProbeCacheForTests()

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input)
      if (u.endsWith('/vid')) {
        return new Response(null, { status: 200, headers: { 'content-type': 'video/mp4; codecs=avc1' } })
      }
      if (u.endsWith('/img')) {
        return new Response(null, { status: 200, headers: { 'content-type': 'image/webp' } })
      }
      if (u.endsWith('/aud')) {
        return new Response(null, { status: 200, headers: { 'content-type': 'audio/mpeg' } })
      }
      if (u.endsWith('/octet')) {
        return new Response(null, { status: 200, headers: { 'content-type': 'application/octet-stream' } })
      }
      throw new TypeError('CORS blocked')
    }) as unknown as typeof fetch

    expect(await probeBlossomMediaKind('https://blossom.example/vid', { fetchFn: mockFetch })).toBe('video')
    expect(await probeBlossomMediaKind('https://blossom.example/img', { fetchFn: mockFetch })).toBe('image')
    expect(await probeBlossomMediaKind('https://blossom.example/aud', { fetchFn: mockFetch })).toBe('audio')
    expect(await probeBlossomMediaKind('https://blossom.example/octet', { fetchFn: mockFetch })).toBe('unknown')
    expect(await probeBlossomMediaKind('https://blossom.example/cors', { fetchFn: mockFetch })).toBe('unknown')
    // Cached hit does not trigger another fetch
    expect(await probeBlossomMediaKind('https://blossom.example/vid', { fetchFn: mockFetch })).toBe('video')
    expect(mockFetch).toHaveBeenCalledTimes(5)
  })

  it('parses bare note1, nevent1, and npub1 references without splitting URLs or corrupting malformed tokens', () => {
    const bareNote = 'note1ul9j8qgdj63u0mm8k3hxvpkxpccpevspl9hz92ddruwqj7x6g42qkz26zt'
    const decodedHex = 'e7cb23810d96a3c7ef67b46e6606c60e301cb201f96e22a9ad1f1c0978da4554'
    const samplePk = getPublicKey(generateSecretKey())
    const bareNpub = nip19.npubEncode(samplePk)
    const bareNevent = nip19.neventEncode({ id: decodedHex, author: samplePk })

    const parsed = parseNoteContent({
      kind: 1311,
      content: `Check ${bareNote} and ${bareNpub} plus ${bareNevent} and https://njump.me/${bareNote} also note1invalidtoken00000000000000000000000000`,
      tags: [],
    })

    expect(parsed.quotes).toEqual([decodedHex, decodedHex])
    expect(parsed.segments).toContainEqual({
      type: 'quote',
      bech32: bareNote,
      eventId: decodedHex,
    })
    expect(parsed.segments).toContainEqual({
      type: 'quote',
      bech32: bareNevent,
      eventId: decodedHex,
    })
    expect(parsed.segments).toContainEqual({
      type: 'mention',
      bech32: bareNpub,
      pubkey: samplePk,
    })
    expect(parsed.segments).toContainEqual({
      type: 'link',
      url: `https://njump.me/${bareNote}`,
      display: `njump.me/${bareNote}`.slice(0, 60),
    })
    expect(
      parsed.segments.some(
        (s) => s.type === 'text' && s.text.includes('note1invalidtoken00000000000000000000000000'),
      ),
    ).toBe(true)
  })

  it('fetchQuotedEventOnce queries relays for missing note IDs, ingests them into store, and deduplicates in-flight', async () => {
    clearQuotedEventFetchCacheForTests()
    useNostrStore.setState({ events: {}, profiles: {} })

    const sk = generateSecretKey()
    const targetEvent = finalizeEvent(
      {
        kind: 1,
        created_at: 1_760_000_000,
        tags: [],
        content: 'Embedded note body',
      },
      sk,
    )
    const noteIdBech = nip19.noteEncode(targetEvent.id)
    const querySpy = vi.spyOn(nostrPool, 'query').mockResolvedValue([targetEvent])
    vi.spyOn(useNostrStore.getState(), 'fetchProfiles').mockResolvedValue(undefined)

    try {
      await Promise.all([
        fetchQuotedEventOnce(targetEvent.id, noteIdBech),
        fetchQuotedEventOnce(targetEvent.id, noteIdBech),
      ])

      expect(querySpy).toHaveBeenCalledTimes(1)
      expect(querySpy).toHaveBeenCalledWith(
        expect.any(Array),
        { ids: [targetEvent.id] },
        4500,
      )
      expect(useNostrStore.getState().events[targetEvent.id]?.content).toBe('Embedded note body')
    } finally {
      querySpy.mockRestore()
    }
  })

  it('supports up to 2 simultaneous mini-players with stacked slots, audio swapping, single-slot docking, and isolated chat buffers', () => {
    const s1 = {
      aTag: '30311:1111:show-1',
      naddr: 'naddr1s1',
      streamUrl: 'https://cdn.example.com/1.m3u8',
      title: 'Show One',
      hostName: 'Alice',
      isLive: true,
    }
    const s2 = {
      aTag: '30311:2222:show-2',
      naddr: 'naddr1s2',
      streamUrl: 'https://cdn.example.com/2.m3u8',
      title: 'Show Two',
      hostName: 'Bob',
      isLive: true,
    }
    const s3 = {
      aTag: '30311:3333:show-3',
      naddr: 'naddr1s3',
      streamUrl: 'https://cdn.example.com/3.m3u8',
      title: 'Show Three',
      hostName: 'Carol',
      isLive: true,
    }

    useLiveStore.setState({
      miniPlayers: [],
      miniChatByATag: {},
      miniChatRelaysByATag: {},
      audioOwner: 'main',
      lastMiniAudioATag: null,
      mainPlayerActive: false,
      activeInlineStreamKey: null,
    })

    const store = useLiveStore.getState()
    store.openMiniPlayer(s1)
    expect(useLiveStore.getState().miniPlayers.map((m) => m.aTag)).toEqual([s1.aTag])
    expect(useLiveStore.getState().audioOwner).toBe(s1.aTag)

    store.openMiniPlayer(s2)
    expect(useLiveStore.getState().miniPlayers.map((m) => m.aTag)).toEqual([s1.aTag, s2.aTag])
    expect(useLiveStore.getState().audioOwner).toBe(s2.aTag)

    // Swapping audio switches cleanly between slot #2 and slot #1
    store.swapAudioFromMini(s1.aTag)
    expect(useLiveStore.getState().audioOwner).toBe(s1.aTag)
    store.swapAudioFromMini(s1.aTag)
    expect(useLiveStore.getState().audioOwner).toBe(s2.aTag)

    // Opening a 3rd stream keeps the audible slot (s2) in slot #1 and replaces the muted one (s1) with s3
    store.openMiniPlayer(s3)
    expect(useLiveStore.getState().miniPlayers.map((m) => m.aTag)).toEqual([s2.aTag, s3.aTag])
    expect(useLiveStore.getState().audioOwner).toBe(s3.aTag)

    // Isolated zap chat streams stay keyed per stream
    const skRelay = generateSecretKey()
    const sk1 = generateSecretKey()
    const sk2 = generateSecretKey()
    store.ingestLiveZapEvents(s2.aTag, [signZap(skRelay, sk1, '2'.repeat(64), s2.aTag, 100, 'for s2', 4_000)])
    store.ingestLiveZapEvents(s3.aTag, [signZap(skRelay, sk2, '3'.repeat(64), s3.aTag, 250, 'for s3', 4_100)])
    expect(useLiveStore.getState().miniChatByATag[s2.aTag]?.map((m) => m.content)).toEqual(['for s2'])
    expect(useLiveStore.getState().miniChatByATag[s3.aTag]?.map((m) => m.content)).toEqual(['for s3'])

    // Playing s2 inline docks ONLY s2 and preserves s3
    store.setActiveInlineStream(s2.aTag)
    expect(useLiveStore.getState().miniPlayers.map((m) => m.aTag)).toEqual([s3.aTag])
    expect(useLiveStore.getState().audioOwner).toBe('main')
    store.setActiveInlineStream(null)
    expect(useLiveStore.getState().audioOwner).toBe(s3.aTag)

    // Re-opening s1 then closing audible s1 hands audio automatically to s3
    store.openMiniPlayer(s1)
    expect(useLiveStore.getState().audioOwner).toBe(s1.aTag)
    store.closeMiniPlayer(s1.aTag)
    expect(useLiveStore.getState().miniPlayers.map((m) => m.aTag)).toEqual([s3.aTag])
    expect(useLiveStore.getState().audioOwner).toBe(s3.aTag)
  })

  it('supports popping out VOD note videos into the floating mini-player', () => {
    useLiveStore.setState({
      miniPlayers: [],
      miniChatByATag: {},
      miniChatRelaysByATag: {},
      audioOwner: 'main',
      lastMiniAudioATag: null,
      mainPlayerActive: false,
      activeInlineStreamKey: null,
    })

    const noteVideoUrl = 'https://cdn.example.com/clip.mp4'
    const store = useLiveStore.getState()
    store.openMiniPlayer({
      aTag: `note-video:${noteVideoUrl}`,
      naddr: '',
      streamUrl: noteVideoUrl,
      title: 'Alice · Note video',
      hostName: '',
      isLive: false,
      kind: 'video',
      initialTimeSec: 12.5,
      notePath: '/e/' + 'a'.repeat(64),
    })

    const active = useLiveStore.getState().miniPlayers
    expect(active).toHaveLength(1)
    expect(active[0]?.kind).toBe('video')
    expect(active[0]?.initialTimeSec).toBe(12.5)
    expect(active[0]?.notePath).toBe('/e/' + 'a'.repeat(64))
    expect(useLiveStore.getState().audioOwner).toBe(`note-video:${noteVideoUrl}`)

    store.closeMiniPlayer(`note-video:${noteVideoUrl}`)
    expect(useLiveStore.getState().miniPlayers).toHaveLength(0)

    store.openMiniPlayer({
      aTag: 'youtube:dQw4w9WgXcQ',
      naddr: '',
      streamUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0',
      title: 'YouTube demo',
      hostName: 'youtu.be/dQw4w9WgXcQ',
      isLive: false,
      kind: 'youtube',
      notePath: '/e/' + 'b'.repeat(64),
    })
    expect(useLiveStore.getState().miniPlayers[0]?.kind).toBe('youtube')
    store.closeMiniPlayer('youtube:dQw4w9WgXcQ')
    expect(useLiveStore.getState().miniPlayers).toHaveLength(0)
  })

  it('nostrPool.publish with fast:true resolves immediately on first relay ok while slower relays hang', async () => {
    const sk = generateSecretKey()
    const ev = finalizeEvent(
      { kind: 1311, created_at: 1_700_000_000, tags: [], content: 'fast chat' },
      sk,
    )
    const poolInternal = (nostrPool as unknown as { pool: { publish: (urls: string[], e: Event) => Promise<void>[] } }).pool
    const spy = vi.spyOn(poolInternal, 'publish').mockImplementation((urls) =>
      urls.map((u) => (u.includes('firewisp') ? Promise.resolve() : new Promise<void>(() => {}))),
    )

    const startedAt = Date.now()
    const results = await nostrPool.publish(
      ['wss://relay.firewisp.de', 'wss://hanging.example.com'],
      ev,
      { fast: true, timeoutMs: 5000 },
    )
    expect(Date.now() - startedAt).toBeLessThan(1000)
    expect(results.some((r) => r.ok && r.relay === 'wss://relay.firewisp.de')).toBe(true)
    spy.mockRestore()
  })
})
