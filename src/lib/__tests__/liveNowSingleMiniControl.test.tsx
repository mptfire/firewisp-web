// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { LiveNowRow } from '../../components/LiveNowRow'
import { useLiveStore } from '../store/useLiveStore'
import { useSettingsStore } from '../store/useSettingsStore'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// 2026-12-19: each Live Now card carried TWO Mini buttons (top-right pill + centre red circle) doing
// the same thing, 2 px apart at 360 px; the top-right pill also covered the hover-preview mute button.
// The top-right pill was removed; the centre Full/Mini pair is the single control and is now visible
// on touch widths (no hover) while staying hover/focus-revealed on desktop.
describe('LiveNowRow — single Mini control per card', () => {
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
    useLiveStore.setState({ liveStreams: {} })
    useSettingsStore.setState({ liveBarMode: 'expanded', showLiveNowBar: true })
  })

  async function renderOneLiveCard() {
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
    await act(async () => {
      root?.render(
        <MemoryRouter>
          <LiveNowRow variant="feed" />
        </MemoryRouter>,
      )
    })
    return container
  }

  it('renders exactly one Mini-player control per card (the centre pair, not a top-right duplicate)', async () => {
    const el = await renderOneLiveCard()
    const minis = el.querySelectorAll('button[aria-label*="in mini-player" i]')
    expect(minis).toHaveLength(1)
    // the survivor is the centre "Play <title> in mini-player" circle, not the removed "Open …" pill
    expect(minis[0].getAttribute('aria-label')).toMatch(/^Play /)
    // the removed top-right pill used the "Open <title> in mini-player" label; none must remain
    expect(el.querySelectorAll('button[aria-label^="Open "][aria-label$="in mini-player"]')).toHaveLength(0)
  })

  it('keeps the Full/Mini pair visible on touch widths and hover-revealed on desktop', async () => {
    const el = await renderOneLiveCard()
    const mini = el.querySelector('button[aria-label*="in mini-player" i]') as HTMLElement
    const pairContainer = mini.parentElement as HTMLElement
    // the pair (Full link + Mini button) container
    expect(pairContainer.className).toContain('opacity-100')
    expect(pairContainer.className).toContain('sm:opacity-0')
    expect(pairContainer.className).toContain('sm:group-hover:opacity-100')
    expect(pairContainer.className).toContain('focus-within:opacity-100')
    // the Full play control sits in the same centre pair
    expect(pairContainer.querySelector('a[aria-label*="on Live screen" i]')).not.toBeNull()
  })
})
