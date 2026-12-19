// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { inspectMock } = vi.hoisted(() => ({ inspectMock: vi.fn(async () => ({ ok: true, supportsScrupleL1: true, supportsLightning: true, supportsNip44V2: true, at: Date.now(), uri: 'x' })) }))

vi.mock('../nostr/scrupleSwc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../nostr/scrupleSwc')>()
  return { ...actual, inspectNwcConnectionCached: inspectMock }
})

import { WalletSection } from '../../components/settings/WalletSection'
import { useSettingsStore } from '../store/useSettingsStore'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/**
 * Audit run-2 batch E (lb12.13194-inspection-egress-ungated-on-mount): the kind:13194 capability
 * inspection opens relay sockets, so it must be gated on the Wallet section being open.
 */
describe('WalletSection capability inspection is gated on isOpen', () => {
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
    inspectMock.mockClear()
  })

  it('does not inspect (no relay egress) while the section is collapsed; inspects when opened', async () => {
    const uri = `nostr+walletconnect://${'cd'.repeat(32)}?relay=${encodeURIComponent('wss://relay.damus.io')}&secret=${'ef'.repeat(32)}`
    useSettingsStore.setState({ nwcUri: uri, swcUri: '' })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root?.render(<WalletSection isOpen={false} onToggle={() => {}} />)
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(inspectMock).not.toHaveBeenCalled()

    await act(async () => {
      root?.render(<WalletSection isOpen={true} onToggle={() => {}} />)
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(inspectMock).toHaveBeenCalled()
  })
})
