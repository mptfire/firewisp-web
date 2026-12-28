// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FloatingStreamPlayer } from '../../components/FloatingStreamPlayer'
import { LiveStreamPage } from '../../pages/LiveStreamPage'
import { buildLiveATag, encodeLiveNaddr } from '../nostr/nip53'
import { useLiveStore } from '../store/useLiveStore'

const hlsMockState = vi.hoisted(() => ({
  miniPaused: false,
  dockedAutoStarts: [] as boolean[],
}))

vi.mock('../nostr/scruple', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../nostr/scruple')>()
  return {
    ...actual,
    fetchPaymentTargetsEvent: vi.fn(async () => null),
  }
})

vi.mock('../nostr/pool', () => ({
  nostrPool: {
    queryFast: vi.fn(async () => []),
    subscribeVerified: vi.fn(() => ({ close: vi.fn() })),
    publish: vi.fn(async () => []),
  },
}))

vi.mock('../../components/HlsVideoPlayer', () => ({
  HlsVideoPlayer: ({
    autoStart,
    onVideoElement,
  }: {
    autoStart?: boolean
    onVideoElement?: (el: HTMLVideoElement | null) => void
  }) => {
    useEffect(() => {
      if (onVideoElement) {
        const fakeVideo = {
          get paused() {
            return hlsMockState.miniPaused
          },
          ended: false,
        } as unknown as HTMLVideoElement
        onVideoElement(fakeVideo)
        return () => onVideoElement(null)
      }
      hlsMockState.dockedAutoStarts.push(Boolean(autoStart))
    }, [autoStart, onVideoElement])
    return <video data-testid={onVideoElement ? 'mini-hls-video' : 'docked-hls-video'} />
  },
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const HOST_PK = 'a'.repeat(64)
const D_TAG = 'test-stream'
const A_TAG = buildLiveATag(HOST_PK, D_TAG)
const NADDR = encodeLiveNaddr(HOST_PK, D_TAG, ['wss://relay.firewisp.de'])

describe('Mini-player to docked /live/:naddr playback handoff', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    hlsMockState.miniPaused = false
    hlsMockState.dockedAutoStarts = []
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    useLiveStore.setState({
      miniPlayers: [],
      dockResumeState: null,
      audioOwner: 'main',
      lastMiniAudioATag: null,
      mainPlayerActive: false,
      activeATag: A_TAG,
      activeActivity: {
        eventId: 'ev1',
        hostPubkey: HOST_PK,
        dTag: D_TAG,
        title: 'Test Stream',
        summary: '',
        status: 'live',
        streamingUrl: 'https://stream.example.com/live.m3u8',
        participants: [],
        relayHints: ['wss://relay.firewisp.de'],
        createdAt: Math.floor(Date.now() / 1000),
      },
      liveStreams: {
        [A_TAG]: {
          aTagValue: A_TAG,
          chatters: [],
          lastChatAt: 0,
          activity: {
            eventId: 'ev1',
            hostPubkey: HOST_PK,
            dTag: D_TAG,
            title: 'Test Stream',
            summary: '',
            status: 'live',
            streamingUrl: 'https://stream.example.com/live.m3u8',
            participants: [],
            relayHints: ['wss://relay.firewisp.de'],
            createdAt: Math.floor(Date.now() / 1000),
          },
        },
      },
      subscribeActiveStream: () => () => {},
      subscribeFocusedChat: () => () => {},
      subscribeMiniChat: () => () => {},
    })
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    useLiveStore.setState({ miniPlayers: [], dockResumeState: null })
  })

  it('keeps playing when docking an actively playing mini-player via the Live button', async () => {
    hlsMockState.miniPaused = false
    useLiveStore.getState().openMiniPlayer({
      aTag: A_TAG,
      naddr: NADDR,
      streamUrl: 'https://stream.example.com/live.m3u8',
      title: 'Test Stream',
      hostName: 'Host',
      isLive: true,
    })

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<div data-testid="home">Home</div>} />
            <Route path="/live/:naddr" element={<LiveStreamPage />} />
          </Routes>
          <FloatingStreamPlayer />
        </MemoryRouter>,
      )
    })

    const dockBtn = container.querySelector('[data-testid="mini-dock-live-button"]') as HTMLAnchorElement | null
    expect(dockBtn).not.toBeNull()

    await act(async () => {
      dockBtn!.click()
    })

    expect(useLiveStore.getState().miniPlayers).toHaveLength(0)
    expect(container.querySelector('[data-testid="docked-hls-video"]')).not.toBeNull()
    expect(hlsMockState.dockedAutoStarts.at(-1)).toBe(true)
    expect(useLiveStore.getState().audioOwner).toBe('main')
  })

  it('stays paused when docking a paused mini-player via the Live button', async () => {
    hlsMockState.miniPaused = true
    useLiveStore.getState().openMiniPlayer({
      aTag: A_TAG,
      naddr: NADDR,
      streamUrl: 'https://stream.example.com/live.m3u8',
      title: 'Test Stream',
      hostName: 'Host',
      isLive: true,
    })

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<div data-testid="home">Home</div>} />
            <Route path="/live/:naddr" element={<LiveStreamPage />} />
          </Routes>
          <FloatingStreamPlayer />
        </MemoryRouter>,
      )
    })

    const dockBtn = container.querySelector('[data-testid="mini-dock-live-button"]') as HTMLAnchorElement | null
    expect(dockBtn).not.toBeNull()

    await act(async () => {
      dockBtn!.click()
    })

    expect(useLiveStore.getState().miniPlayers).toHaveLength(0)
    expect(container.querySelector('[data-testid="docked-hls-video"]')).not.toBeNull()
    expect(hlsMockState.dockedAutoStarts.at(-1)).toBe(false)
  })
})
