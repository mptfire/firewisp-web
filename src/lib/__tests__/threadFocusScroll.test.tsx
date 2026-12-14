// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nostrPool } from '../nostr/pool'
import { useNostrStore } from '../store/useNostrStore'
import { ThreadPage } from '../../pages/ThreadPage'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('ThreadPage notification reply auto-scroll', () => {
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
    useNostrStore.setState({ events: {} })
  })

  it('scrolls to the focused reply note when ancestor context renders above it', async () => {
    const sk = generateSecretKey()
    const rootEv = finalizeEvent(
      { kind: 1, created_at: 1_000, tags: [], content: 'Original thread root' },
      sk,
    )
    const replyEv = finalizeEvent(
      {
        kind: 1,
        created_at: 1_100,
        tags: [['e', rootEv.id, '', 'root']],
        content: 'Specific notification reply',
      },
      sk,
    )

    useNostrStore.setState({
      events: {
        [rootEv.id]: rootEv,
        [replyEv.id]: replyEv,
      },
    })

    vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    vi.spyOn(nostrPool, 'queryFast').mockResolvedValue([])
    vi.spyOn(useNostrStore.getState(), 'fetchProfiles').mockResolvedValue()

    const scrollSpy = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: scrollSpy,
    })

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <MemoryRouter initialEntries={[`/e/${replyEv.id}`]}>
          <Routes>
            <Route path="/e/:eventId" element={<ThreadPage />} />
          </Routes>
        </MemoryRouter>,
      )
    })

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40))
    })

    const focusNode = container.querySelector(`[data-focus-note="${replyEv.id}"]`)
    expect(focusNode).not.toBeNull()
    expect(scrollSpy).toHaveBeenCalled()
    expect(scrollSpy.mock.instances[0]).toBe(focusNode)
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' })
  })
})
