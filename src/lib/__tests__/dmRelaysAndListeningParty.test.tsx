// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AudioSpaceCard } from '../../components/AudioSpaceCard'
import { LiveNowRow } from '../../components/LiveNowRow'
import { DmRelaysCard } from '../../components/settings/DmRelaysCard'
import { extractPastedMediaFiles } from '../../pages/MessagesPage'
import {
  filterActiveAudioSpaces,
  isAudioSpaceFresh,
  isListeningPartyActivity,
  isListeningPartySpace,
  KIND_LIVE_ACTIVITY,
  liveActivityToAudioSpace,
  parseLiveActivity,
  selectSpaceDisplayParticipants,
} from '../nostr/nip53'
import { nostrPool } from '../nostr/pool'
import { LocalKeySigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useLiveStore } from '../store/useLiveStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'
import { buildStatusSubscriptionFilters, useStatusStore } from '../store/useStatusStore'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
  descriptor?.set?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('DM Relay Editor, Ostrify Listening Parties, and LiveNowRow Cleanup', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    if (container) {
      container.remove()
      container = null
    }
    vi.restoreAllMocks()
    useLiveStore.setState({ liveStreams: {}, audioSpaces: {} })
    useNostrStore.setState({ userDmRelays: [], profiles: {} })
    useStatusStore.getState().resetStatuses()
    useAuthStore.setState({ signer: null, pubkey: null, method: null })
    useSettingsStore.setState({ liveBarMode: 'expanded', showLiveNowBar: true })
  })

  it('parses Ostrify listening party kind:30311 into Spaces and rejects unsafe client hostnames', () => {
    const nowSec = Math.floor(Date.now() / 1000)
    const hostPk = '0155373ac79b7ffb0f586c3e68396f9e82d46f7afe7016d46ed9ca46ba3e1bed'
    const guest1 = '266872954d8054eef7af09b06bc0b950f73da500553e192aa700532a4d94119a'
    const guest2 = '1408bad049bab8a38b976075affe413c3521bbeef62cc4ce3555299f4971f2ca'

    const activity = parseLiveActivity({
      id: '5955d8217468239d6a6df300ece32a16eba77ba4baea95dfaf39d8f18daf700e',
      kind: KIND_LIVE_ACTIVITY,
      pubkey: hostPk,
      created_at: nowSec - 30,
      tags: [
        ['d', '2912d10ec2438d3b626d6f8d'],
        ['t', 'ostrify-listening-room-v1'],
        ['title', 'Ostrify Party Room'],
        ['status', 'live'],
        ['p', hostPk, '', 'Host'],
        ['p', guest1, '', 'Participant'],
        ['p', guest2, '', 'Participant'],
        ['client', 'ostrify.studio314.us'],
      ],
    })

    expect(activity).not.toBeNull()
    expect(activity?.serviceUrl).toBe(
      `https://ostrify.studio314.us/rooms/2912d10ec2438d3b626d6f8d?host=${hostPk}`,
    )
    expect(isListeningPartyActivity(activity!)).toBe(true)

    const space = liveActivityToAudioSpace(activity!)
    expect(space.kind).toBe(KIND_LIVE_ACTIVITY)
    expect(space.serviceUrl).toBe(
      `https://ostrify.studio314.us/rooms/2912d10ec2438d3b626d6f8d?host=${hostPk}`,
    )
    expect(space.currentParticipants).toBe(3)
    expect(isListeningPartySpace(space)).toBe(true)
    expect(isAudioSpaceFresh(space, nowSec)).toBe(true)
    expect(filterActiveAudioSpaces({ [space.aTag]: space }, [], nowSec)).toHaveLength(1)

    for (const badHost of ['localhost', '127.0.0.1', '192.168.1.1', 'evil.com/inject']) {
      const rejected = parseLiveActivity({
        id: 'bad-' + badHost,
        kind: KIND_LIVE_ACTIVITY,
        pubkey: hostPk,
        created_at: nowSec - 10,
        tags: [
          ['d', 'room-1'],
          ['t', 'ostrify-listening-room-v1'],
          ['status', 'live'],
          ['client', badHost],
        ],
      })
      expect(rejected?.serviceUrl).toBeUndefined()
      expect(isListeningPartyActivity(rejected!)).toBe(false)
    }

    const ended = parseLiveActivity({
      id: 'ended-room',
      kind: KIND_LIVE_ACTIVITY,
      pubkey: hostPk,
      created_at: nowSec - 10,
      tags: [
        ['d', 'room-2'],
        ['t', 'ostrify-listening-room-v1'],
        ['status', 'ended'],
        ['client', 'ostrify.studio314.us'],
      ],
    })
    expect(isAudioSpaceFresh(liveActivityToAudioSpace(ended!), nowSec)).toBe(false)
  })

  it('edits, validates, enforces max 4 relays, and republishes kind:10050 via DmRelaysCard', async () => {
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)
    const publishSpy = vi.fn(async (relayUrls?: readonly string[]) => {
      const clean = [...(relayUrls ?? [])]
      useNostrStore.setState({ userDmRelays: clean })
      return { okCount: 2, totalRelays: 2 }
    })

    useAuthStore.setState({ signer, pubkey: signer.pubkey, method: 'local' })
    useNostrStore.setState({
      userDmRelays: ['wss://poster.place/relay'],
      userReadRelays: ['wss://relay.firewisp.de'],
      publishDmRelayList: publishSpy,
      fetchUserDmRelays: vi.fn(async () => ['wss://poster.place/relay']),
    })

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(<DmRelaysCard relayStatuses={{ 'wss://poster.place/relay': 'connected' }} />)
    })

    expect(container.textContent).toContain('wss://poster.place/relay')
    expect(container.textContent).toContain('1/4')

    const input = container.querySelector<HTMLInputElement>('input[aria-label="Add DM inbox relay URL"]')!
    const addForm = input.closest('form')!

    // Reject localhost ws:// URL
    await act(async () => {
      setNativeInputValue(input, 'ws://127.0.0.1:4848')
    })
    await act(async () => {
      addForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(container.textContent).toContain('Enter a valid public wss:// relay URL.')
    expect(container.textContent).toContain('1/4')

    // Add valid relays up to limit 4
    for (const url of ['wss://relay.firewisp.de', 'wss://nos.lol', 'wss://relay.damus.io']) {
      await act(async () => {
        setNativeInputValue(input, url)
      })
      await act(async () => {
        addForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      })
    }
    expect(container.textContent).toContain('4/4')

    // Add button should be disabled when at max 4 relays
    const addBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Add',
    )!
    await act(async () => {
      setNativeInputValue(input, 'wss://extra.example.com')
    })
    expect(addBtn.disabled).toBe(true)

    // Remove one relay and publish
    const removeNos = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove DM relay wss://nos.lol"]',
    )!
    await act(async () => {
      removeNos.click()
    })
    expect(container.textContent).toContain('3/4')

    const publishBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Publish DM Relays'),
    )!
    await act(async () => {
      publishBtn.click()
    })

    expect(publishSpy).toHaveBeenCalledTimes(1)
    expect(publishSpy).toHaveBeenCalledWith([
      'wss://poster.place/relay',
      'wss://relay.firewisp.de',
      'wss://relay.damus.io',
    ])
    expect(container.textContent).toContain('Published 3 DM relays (2/2 relays accepted).')
  })

  it('omits "Browse all" links from LiveNowRow in expanded, minimal, and sidebar variants', async () => {
    const nowSec = Math.floor(Date.now() / 1000)
    const hostPk = 'a'.repeat(64)
    const aTag = `30311:${hostPk}:live-room`

    useLiveStore.setState({
      liveStreams: {
        [aTag]: {
          aTagValue: aTag,
          chatters: [],
          lastChatAt: 0,
          activity: {
            eventId: 'e'.repeat(64),
            dTag: 'live-room',
            hostPubkey: hostPk,
            title: 'Test Broadcast',
            status: 'live',
            streamingUrl: 'https://cdn.example.com/live.m3u8',
            participants: [],
            relayHints: ['wss://relay.damus.io'],
            createdAt: nowSec - 10,
          },
        },
      },
    })

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    for (const [mode, variant] of [
      ['expanded', 'feed'],
      ['minimal', 'feed'],
      ['expanded', 'sidebar'],
    ] as const) {
      useSettingsStore.setState({ liveBarMode: mode, showLiveNowBar: true })
      await act(async () => {
        root?.render(
          <MemoryRouter>
            <LiveNowRow variant={variant} />
          </MemoryRouter>,
        )
      })
      expect(container.textContent).not.toContain('Browse all')
    }
  })

  it('extractPastedMediaFiles handles dt.files, dt.items fallback, and ignores non-media files', () => {
    const png = new File(['png'], 'clip.png', { type: 'image/png' })
    const webp = new File(['webp'], 'clip.webp', { type: 'image/webp' })
    const pdf = new File(['pdf'], 'doc.pdf', { type: 'application/pdf' })

    expect(extractPastedMediaFiles({ files: [png, pdf], items: [] } as unknown as DataTransfer)).toEqual([
      png,
    ])

    expect(
      extractPastedMediaFiles({
        files: [],
        items: [
          { kind: 'string', getAsFile: () => null },
          { kind: 'file', getAsFile: () => webp },
          { kind: 'file', getAsFile: () => pdf },
        ],
      } as unknown as DataTransfer),
    ).toEqual([webp])

    expect(extractPastedMediaFiles({ files: [pdf], items: [] } as unknown as DataTransfer)).toEqual([])
    expect(extractPastedMediaFiles(null)).toEqual([])
  })

  it('chunks 929 follows + self across 5 filters (<= 200 authors) and caps at 1200 in subscribeStatuses', () => {
    const mkHex = (n: number) => n.toString(16).padStart(64, '0')
    const me = mkHex(999999)
    const follows = Array.from({ length: 929 }, (_, i) => mkHex(i + 1))

    const filters = buildStatusSubscriptionFilters(me, follows)
    expect(filters).toHaveLength(5)
    expect(filters.map((f) => f.authors?.length)).toEqual([200, 200, 200, 200, 130])
    expect(filters[0].authors?.[0]).toBe(me)
    expect(filters[4].authors).toContain(follows[900])

    const oversized = Array.from({ length: 1400 }, (_, i) => mkHex(i + 10000))
    const capped = buildStatusSubscriptionFilters(me, oversized)
    expect(capped).toHaveLength(6)
    expect(capped.reduce((acc, f) => acc + (f.authors?.length ?? 0), 0)).toBe(1200)
  })

  it('passes chunked filters to subscribeVerified and ingests kind:30315 music from follow #901', () => {
    const mkHex = (n: number) => n.toString(16).padStart(64, '0')
    const me = mkHex(999999)
    const followSk = generateSecretKey()
    const follow901 = getPublicKey(followSk)
    const follows = Array.from({ length: 929 }, (_, i) => (i === 900 ? follow901 : mkHex(i + 1)))

    let capturedOnevent: ((ev: any) => void) | undefined
    let capturedFilters: any[] = []
    const closeSpy = vi.fn()
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((_relays, filters, handlers) => {
      capturedFilters = Array.isArray(filters) ? filters : [filters]
      capturedOnevent = handlers.onevent
      return { close: closeSpy }
    })

    const unsub = useStatusStore.getState().subscribeStatuses(me, follows)
    expect(capturedFilters).toHaveLength(5)
    expect(capturedFilters[4].authors).toContain(follow901)

    const musicEvent = finalizeEvent(
      {
        kind: 30315,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['d', 'music']],
        content: 'Mr Bello AI — Stop Chasing Shadows',
      },
      followSk,
    )
    capturedOnevent?.(musicEvent)

    expect(useStatusStore.getState().statuses[follow901]?.music?.content).toBe(
      'Mr Bello AI — Stop Chasing Shadows',
    )
    unsub()
    expect(closeSpy).toHaveBeenCalledTimes(1)
  })

  it('orders space listeners Favorites -> Follows -> Others, excludes host, and computes +N overflow', () => {
    const mkHex = (n: number) => n.toString(16).padStart(64, '0')
    const host = mkHex(1)
    const other1 = mkHex(2)
    const other2 = mkHex(3)
    const follow1 = mkHex(4)
    const fav1 = mkHex(5)
    const other3 = mkHex(6)
    const follow2 = mkHex(7)

    const summary = selectSpaceDisplayParticipants({
      space: {
        hostPubkey: host,
        currentParticipants: 9,
        participants: [
          { pubkey: host, role: 'Host' },
          { pubkey: other1, role: 'Participant' },
          { pubkey: follow1, role: 'Participant' },
          { pubkey: other2, role: 'Participant' },
          { pubkey: fav1, role: 'Participant' },
          { pubkey: follow2, role: 'Participant' },
          { pubkey: other3, role: 'Participant' },
        ],
      },
      favoritePubkeys: [fav1],
      followPubkeys: [follow1, follow2],
      limit: 4,
    })

    expect(summary.hostPubkey).toBe(host)
    expect(summary.visibleListeners).toEqual([fav1, follow1, follow2, other1])
    expect(summary.visibleListeners).not.toContain(host)
    expect(summary.totalCount).toBe(9)
    expect(summary.overflowCount).toBe(4)
  })

  it('renders AudioSpaceCard with host, stacked listener avatars, +N overflow badge, and external service link', async () => {
    const mkHex = (n: number) => n.toString(16).padStart(64, '0')
    const host = mkHex(10)
    const favListener = mkHex(11)
    const p2 = mkHex(12)
    const p3 = mkHex(13)
    const p4 = mkHex(14)
    const p5 = mkHex(15)

    useNostrStore.setState({
      profiles: {
        [host]: { pubkey: host, display_name: 'Studio314', updatedAt: 1 },
        [favListener]: { pubkey: favListener, name: 'Alice', updatedAt: 1 },
        [p2]: { pubkey: p2, name: 'Bob', updatedAt: 1 },
        [p3]: { pubkey: p3, name: 'Carol', updatedAt: 1 },
        [p4]: { pubkey: p4, name: 'Dave', updatedAt: 1 },
        [p5]: { pubkey: p5, name: 'Eve', updatedAt: 1 },
      },
    })

    const space = liveActivityToAudioSpace({
      eventId: mkHex(99),
      dTag: '2912d10ec2438d3b626d6f8d',
      hostPubkey: host,
      title: 'Ostrify Party Room',
      status: 'live',
      serviceUrl: `https://ostrify.studio314.us/rooms/2912d10ec2438d3b626d6f8d?host=${host}`,
      currentParticipants: 8,
      participants: [
        { pubkey: host, role: 'Host' },
        { pubkey: p2 },
        { pubkey: p3 },
        { pubkey: favListener },
        { pubkey: p4 },
        { pubkey: p5 },
      ],
      hashtags: ['ostrify-listening-room-v1'],
      relayHints: [],
      createdAt: Math.floor(Date.now() / 1000),
    })

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <MemoryRouter>
          <AudioSpaceCard space={space} favoritePubkeys={[favListener]} followPubkeys={[]} />
        </MemoryRouter>,
      )
    })

    const link = container.querySelector('a')
    expect(link?.getAttribute('href')).toBe(
      `https://ostrify.studio314.us/rooms/2912d10ec2438d3b626d6f8d?host=${host}`,
    )
    expect(link?.getAttribute('target')).toBe('_blank')
    expect(container.textContent).toContain('Ostrify Party Room')
    expect(container.textContent).toContain('Studio314 · 8 listening')
    expect(container.textContent).toContain('+3')
    const titledListeners = Array.from(container.querySelectorAll('span[title]')).map((el) =>
      el.getAttribute('title'),
    )
    expect(titledListeners).toEqual(['Alice', 'Bob', 'Carol', 'Dave'])
  })

  it('prioritizes favorites, recent activity, and WoT ahead of dormant follows when follow list exceeds 1200', () => {
    const mkHex = (n: number) => n.toString(16).padStart(64, '0')
    const me = mkHex(999999)
    const follows2000 = Array.from({ length: 2000 }, (_, i) => mkHex(i + 1))

    const favTail = follows2000[1999]
    const activeTail = follows2000[1850]
    const wotTail = follows2000[1900]
    const dormantHead = follows2000[0]

    const filters = buildStatusSubscriptionFilters(me, follows2000, 200, 1200, {
      favoritePubkeys: [favTail],
      lastActivityByPubkey: new Map([[activeTail, 1_797_200_000]]),
      wotScoreByPubkey: new Map([[wotTail, 450]]),
    })

    expect(filters).toHaveLength(6)
    const allSubscribed = filters.flatMap((f) => f.authors ?? [])
    expect(allSubscribed).toHaveLength(1200)
    expect(allSubscribed[0]).toBe(me)
    expect(allSubscribed[1]).toBe(favTail)
    expect(allSubscribed[2]).toBe(activeTail)
    expect(allSubscribed[3]).toBe(wotTail)
    expect(allSubscribed[4]).toBe(dormantHead)
    expect(allSubscribed).not.toContain(follows2000[1998])
  })
})
