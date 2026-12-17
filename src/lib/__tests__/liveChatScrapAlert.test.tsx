// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import type { Filter } from 'nostr-tools/filter'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FloatingStreamPlayer } from '../../components/FloatingStreamPlayer'
import { StreamTopZappersCard } from '../../components/StreamTopZappersCard'
import { ChatBubble } from '../../pages/LiveStreamPage'
import { encodeLiveNaddr, KIND_LIVE_ACTIVITY, KIND_LIVE_CHAT_MESSAGE } from '../nostr/nip53'
import { nostrPool } from '../nostr/pool'
import { useLiveStore, type LiveChatMessage } from '../store/useLiveStore'
import { useAuthStore } from '../store/useAuthStore'
import { useNostrStore } from '../store/useNostrStore'

vi.mock('../nostr/nip57', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../nostr/nip57')>()
  return { ...actual, fetchLnurlPayMetadata: async () => null }
})
vi.mock('../../components/HlsVideoPlayer', () => ({
  HlsVideoPlayer: ({ poster, className }: { poster?: string; className?: string }) => (
    <video data-testid="mock-hls-player" poster={poster} className={className} />
  ),
}))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const TXID = 'ab'.repeat(32)

function makeSignedEvent(
  sk: Uint8Array,
  kind: number,
  content: string,
  tags: string[][],
  created_at = 1_700_000_100,
): Event {
  return finalizeEvent({ kind, created_at, content, tags }, sk)
}

function scrapReceiptEvent(
  skSender: Uint8Array,
  aTag: string,
  hostPk: string,
  amount = '25000',
  content = '',
): Event {
  return finalizeEvent(
    {
      kind: 9323,
      created_at: 1_700_000_300,
      tags: [
        ['a', aTag],
        ['p', hostPk],
        ['txid', TXID],
        ['vout', '0'],
        ['amount', amount],
        ['payto', 'scruple', 'xsl1qexamplescrapaddress0000000000000000000000000000000000000000'],
      ],
      content,
    },
    skSender,
  )
}

interface CapturedSub {
  relays: string[]
  filters: Filter[]
  onevent: (ev: Readonly<Event>) => void
  oneose?: () => void
}

async function flush(rounds = 5) {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 15))
}

