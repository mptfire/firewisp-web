// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import type { Filter } from 'nostr-tools/filter'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { bytesToHex } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FloatingStreamPlayer } from '../../components/FloatingStreamPlayer'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'
import { encodeLiveNaddr, KIND_LIVE_ACTIVITY, KIND_LIVE_CHAT_MESSAGE } from '../nostr/nip53'
import { nostrPool } from '../nostr/pool'
import { MAX_MINI_CHAT_MESSAGES, useLiveStore, type LiveChatMessage } from '../store/useLiveStore'
import { useAuthStore } from '../store/useAuthStore'
import { useNostrStore } from '../store/useNostrStore'

vi.mock('../nostr/nip57', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../nostr/nip57')>()
  return {
    ...actual,
    fetchLnurlPayMetadata: async () => null,
  }
})

vi.mock('../../components/HlsVideoPlayer', () => ({
  HlsVideoPlayer: ({ poster, className }: { poster?: string; className?: string }) => (
    <video data-testid="mock-hls-player" poster={poster} className={className} />
  ),
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function makeSignedEvent(
  sk: Uint8Array,
  kind: number,
  content: string,
  tags: string[][],
  created_at = 1_700_000_100,
): Event {
  return finalizeEvent({ kind, created_at, content, tags }, sk)
}

function signStreamZap(
  skRelay: Uint8Array,
  senderSk: Uint8Array,
  hostPk: string,
  activityEventId: string,
  sats: number,
  comment: string,
  createdAt = 1_700_000_200,
): Event {
  const senderPk = getPublicKey(senderSk)
  const amountMsats = sats * 1000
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
          ['e', activityEventId],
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
        ['e', activityEventId],
        ['bolt11', encodeBolt11ForTests({ amountMsats, descriptionHash: descHash })],
        ['description', descJson],
      ],
      content: '',
    },
    skRelay,
  )
}

interface CapturedSub {
  relays: string[]
  filters: Filter[]
  onevent: (ev: Readonly<Event>) => void
  oneose?: () => void
}

async function flushMicrotasks(rounds = 4) {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 15))
  }
}

