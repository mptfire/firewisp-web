// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { liveNaddrFromATag } from '../nostr/nip53'
import { notificationLinkTarget } from '../nostr/notificationLink'
import { nostrPool } from '../nostr/pool'
import { useNostrStore } from '../store/useNostrStore'
import { ThreadPage } from '../../pages/ThreadPage'

/**
 * Live-stream chat message (kind:1311) notification targets: these are not notes and have no note
 * thread — a notification about one must open the live stream chat (`/live/<naddr>`), not an empty
 * `/e/<id>` thread. ThreadPage shows a notice + link for direct /e/ links to a kind:1311 event.
 */

const HOST = getPublicKey(generateSecretKey())
const DTAG = 'grind-stream'
const A_TAG = `30311:${HOST}:${DTAG}`
const SENDER = getPublicKey(generateSecretKey())

function chatMessageEvent(): ReturnType<typeof finalizeEvent> {
  return finalizeEvent(
    {
      kind: 1311,
      created_at: 1_790_000_000,
      content: 'he is a legend',
      tags: [
        ['a', A_TAG],
        ['p', SENDER],
      ],
    },
    generateSecretKey(),
  )
}

describe('live chat message notification targets', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  afterEach(() => {
    if (root) {
      act(() => root?.unmount())
      root = null
    }
    if (container) {
      container.remove()
      container = null
    }
    vi.restoreAllMocks()
    useNostrStore.setState({ events: {} })
  })

  it('liveNaddrFromATag decodes 30311:<host>:<dTag> and rejects junk', () => {
    const naddr = liveNaddrFromATag(A_TAG)
    expect(naddr).toMatch(/^naddr1/)
    expect(liveNaddrFromATag('30023:abc:def')).toBeNull()
    expect(liveNaddrFromATag('30311:nothex:d')).toBeNull()
    expect(liveNaddrFromATag(undefined)).toBeNull()
  })

  it('notificationLinkTarget routes kind:1311 targets to the live stream, notes to /e/', () => {
    const chat = chatMessageEvent()
    const naddr = liveNaddrFromATag(A_TAG)!
    const events = { [chat.id]: chat }
    // reaction/reply targeting the live chat message → live stream chat
    expect(
      notificationLinkTarget({ id: 'r1', kind: 7 }, { targetEventId: chat.id, streamCoordinate: null }, events, SENDER),
    ).toBe(`/live/${naddr}`)
    // reaction targeting a normal note → the note thread
    expect(
      notificationLinkTarget({ id: 'r2', kind: 7 }, { targetEventId: 'note-1', streamCoordinate: null }, {}, SENDER),
    ).toBe('/e/note-1')
    // a note itself opens its own thread
    expect(notificationLinkTarget({ id: 'n1', kind: 1 }, { targetEventId: null, streamCoordinate: null }, {}, SENDER)).toBe(
      '/e/n1',
    )
    // scrap with a stream coordinate → the stream
    expect(
      notificationLinkTarget({ id: 's1', kind: 9323 }, { targetEventId: null, streamCoordinate: 'naddr1stream' }, {}, SENDER),
    ).toBe('/live/naddr1stream')
    // fallback → actor profile
    expect(notificationLinkTarget({ id: 'z1', kind: 9735 }, { targetEventId: null, streamCoordinate: null }, {}, SENDER)).toBe(
      `/p/${SENDER}`,
    )
  })

  it('ThreadPage shows a live-stream notice + link for a kind:1311 event', async () => {
    const chat = chatMessageEvent()
    useNostrStore.setState({ events: { [chat.id]: chat } })
    vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    vi.spyOn(nostrPool, 'queryFast').mockResolvedValue([])
    vi.spyOn(useNostrStore.getState(), 'fetchProfiles').mockResolvedValue()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    })

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root?.render(
        <MemoryRouter initialEntries={[`/e/${chat.id}`]}>
          <Routes>
            <Route path="/e/:eventId" element={<ThreadPage />} />
          </Routes>
        </MemoryRouter>,
      )
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30))
    })
    const notice = container.querySelector('[data-testid="thread-live-chat-notice"]')
    expect(notice).not.toBeNull()
    const link = notice?.querySelector('a')
    expect(link?.getAttribute('href')).toBe(`/live/${liveNaddrFromATag(A_TAG)}`)
  })
})