describe('Live stream Scrap alerts (kind:9323 receipts in chat)', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(() => {
    vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    vi.spyOn(nostrPool, 'queryFast').mockResolvedValue([])
    vi.spyOn(nostrPool, 'subscribe').mockImplementation(() => ({ close: () => {} }))
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation(() => ({ close: () => {} }))
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    useAuthStore.getState().softLogout()
    useNostrStore.getState().resetUserSessionSoft()
    vi.spyOn(useNostrStore.getState(), 'fetchProfiles').mockResolvedValue(undefined)
    useLiveStore.setState({
      liveStreams: {},
      focusedChatATag: null,
      activeChatRelays: [],
      currentChatMessages: [],
      miniPlayers: [],
      miniChatByATag: {},
      miniChatRelaysByATag: {},
      audioOwner: 'main',
      lastMiniAudioATag: null,
      mainPlayerActive: false,
    })
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    if (container) {
      container.remove()
      container = null
    }
    vi.restoreAllMocks()
  })

  it('subscribeMiniChat subscribes to kind:9323 on the #a filter and turns a receipt into a Scrap alert', async () => {
    const skHost = generateSecretKey()
    const hostPk = getPublicKey(skHost)
    const skSender = generateSecretKey()
    const senderPk = getPublicKey(skSender)
    const aTag = `30311:${hostPk}:stream-1`

    useLiveStore.setState({
      miniPlayers: [
        {
          aTag,
          naddr: encodeLiveNaddr(hostPk, 'stream-1', []),
          streamUrl: 'https://cdn.example.com/live.m3u8',
          title: 'Test Stream',
          hostName: 'Host',
          isLive: true,
        },
      ],
    })

    const captured: CapturedSub[] = []
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((relays, filters, handlers) => {
      const filterList = Array.isArray(filters) ? filters : [filters]
      captured.push({
        relays: [...relays],
        filters: filterList,
        onevent: handlers.onevent,
        oneose: handlers.oneose,
      })
      return { close: () => {} }
    })

    const unsub = useLiveStore.getState().subscribeMiniChat(hostPk, 'stream-1', [])
    await flush()

    try {
      const chatSub = captured.find((s) =>
        s.filters.some((f) => f.kinds?.includes(9323) && f['#a']?.includes(aTag)),
      )
      expect(chatSub).toBeDefined()

      const receipt = scrapReceiptEvent(skSender, aTag, hostPk, '25000', 'gm stream, love this!')
      chatSub!.onevent(receipt)
      chatSub!.oneose?.()
      await flush()

      const msgs = useLiveStore.getState().miniChatByATag[aTag] || []
      const msg = msgs.find((m) => m.id === `scrap-${receipt.id}`)
      expect(msg).toBeDefined()
      expect(msg?.isScrapAnnouncement).toBe(true)
      expect(msg?.scrapAmountGrains).toBe('25000')
      expect(msg?.scrapTxid).toBe(TXID)
      expect(msg?.senderPubkey).toBe(senderPk)
      // The memo typed in the Scrap dialog rides in the kind:9323 content.
      expect(msg?.content).toBe('gm stream, love this!')

      // Re-delivering the same receipt does not duplicate the alert.
      chatSub!.onevent(receipt)
      await flush(2)
      expect(
        (useLiveStore.getState().miniChatByATag[aTag] || []).filter((m) => m.id === `scrap-${receipt.id}`),
      ).toHaveLength(1)

      // The tagged kind:1311 cross-post (for other NIP-53 clients) is hidden in Fire Wisp chat:
      // one Scrap alert only, the native kind:9323 bubble.
      const crossPost = finalizeEvent(
        {
          kind: KIND_LIVE_CHAT_MESSAGE,
          created_at: 1_700_000_301,
          tags: [
            ['a', aTag],
            ['p', hostPk],
            ['scrap-alert', '1'],
          ],
          content: '℈ scrapped 25k grains — gm stream, love this!',
        },
        skSender,
      )
      chatSub!.onevent(crossPost)
      chatSub!.oneose?.()
      await flush()
      const after = useLiveStore.getState().miniChatByATag[aTag] || []
      expect(after.some((m) => m.id === crossPost.id)).toBe(false)
      expect(after.filter((m) => m.isScrapAnnouncement).length).toBeGreaterThanOrEqual(1)
    } finally {
      unsub()
    }
  })

  it('subscribeFocusedChat receives kind:9323 Scrap alerts on the stream #a filter', async () => {
    const skHost = generateSecretKey()
    const hostPk = getPublicKey(skHost)
    const skSender = generateSecretKey()
    const senderPk = getPublicKey(skSender)
    const aTag = `30311:${hostPk}:stream-1`

    const captured: CapturedSub[] = []
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((relays, filters, handlers) => {
      const filterList = Array.isArray(filters) ? filters : [filters]
      captured.push({
        relays: [...relays],
        filters: filterList,
        onevent: handlers.onevent,
        oneose: handlers.oneose,
      })
      return { close: () => {} }
    })

    const unsub = useLiveStore.getState().subscribeFocusedChat(hostPk, 'stream-1', [], 'Test Stream')
    await flush()

    try {
      const chatSub = captured.find((s) =>
        s.filters.some(
          (f) =>
            f.kinds?.includes(KIND_LIVE_CHAT_MESSAGE) &&
            f.kinds?.includes(9323) &&
            f['#a']?.includes(aTag),
        ),
      )
      expect(chatSub).toBeDefined()

      const receipt = scrapReceiptEvent(skSender, aTag, hostPk, '15000')
      chatSub!.onevent(receipt)
      chatSub!.oneose?.()
      await flush()

      const msgs = useLiveStore.getState().currentChatMessages
      const msg = msgs.find((m) => m.id === `scrap-${receipt.id}`)
      expect(msg?.isScrapAnnouncement).toBe(true)
      expect(msg?.scrapAmountGrains).toBe('15000')
      expect(msg?.scrapTxid).toBe(TXID)

      // Top Scrappers aggregation (separate from the Lightning zap leaderboard).
      const scrapZ = useLiveStore.getState().streamScrapZappers
      expect(scrapZ[senderPk]?.totalGrains).toBe('15000')
      expect(scrapZ[senderPk]?.scrapCount).toBe(1)
      expect(useLiveStore.getState().streamScrapTotalGrains).toBe('15000')
      // Drained zaps table untouched by scraps.
      expect(useLiveStore.getState().streamZappers).toEqual({})
    } finally {
      unsub()
    }
  })

  it('ChatBubble renders a Scrap alert with k-notation amount and explorer link', async () => {
    const senderPk = getPublicKey(generateSecretKey())
    const msg: LiveChatMessage = {
      id: `scrap-${'cd'.repeat(32)}`,
      senderPubkey: senderPk,
      content: 'gm stream, love this!',
      tags: [],
      createdAt: 1_700_000_300,
      isScrapAnnouncement: true,
      scrapAmountGrains: '25000',
      scrapTxid: TXID,
    }
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <MemoryRouter>
          <ChatBubble
            msg={msg}
            myPubkey={null}
            onReply={() => {}}
            onBlock={() => {}}
            onZap={() => {}}
            onOpenLightbox={() => {}}
          />
        </MemoryRouter>,
      )
    })

    const alert = container.querySelector('[data-testid="live-chat-scrap-alert"]')
    expect(alert).not.toBeNull()
    expect(alert?.textContent).toContain('scrapped 25k grains')
    expect(alert?.textContent).not.toContain('XSL')
    expect(alert?.textContent).toContain('gm stream, love this!')
    const link = alert?.querySelector('a[href*="explorer.scruple.money/tx/"]') as HTMLAnchorElement | null
    expect(link?.getAttribute('href')).toBe(`https://explorer.scruple.money/tx/${TXID}`)
  })

  it('FloatingStreamPlayer mini chat renders the compact Scrap alert', async () => {
    const skHost = generateSecretKey()
    const hostPk = getPublicKey(skHost)
    const senderPk = getPublicKey(generateSecretKey())
    const aTag = `30311:${hostPk}:stream-1`
    const naddr = encodeLiveNaddr(hostPk, 'stream-1', [])

    useLiveStore.setState({
      miniPlayers: [
        {
          aTag,
          naddr,
          streamUrl: 'https://cdn.example.com/live.m3u8',
          title: 'Mini Scrap Test',
          hostName: 'Host',
          isLive: true,
        },
      ],
      miniChatByATag: {
        [aTag]: [
          {
            id: `scrap-${'ef'.repeat(32)}`,
            senderPubkey: senderPk,
            content: '',
            tags: [],
            createdAt: 1_700_000_300,
            isScrapAnnouncement: true,
            scrapAmountGrains: '5000',
            scrapTxid: TXID,
          },
        ],
      },
      audioOwner: aTag,
      lastMiniAudioATag: aTag,
    })

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <MemoryRouter>
          <FloatingStreamPlayer />
        </MemoryRouter>,
      )
    })

    const alert = container.querySelector('[data-testid="mini-chat-scrap-alert"]')
    expect(alert).not.toBeNull()
    expect(alert?.textContent).toContain('scrapped 5k grains')
    const link = alert?.querySelector('a[href*="explorer.scruple.money/tx/"]')
    expect(link?.getAttribute('href')).toBe(`https://explorer.scruple.money/tx/${TXID}`)
  })

  it('Top Zappers card lists Lightning zaps and a separate Scruple Scraps leaderboard underneath', async () => {
    const zapPk = getPublicKey(generateSecretKey())
    const scrapPk = getPublicKey(generateSecretKey())
    useNostrStore.setState({
      profiles: {
        [zapPk]: { pubkey: zapPk, name: 'ZapAlice', updatedAt: 1 } as never,
        [scrapPk]: { pubkey: scrapPk, name: 'ScrapBob', updatedAt: 1 } as never,
      },
    })
    useLiveStore.setState({
      streamZappers: {
        [zapPk]: { pubkey: zapPk, totalSats: 2100, zapCount: 2, lastZapAt: 1_700_000_100 },
      },
      streamScrapZappers: {
        [scrapPk]: { pubkey: scrapPk, totalGrains: '25000', scrapCount: 3, lastScrapAt: 1_700_000_200 },
      },
      focusedChatTitle: 'Test Stream',
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <MemoryRouter>
          <StreamTopZappersCard />
        </MemoryRouter>,
      )
    })

    const text = container.textContent || ''
    expect(text).toContain('Top Zappers')
    expect(text).toContain('ZapAlice')
    expect(text).toContain('2,100')
    expect(text).toContain('Top Scrappers')
    expect(text).toContain('ScrapBob')
    expect(text).toContain('25k')
    expect(text).toContain('3 Scraps')
    const section = container.querySelector('[data-testid="top-scrappers-section"]')
    expect(section).not.toBeNull()
  })
})
