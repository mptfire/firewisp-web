// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { generateSecretKey } from 'nostr-tools/pure'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
} from '../nostr/nip53'
import { LocalKeySigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useLiveStore } from '../store/useLiveStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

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
    useNostrStore.setState({ userDmRelays: [] })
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
})
