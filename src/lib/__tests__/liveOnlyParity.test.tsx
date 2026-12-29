// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { bytesToHex } from 'nostr-tools/utils'
import { LiveOnlyShell } from '../../components/LiveOnlyShell'
import * as liveHostMode from '../liveHostMode'
import { useAuthStore } from '../store/useAuthStore'
import { useLiveStore } from '../store/useLiveStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'
import { App } from '../../App'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('live.firewisp.de LiveOnlyShell & LiveOnlyApp parity', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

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
    useSettingsStore.getState().setSwcUri('', false)
  })

  it('renders flat borderless square live nav tabs without rounded pill boxes', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <MemoryRouter initialEntries={['/']}>
          <LiveOnlyShell>
            <div>Live content</div>
          </LiveOnlyShell>
        </MemoryRouter>,
      )
    })

    for (const id of ['live', 'replays', 'spaces', 'listening']) {
      const link = container.querySelector(`[data-testid="live-nav-${id}"]`)
      expect(link).not.toBeNull()
      const cls = link?.getAttribute('class') || ''
      expect(cls).not.toMatch(/\brounded(?:-|$)/)
      expect(cls).not.toMatch(/\bbg-fw-primary\//)
    }

    const active = container.querySelector('[data-testid="live-nav-live"]')
    expect(active?.getAttribute('aria-current')).toBe('page')
    expect(active?.getAttribute('class')).toContain('border-fw-primary')
  })

  it('handles 1-click Scrapper fw:set-swc-uri postMessage inside LiveOnlyApp and shows confirmation modal', async () => {
    vi.spyOn(liveHostMode, 'isLiveOnlyHost').mockReturnValue(true)
    vi.spyOn(useAuthStore.getState(), 'restoreSession').mockResolvedValue(undefined)
    vi.spyOn(useNostrStore.getState(), 'hydrateProfilesFromCache').mockResolvedValue(undefined)
    vi.spyOn(useNostrStore.getState(), 'initPoolListener').mockReturnValue(() => {})
    vi.spyOn(useLiveStore.getState(), 'subscribeLiveDiscovery').mockReturnValue(() => {})

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(<App />)
    })

    const walletPk = getPublicKey(generateSecretKey())
    const clientSecretHex = bytesToHex(generateSecretKey())
    const swcUri = `nostr+walletconnect://${walletPk}?relay=wss://relay.firewisp.de&secret=${clientSecretHex}`

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window,
          origin: window.location.origin,
          data: { type: 'fw:set-swc-uri', uri: swcUri },
        }),
      )
    })

    expect(document.body.textContent).toContain('Pair Scruple Wallet')
    // Must not silently persist before user confirmation
    expect(useSettingsStore.getState().swcUri).toBe('')
  })
})