describe('Live Stream chat comment zaps & mini-player chat parity', () => {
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

  it('subscribeMiniChat discovers NIP-65 kind:10002 host relays and receives chat messages from them', async () => {
    const skHost = generateSecretKey()
    const hostPk = getPublicKey(skHost)
    const skChatter = generateSecretKey()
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

    const nip65Event = makeSignedEvent(skHost, 10002, '', [
      ['r', 'wss://host-chat.example.com'],
    ])

    vi.spyOn(nostrPool, 'query').mockResolvedValue([nip65Event])
    const capturedSubs: CapturedSub[] = []
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((relays, filters, handlers) => {
      const filterList = Array.isArray(filters) ? filters : [filters]
      capturedSubs.push({
        relays: [...relays],
        filters: filterList,
        onevent: handlers.onevent,
        oneose: handlers.oneose,
      })
      return { close: () => {} }
    })

    const unsub = useLiveStore.getState().subscribeMiniChat(hostPk, 'stream-1', [])
    await flushMicrotasks()

    try {
      const miniRelays = useLiveStore.getState().miniChatRelaysByATag[aTag] || []
      expect(miniRelays).toContain('wss://host-chat.example.com')

      const hostChatSub = capturedSubs.find(
        (sub) =>
          sub.relays.includes('wss://host-chat.example.com') &&
          sub.filters.some((f) => f.kinds?.includes(KIND_LIVE_CHAT_MESSAGE)),
      )
      expect(hostChatSub).toBeDefined()

      const hostRelayMsg = makeSignedEvent(
        skChatter,
        KIND_LIVE_CHAT_MESSAGE,
        'hello from host relay',
        [['a', aTag]],
      )
      hostChatSub!.onevent(hostRelayMsg)
      hostChatSub!.oneose?.()

      const stored = useLiveStore.getState().miniChatByATag[aTag] || []
      expect(stored.map((m) => m.id)).toContain(hostRelayMsg.id)
      expect(stored.find((m) => m.id === hostRelayMsg.id)?.content).toBe('hello from host relay')
    } finally {
      unsub()
    }
  })

  it('subscribeMiniChat attaches dynamic #e zap subscriptions on activity update and preserves 250-message mini cap', async () => {
    const skHost = generateSecretKey()
    const hostPk = getPublicKey(skHost)
    const skRelay = generateSecretKey()
    const senderSk = generateSecretKey()
    const senderPk = getPublicKey(senderSk)
    const aTag = `30311:${hostPk}:stream-1`

    // Seed 260 focused chat messages and verify openMiniPlayer keeps MAX_MINI_CHAT_MESSAGES (250)
    const seedMessages: LiveChatMessage[] = Array.from({ length: 260 }, (_, idx) => ({
      id: `msg-${idx}`,
      senderPubkey: senderPk,
      content: `Msg ${idx}`,
      tags: [],
      createdAt: 1_700_000_000 + idx,
    }))
    useLiveStore.setState({
      focusedChatATag: aTag,
      currentChatMessages: seedMessages,
    })

    useLiveStore.getState().openMiniPlayer({
      aTag,
      naddr: encodeLiveNaddr(hostPk, 'stream-1', []),
      streamUrl: 'https://cdn.example.com/live.m3u8',
      title: 'Test Stream',
      hostName: 'Host',
      isLive: true,
    })

    expect(MAX_MINI_CHAT_MESSAGES).toBe(250)
    expect(useLiveStore.getState().miniChatByATag[aTag]).toHaveLength(250)
    expect(useLiveStore.getState().miniChatByATag[aTag][0].id).toBe('msg-10')

    vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    const capturedSubs: CapturedSub[] = []
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((relays, filters, handlers) => {
      const filterList = Array.isArray(filters) ? filters : [filters]
      capturedSubs.push({
        relays: [...relays],
        filters: filterList,
        onevent: handlers.onevent,
        oneose: handlers.oneose,
      })
      return { close: () => {} }
    })

    const unsub = useLiveStore.getState().subscribeMiniChat(hostPk, 'stream-1', [])
    await flushMicrotasks()

    try {
      const activitySub = capturedSubs.find((s) =>
        s.filters.some((f) => f.kinds?.includes(KIND_LIVE_ACTIVITY)),
      )
      expect(activitySub).toBeDefined()

      const activityEv = makeSignedEvent(skHost, KIND_LIVE_ACTIVITY, '', [
        ['d', 'stream-1'],
        ['title', 'Live Now'],
        ['status', 'live'],
        ['streaming', 'https://cdn.example.com/live.m3u8'],
      ])
      activitySub!.onevent(activityEv)

      const zapEventSub = capturedSubs.find((s) =>
        s.filters.some(
          (f) => f.kinds?.includes(9735) && f['#e']?.includes(activityEv.id),
        ),
      )
      expect(zapEventSub).toBeDefined()

      const zapEv = signStreamZap(skRelay, senderSk, hostPk, activityEv.id, 420, 'mini zap works')
      zapEventSub!.onevent(zapEv)

      const miniMsgs = useLiveStore.getState().miniChatByATag[aTag] || []
      expect(miniMsgs.some((m) => m.id === `zap-${zapEv.id}` && m.zapAmountSats === 420)).toBe(true)
    } finally {
      unsub()
    }
  })

  it('FloatingStreamPlayer shows Zap button on chat rows (disabled without lud16, opens ZapModal when present)', async () => {
    const skHost = generateSecretKey()
    const hostPk = getPublicKey(skHost)
    const tippablePk = getPublicKey(generateSecretKey())
    const noLudPk = getPublicKey(generateSecretKey())
    const aTag = `30311:${hostPk}:stream-1`
    const naddr = encodeLiveNaddr(hostPk, 'stream-1', ['wss://relay.example.com'])

    vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation(() => ({ close: () => {} }))

    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1280,
    })

    useNostrStore.setState((s) => ({
      profiles: {
        ...s.profiles,
        [tippablePk]: {
          pubkey: tippablePk,
          name: 'TipAlice',
          display_name: 'TipAlice',
          lud16: 'alice@getalby.com',
          updatedAt: 1,
        },
        [noLudPk]: {
          pubkey: noLudPk,
          name: 'NoWalletBob',
          display_name: 'NoWalletBob',
          updatedAt: 1,
        },
      },
    }))

    useLiveStore.setState({
      miniPlayers: [
        {
          aTag,
          naddr,
          streamUrl: 'https://cdn.example.com/live.m3u8',
          title: 'Mini Chat Zap Test',
          hostName: 'Host',
          isLive: true,
        },
      ],
      miniChatByATag: {
        [aTag]: [
          {
            id: 'c'.repeat(64),
            senderPubkey: noLudPk,
            content: 'no lightning here',
            tags: [],
            createdAt: 1_700_000_010,
          },
          {
            id: 'd'.repeat(64),
            senderPubkey: tippablePk,
            content: 'zap me please',
            tags: [],
            createdAt: 1_700_000_020,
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

    const noLudBtn = container.querySelector(
      'button[title="Author has no Lightning Address"]',
    ) as HTMLButtonElement | null
    expect(noLudBtn).not.toBeNull()
    expect(noLudBtn?.disabled).toBe(true)

    const zapAliceBtn = container.querySelector(
      'button[aria-label="Zap TipAlice"]',
    ) as HTMLButtonElement | null
    expect(zapAliceBtn).not.toBeNull()
    expect(zapAliceBtn?.disabled).toBe(false)

    await import('../../components/ZapModal')

    await act(async () => {
      zapAliceBtn?.click()
      await flushMicrotasks(4)
    })

    const dialog = document.body.querySelector('[role="dialog"][aria-label="Zap TipAlice"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('Zap TipAlice')
    expect(dialog?.textContent).toContain('alice@getalby.com')
  })
})
